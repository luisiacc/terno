import { AI_GUARD_MICROS, RELAY_DEADLINE_MS, RELAY_MAX_BODY_BYTES, type RelayUpstream } from "@terno/cloud-protocol";
import type { Ctx } from "../context";
import { sha256 } from "../crypto";
import type { Env } from "../env";
import { credential, readCapped, Refusal } from "../http";
import { logRequest } from "../log";
import { proFor } from "../pro";
import { dispatch, reserve, settle, sweep, type Slot } from "./ledger";
import { jsonUsage, sseMeter, usageMicros, type TokenUsage } from "./usage";
import { ANTHROPIC_VERSION, parseRelay, type RelayRequest } from "./validate";

/** Revision 9: the fixed upstream each adapter's one endpoint goes to. */
export const UPSTREAMS: Readonly<Record<RelayUpstream, string>> = {
  anthropic: "https://api.anthropic.com/v1/messages",
  openai: "https://api.openai.com/v1/chat/completions",
  jev: "https://api.typesafe.ai/v1/systemone",
};

const keyOf = (env: Env, upstream: RelayUpstream) => (upstream === "anthropic" ? env.ANTHROPIC_API_KEY : upstream === "openai" ? env.OPENAI_API_KEY : env.JEV_API_KEY);

/** The upstream's headers, built here: Terno's key in the provider's own header, and nothing the client sent but validated betas. */
function upstreamHeaders(request: RelayRequest, key: string): Record<string, string> {
  const base = { "content-type": "application/json", accept: request.stream ? "text/event-stream" : "application/json" };
  if (request.upstream !== "anthropic") return { ...base, authorization: `Bearer ${key}` };
  return { ...base, "x-api-key": key, "anthropic-version": ANTHROPIC_VERSION, ...(request.betas.length ? { "anthropic-beta": request.betas.join(",") } : {}) };
}

/** The relay's credential, in the header each SDK puts its key in. */
async function requireCredential(c: Ctx, upstream: RelayUpstream): Promise<string> {
  const token = upstream === "anthropic" ? c.req.headers.get("x-api-key") : credential(c.req, "Bearer");
  if (!token || token.length > 512) throw new Refusal("unauthorized", 401);
  // good only while the session that issued it is: a sign-out or an expired session ends it too
  const row = await c.env.DB.prepare(
    `SELECT a.account_id FROM ai_credentials a JOIN sessions s ON s.token_hash = a.session_hash
     WHERE a.token_hash = ?1 AND a.expires_at > ?2 AND s.revoked_at IS NULL AND s.expires_at > ?2`,
  )
    .bind(await sha256(token), c.now)
    .first<{ account_id: string }>();
  if (!row) throw new Refusal("unauthorized", 401);
  return row.account_id;
}

/** an SDK's own retry key, reused as the ledger's request id so a retry finds its row */
function requestIdOf(req: Request): string {
  const given = req.headers.get("idempotency-key");
  return given && /^[A-Za-z0-9_.:-]{8,128}$/.test(given) ? given : crypto.randomUUID();
}

const passHeaders = (upstream: Response, extra: Record<string, string> = {}) => {
  const headers: Record<string, string> = { "cache-control": "no-store", "content-type": upstream.headers.get("content-type") ?? "application/json", ...extra };
  const retry = upstream.headers.get("retry-after");
  if (retry) headers["retry-after"] = retry;
  return headers;
};

/**
 * `POST /v1/ai/<upstream>/…` (revisions 9–11): the AI credential, a validated body, a reservation under the guard,
 * then the upstream with Terno's key; the answer streams through untouched (with backpressure) while its usage is
 * read, and the reservation settles once. Content is never logged or stored.
 */
export async function relay(c: Ctx, upstream: RelayUpstream): Promise<Response> {
  const accountId = await requireCredential(c, upstream);
  const key = keyOf(c.env, upstream);
  if (!key) {
    c.notes.push("upstream_unconfigured");
    throw new Refusal("unavailable", 503);
  }
  const request = parseRelay(upstream, await readCapped(c.req, RELAY_MAX_BODY_BYTES), c.req.headers);
  const db = c.env.DB;
  await sweep(db, accountId, c.now);
  const pro = await proFor(c, accountId);
  if (!pro) throw new Refusal("not_pro", 403);
  const periodEnd = pro.sub.period_end ?? pro.elig.until;
  const slot = await reserve(db, {
    accountId,
    // revision 10: Creem's billing period, from the subscription's own dates
    period: `${pro.sub.id}:${pro.sub.period_start ?? 0}-${periodEnd}`,
    requestId: requestIdOf(c.req),
    upstream,
    model: request.model,
    micros: request.maxMicros,
    subscriptionId: pro.sub.id,
    periodEnd,
    guardMicros: AI_GUARD_MICROS,
    now: c.now,
  });
  return forward(c, request, key, slot, upstream === "anthropic" ? c.url.search : "");
}

async function forward(c: Ctx, request: RelayRequest, key: string, slot: Slot, search: string): Promise<Response> {
  const db = c.env.DB;
  const clock = () => Date.now();
  const costOf = (usage: TokenUsage | null) => (usage ? usageMicros(request.price, usage) : null);
  await dispatch(db, slot);
  const upstreamAbort = new AbortController();
  // the app went away (enable_request_signal): the provider's answer stops too, and the stream below settles
  const gone = () => {
    c.notes.push("client_gone");
    upstreamAbort.abort();
  };
  if (c.req.signal.aborted) gone();
  else c.req.signal.addEventListener("abort", gone, { once: true });
  let res: Response;
  try {
    res = await fetch(UPSTREAMS[request.upstream] + search, {
      method: "POST",
      headers: upstreamHeaders(request, key),
      body: request.body,
      redirect: "manual",
      signal: AbortSignal.any([upstreamAbort.signal, AbortSignal.timeout(RELAY_DEADLINE_MS)]),
    });
  } catch {
    // it may have reached the provider: dispatched without usage settles at the maximum
    c.notes.push("upstream_failed");
    await settle(db, slot, null, clock());
    throw new Refusal("upstream", 502);
  }

  if (!res.ok || !res.body) {
    // the provider answered with an error, which it doesn't bill
    await settle(db, slot, 0, clock());
    c.notes.push("upstream_failed");
    if (res.status === 401 || res.status === 403 || res.status < 400) {
      await res.body?.cancel().catch(() => {});
      throw new Refusal("upstream", 502);
    }
    return new Response(res.body, { status: res.status, headers: passHeaders(res) });
  }

  const isStream = request.stream && (res.headers.get("content-type") ?? "").includes("text/event-stream");
  if (!isStream || request.upstream === "jev") {
    const text = await res.text();
    let usage: TokenUsage | null = null;
    try {
      usage = jsonUsage(request.upstream, JSON.parse(text));
    } catch {
      usage = null;
    }
    if (!usage) c.notes.push("usage_missing");
    await settle(db, slot, costOf(usage), clock());
    return new Response(text, { status: res.status, headers: passHeaders(res) });
  }

  const meter = sseMeter(request.upstream === "anthropic" ? "anthropic" : "openai");
  const reader = res.body.getReader();
  let settled: Promise<void> | null = null;
  const finish = (usage: TokenUsage | null) => {
    if (settled) return settled;
    if (!usage) c.notes.push("usage_missing");
    // the request's second line: how its stream ended, after the first went out with the headers
    return (settled = settle(db, slot, costOf(usage), clock()).then(() => logRequest({ rid: c.rid, route: c.route, status: res.status, ms: clock() - c.now, notes: [...new Set(c.notes)] })));
  };
  const body = new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        let chunk: ReadableStreamReadResult<Uint8Array>;
        try {
          chunk = await reader.read();
        } catch (error) {
          await finish(upstreamAbort.signal.aborted ? meter.final() : null);
          controller.error(error);
          return;
        }
        if (chunk.done) {
          await finish(meter.final());
          controller.close();
          return;
        }
        meter.push(chunk.value);
        controller.enqueue(chunk.value);
      },
      async cancel() {
        // the app went away: stop the provider too, and settle with what was verified, else the maximum
        gone();
        reader.cancel().catch(() => {});
        const done = finish(meter.final());
        c.exec.waitUntil(done);
        await done;
      },
    },
    // nothing is read from the provider until the app reads: its pace is the stream's
    { highWaterMark: 0 },
  );
  return new Response(body, { status: res.status, headers: passHeaders(res) });
}

/** A relay path this Worker serves, by the request's path and query, or null. */
export function relayRoute(method: string, url: URL): RelayUpstream | null {
  if (method !== "POST") return null;
  // the SDK's beta Messages endpoint: that one query, or none
  if (url.pathname === "/v1/ai/anthropic/v1/messages" && (url.search === "" || url.search === "?beta=true")) return "anthropic";
  if (url.search !== "") return null;
  if (url.pathname === "/v1/ai/openai/v1/chat/completions") return "openai";
  if (url.pathname === "/v1/ai/jev/v1/systemone") return "jev";
  return null;
}
