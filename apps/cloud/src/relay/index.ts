import { AI_GUARD_MICROS, RELAY_DEADLINE_MS, RELAY_HINT_HEADER, RELAY_HINT_UNTIL_HEADER, RELAY_MAX_BODY_BYTES, type RelayUpstream } from "@terno/cloud-protocol";
import { catalogFrom, catalogStatements, higherOffered, rememberCatalog, tierById, type Catalog } from "../catalog";
import type { Ctx } from "../context";
import { sha256 } from "../crypto";
import type { Env } from "../env";
import { credential, readCapped, Refusal } from "../http";
import { logRequest } from "../log";
import { needsResync, resyncStale, type SubscriptionRow } from "../billing";
import { choosePro } from "../eligibility";
import { guardFor, sandboxTaken } from "../apple/state";
import { budgetOf, proFor, RESYNC_MS, type ProNow } from "../pro";
import { reportError, reportProviderLimit } from "../report";
import { featureOf } from "./feature";
import { errorCode, LIMITS, readHead } from "./provider-error";
import { requestIdFor } from "./request-id";
import { countRefusal, release, reserve, settle, sweep, type Outcome, type Slot } from "./ledger";
import { jsonUsage, sseMeter, usageMicros, type TokenUsage } from "./usage";
import { ANTHROPIC_VERSION, parseRelay, type RelayRequest } from "./validate";

/** Revision 9: the fixed upstream each adapter's one endpoint goes to. */
export const UPSTREAMS: Readonly<Record<RelayUpstream, string>> = {
  anthropic: "https://api.anthropic.com/v1/messages",
  openai: "https://api.openai.com/v1/chat/completions",
  jev: "https://api.typesafe.ai/v1/systemone",
};

const keyOf = (env: Env, upstream: RelayUpstream) => (upstream === "anthropic" ? env.ANTHROPIC_API_KEY : upstream === "openai" ? env.OPENAI_API_KEY : env.JEV_API_KEY);

/** The upstream's headers, built here: Terno's key in the provider's own header, and nothing the client sent but the validated version and betas. */
function upstreamHeaders(request: RelayRequest, key: string): Record<string, string> {
  const base = { "content-type": "application/json", accept: request.stream ? "text/event-stream" : "application/json" };
  if (request.upstream !== "anthropic") return { ...base, authorization: `Bearer ${key}` };
  return { ...base, "x-api-key": key, "anthropic-version": request.version ?? ANTHROPIC_VERSION, ...(request.betas.length ? { "anthropic-beta": request.betas.join(",") } : {}) };
}

/** The relay's credential, in the header each SDK puts its key in. */
function tokenOf(c: Ctx, upstream: RelayUpstream): string {
  const token = upstream === "anthropic" ? c.req.headers.get("x-api-key") : credential(c.req, "Bearer");
  if (!token || token.length > 512) throw new Refusal("unauthorized", 401);
  return token;
}

/** good only while the session that issued it is: a sign-out or an expired session ends it too */
const LIVE_CREDENTIAL = `SELECT a.account_id FROM ai_credentials a JOIN sessions s ON s.token_hash = a.session_hash
  WHERE a.token_hash = ?1 AND a.expires_at > ?2 AND s.revoked_at IS NULL AND s.expires_at > ?2`;

/**
 * The account behind the credential and its subscriptions, in one round trip (the owner, 2026-11-28: a person waiting
 * on a draft mustn't wait on the relay; this was three reads, and a Creem call every 10 minutes).
 */
async function access(c: Ctx, token: string): Promise<{ accountId: string; subs: SubscriptionRow[]; cat: Catalog }> {
  const hash = await sha256(token);
  // plan 308: and the catalog (a few rows: each tier's limit and prompt), in the same round trip
  const [who, subs, tiers, products, revision] = await c.env.DB.batch([
    c.env.DB.prepare(LIVE_CREDENTIAL).bind(hash, c.now),
    c.env.DB.prepare(`SELECT * FROM subscriptions WHERE account_id = (${LIVE_CREDENTIAL})`).bind(hash, c.now),
    ...catalogStatements(c.env.DB),
  ]);
  const accountId = (who!.results[0] as { account_id: string } | undefined)?.account_id;
  if (!accountId) throw new Refusal("unauthorized", 401);
  const cat = catalogFrom(c.env, tiers!.results, products!.results, revision!.results);
  rememberCatalog(c, cat);
  return { accountId, subs: subs!.results as SubscriptionRow[], cat };
}

/**
 * Pro from the rows as stored. Creem is asked again only on the way to refusing (a renewal the rows haven't heard of yet);
 * a stale row of an account that is Pro is read again after the answer has started, never before it.
 */
async function proNow(c: Ctx, accountId: string, subs: SubscriptionRow[]): Promise<{ pro: ProNow; resync: boolean } | null> {
  const isStale = (row: SubscriptionRow) => needsResync(row, c.now, RESYNC_MS);
  const best = choosePro(subs, c.now, { sandbox: sandboxTaken(c.env) });
  if (best) return { pro: { sub: best.row, elig: best.elig }, resync: subs.some(isStale) };
  const fresh = subs.some(isStale) ? await proFor(c, accountId) : null;
  return fresh && { pro: fresh, resync: false };
}

/** when a period is over and no renewal is known yet, the app asks again this soon (review 2026-11-28, Astra #5) */
const RENEWAL_RETRY_MS = 15 * 60_000;

/** an SDK's own retry key (else a fresh one), as the ledger's request id so a retry finds its row */
function requestIdOf(req: Request): Promise<string> {
  const given = req.headers.get("idempotency-key");
  return requestIdFor(given && /^[A-Za-z0-9_.:-]{8,128}$/.test(given) ? given : crypto.randomUUID());
}

const passHeaders = (upstream: Response, extra: Record<string, string> = {}) => {
  const headers: Record<string, string> = { "cache-control": "no-store", "content-type": upstream.headers.get("content-type") ?? "application/json", ...extra };
  // plan 362: OpenAI's exact wait too, so the app's readers wait as long as the provider asked
  for (const name of ["retry-after", "retry-after-ms"]) {
    const value = upstream.headers.get(name);
    if (value) headers[name] = value;
  }
  return headers;
};

/**
 * `POST /v1/ai/<upstream>/…` (revisions 9–11): the AI credential, a validated body, a reservation under the guard,
 * then the upstream with Terno's key; the answer streams through untouched (with backpressure) while its usage is
 * read, and the reservation settles once. Content is never logged or stored.
 */
export async function relay(c: Ctx, upstream: RelayUpstream): Promise<Response> {
  const { accountId, subs, cat } = await access(c, tokenOf(c, upstream));
  const key = keyOf(c.env, upstream);
  if (!key) {
    c.notes.push("upstream_unconfigured");
    throw new Refusal("unavailable", 503);
  }
  const request = parseRelay(upstream, await readCapped(c.req, RELAY_MAX_BODY_BYTES), c.req.headers);
  const db = c.env.DB;
  const now = await proNow(c, accountId, subs);
  if (!now) throw new Refusal("not_pro", 403);
  const { pro } = now;
  // gone before anything was asked of it: nothing reserved, nothing charged (Codex review #3)
  if (c.req.signal.aborted) throw new Refusal("bad_request", 400);
  // revision 10: Creem's billing period, from the subscription's own dates (a grant's: the month, plan 301)
  const requestId = await requestIdOf(c.req);
  const feature = featureOf(c.req.headers);
  /** plan 308: the tier's monthly limit (a grant, or a tier the catalog doesn't know: the default $50) */
  const guardOf = (p: ProNow) => guardFor(p.sub, tierById(cat, p.sub.tier)?.guardMicros ?? AI_GUARD_MICROS);
  const reserveIn = (p: ProNow) => {
    const budget = budgetOf(p, c.now);
    return reserve(db, {
      accountId,
      period: budget.period,
      requestId,
      upstream,
      model: request.model,
      feature,
      micros: request.maxMicros,
      subscriptionId: p.sub.id,
      // a period already over (a renewal not heard of yet): the pause it implies is short, never a date in the past
      periodEnd: budget.end > c.now ? budget.end : c.now + RENEWAL_RETRY_MS,
      guardMicros: guardOf(p),
      sandbox: sandboxTaken(c.env),
      // the moment it's written (Codex review #4): the sweep ages it from here, after the body was read
      now: Date.now(),
    });
  };
  let slot: Slot;
  let held = pro;
  try {
    try {
      slot = await reserveIn(pro);
    } catch (error) {
      // review 2026-11-28 (Astra #5, Fable #7): the guard refused in a period that's over, or on a row Creem may have moved
      // on: a renewal not heard of yet. Creem is asked (bounded), and the request tries once more in the new period.
      const ended = budgetOf(pro, c.now).end <= c.now;
      if (!(error instanceof Refusal && error.error === "ai_guard") || !(ended || now.resync)) throw error;
      const renewed = await proFor(c, accountId);
      if (!renewed || budgetOf(renewed, c.now).period === budgetOf(pro, c.now).period) throw error;
      slot = await reserveIn(renewed);
      held = renewed;
    }
  } catch (error) {
    // plan 305: the guard's final word, counted once the refusal is on its way (a moment's ai_busy isn't one)
    if (error instanceof Refusal && (error.error === "ai_guard" || error.error === "too_large")) {
      c.exec.waitUntil(countRefusal(db, { accountId, feature, upstream, model: request.model, now: c.now }).catch((e: unknown) => reportError(c, e, "usage", error.status)));
    }
    throw error;
  }
  // plan 308: whether to suggest a higher tier, read beside the provider's call (never before it)
  const hint = upgradeHint(c, cat, held, slot);
  const answer = await forward(c, request, key, slot, upstream === "anthropic" ? c.url.search : "");
  if (await hint) {
    answer.headers.set(RELAY_HINT_HEADER, "upgrade");
    // the owner (2026-11-29): the app says until when AI would stop, so it's told when the month's allowance renews
    answer.headers.set(RELAY_HINT_UNTIL_HEADER, String(budgetOf(held, c.now).end));
  }
  // once the provider has answered, never before (Codex review #6): what a lost Worker left is cleared (inline before
  // any refusal too: `reserve`), and a stale row is read again from Creem; a failure leaves either for the next request
  // plan 303: a failure here is still left for the next request, and reported as ours
  c.exec.waitUntil(sweep(db, accountId, Date.now()).catch((error: unknown) => reportError(c, error, "sweep", answer.status)));
  if (now.resync) c.exec.waitUntil(resyncStale(c, subs, RESYNC_MS).catch((error: unknown) => reportError(c, error, "resync", answer.status)));
  return answer;
}

async function forward(c: Ctx, request: RelayRequest, key: string, slot: Slot, search: string): Promise<Response> {
  const db = c.env.DB;
  const clock = () => Date.now();
  const costOf = (usage: TokenUsage | null) => (usage ? usageMicros(request.price, usage) : null);
  // plan 305: what the totals keep of it. `billed` is what it's charged (a stopped stream's estimate included); `seen`
  // is only what the provider reported
  let firstByte: number | null = null;
  const done = (outcome: Outcome, billed: number | null, seen: TokenUsage | null = null) => settle(db, slot, { micros: billed, usage: seen, outcome, firstByteMs: firstByte }, clock());
  const upstreamAbort = new AbortController();
  // the app went away (enable_request_signal): the provider's answer stops too, and the stream below settles
  const gone = () => {
    c.notes.push("client_gone");
    upstreamAbort.abort();
  };
  // gone between the reservation and the call: nothing was asked of the provider, so nothing is charged or counted
  // (Codex review #5: not a call), and a retry may go
  if (c.req.signal.aborted) {
    gone();
    await release(db, slot, clock());
    throw new Refusal("bad_request", 400);
  }
  c.req.signal.addEventListener("abort", gone, { once: true });
  let res: Response;
  const dispatched = clock();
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
    await done(upstreamAbort.signal.aborted ? "stopped" : "failed", null);
    throw new Refusal("upstream", 502);
  }
  firstByte = clock() - dispatched;

  if (!res.ok || !res.body) {
    // the provider answered with an error, which it doesn't bill
    await done("provider_error", 0);
    c.notes.push("upstream_failed");
    if (res.status === 401 || res.status === 403 || res.status < 400) {
      await res.body?.cancel().catch(() => {});
      throw new Refusal("upstream", 502);
    }
    if (LIMITS.has(res.status)) {
      // plan 346: a limit on Terno's key (a person's own key never comes here). The app's answer streams as it came
      // (Codex review #2); the report reads its own copy of the body's start, after the answer has gone
      const [toApp, toReport] = res.body?.tee() ?? [null, null];
      const limit = { upstream: request.upstream, status: res.status, model: request.model, headers: res.headers };
      c.exec.waitUntil(readHead(toReport).then((text) => reportProviderLimit(c, { ...limit, code: errorCode(text) })));
      return new Response(toApp, { status: res.status, headers: passHeaders(res) });
    }
    return new Response(res.body, { status: res.status, headers: passHeaders(res) });
  }

  const isStream = request.stream && (res.headers.get("content-type") ?? "").includes("text/event-stream");
  if (!isStream || request.upstream === "jev") {
    let text: string;
    try {
      text = await res.text();
    } catch {
      // plan 303: the provider dropped its answer after the headers: its failure, not ours; charged its maximum
      c.notes.push("upstream_failed");
      await done(upstreamAbort.signal.aborted ? "stopped" : "failed", null);
      throw new Refusal("upstream", 502);
    }
    let usage: TokenUsage | null = null;
    try {
      usage = jsonUsage(request.upstream, JSON.parse(text));
    } catch {
      usage = null;
    }
    if (!usage) c.notes.push("usage_missing");
    await done(usage ? "ok" : "no_usage", costOf(usage), usage);
    return new Response(text, { status: res.status, headers: passHeaders(res) });
  }

  const meter = sseMeter(request.upstream === "anthropic" ? "anthropic" : "openai");
  const reader = res.body.getReader();
  let settled: Promise<void> | null = null;
  /** how the stream ended: `seen` the usage it reported in full, `billed` an estimate when it was cut short */
  const finish = (outcome: Outcome, seen: TokenUsage | null, billed: TokenUsage | null = seen) => {
    if (settled) return settled;
    if (!billed) c.notes.push("usage_missing");
    // the request's second line: how its stream ended, after the first went out with the headers
    return (settled = done(outcome, costOf(billed), seen).then(
      () => logRequest({ rid: c.rid, route: c.route, status: res.status, ms: clock() - c.now, notes: [...new Set(c.notes)] }),
      (error: unknown) => {
        // plan 303: reported once, here, wherever the stream ends; the stream fails as before
        c.exec.waitUntil(reportError(c, error, "settle", res.status));
        throw error;
      },
    ));
  };
  const body = new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        let chunk: ReadableStreamReadResult<Uint8Array>;
        try {
          chunk = await reader.read();
        } catch (error) {
          if (upstreamAbort.signal.aborted) {
            const seen = meter.final();
            await finish("stopped", seen, seen ?? meter.partial(request.maxOutput));
          } else await finish("failed", null);
          controller.error(error);
          return;
        }
        if (chunk.done) {
          const seen = meter.final();
          await finish(seen ? "ok" : "no_usage", seen);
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
        const seen = meter.final();
        const ended = finish("stopped", seen, seen ?? meter.partial(request.maxOutput));
        c.exec.waitUntil(ended);
        await ended;
      },
    },
    // nothing is read from the provider until the app reads: its pace is the stream's
    { highWaterMark: 0 },
  );
  return new Response(body, { status: res.status, headers: passHeaders(res) });
}

/**
 * Plan 308: the answer says `upgrade` once the period's spend is at or past the tier's prompt amount, a higher tier is
 * offered, and the subscription can be moved to it (a Creem one; a grant isn't). A failure only loses the hint.
 */
async function upgradeHint(c: Ctx, cat: Catalog, pro: ProNow, slot: Slot): Promise<boolean> {
  const prompt = tierById(cat, pro.sub.tier)?.promptMicros ?? null;
  if (prompt === null || pro.sub.source !== "creem" || !higherOffered(cat, pro.sub.tier).length) return false;
  try {
    const row = await c.env.DB.prepare("SELECT settled_micros + in_flight_micros AS spent FROM ai_spend WHERE account_id = ? AND period = ?").bind(slot.accountId, slot.period).first<{ spent: number }>();
    return (row?.spent ?? 0) >= prompt;
  } catch {
    return false;
  }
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
