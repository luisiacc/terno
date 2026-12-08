import { RELAY_FEATURE_HEADER, RELAY_HINT_HEADER, RELAY_HINT_UNTIL_HEADER } from "@terno/cloud-protocol";
import { L, localeTag } from "@terno/i18n";
import { retryAfterMs } from "./retry-after";
import { AiError, type ProviderConfig } from "./types";

/**
 * Plan 298 (revisions 8 and 9): Terno AI, Pro's managed AI. The same adapters as a user's own keys (the Anthropic and
 * OpenAI SDKs, JEV's fetch), pointed at Terno's relay, with the relay's short-lived credential as the key. The relay's
 * own answers (its cost guard, a credential it refuses) are read here, before the SDKs or JEV's reader see a status: a
 * guard's 429 isn't a rate limit to retry, and a refused credential isn't the user's key.
 */

/** The relay's upstreams, by the adapter that speaks to each. */
export type RelayUpstream = "anthropic" | "openai" | "jev";

/** What a managed request needs of Pro (the backend's ProAccess): the relay's credential, and the guard's pause. */
export interface RelayAccess {
  /** the relay's credential, reused while valid; `rejected`: the one the relay just refused, so it isn't handed back */
  credential(signal: AbortSignal | undefined, rejected?: string): Promise<string>;
  /** when the guard's pause ends (ms), or null when Terno AI isn't paused */
  pausedUntil(): number | null;
  /** the relay said the guard was reached: nothing goes until then */
  paused(until: number): void;
  /**
   * plan 308: the relay suggested a bigger plan (this month's use is past the amount Terno set for it); `until`: when the
   * month's allowance renews, where it said
   */
  hinted(until: number | null): void;
  now(): number;
}

/** The SDKs refuse to run without a key; the credential replaces it on each request, so this never leaves. */
const PLACEHOLDER_KEY = "terno-relay";
/** A guard's answer with no date: try again in an hour rather than at once. */
const PAUSE_UNDATED_MS = 60 * 60_000;
/** The relay's own refusals of the credential (cloud-protocol's CLOUD_ERRORS), told apart from an upstream's status. */
const REFUSED = new Set(["unauthorized", "not_pro"]);
/** `ai_busy` (the guard can't take this request yet, other requests hold the room): tried again this often, at most */
const BUSY_TRIES = 2;
/** and never waited on longer than this each time: the answer's `until` is a moment away, not a date */
const BUSY_WAIT_MAX_MS = 10_000;
const BUSY_WAIT_MIN_MS = 250;

/** Waits, or stops at once when the request is given up. */
function sleep(ms: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new AiError(L("errors.ai.cancelled"), "cancelled"));
    const onAbort = () => {
      clearTimeout(timer);
      reject(new AiError(L("errors.ai.cancelled"), "cancelled"));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/** Terno AI's guard stopped it until `until`: said plainly, and nothing tries again before then. */
export class RelayPausedError extends AiError {
  constructor(readonly until: number) {
    super(L("errors.ai.managed.paused", { date: new Intl.DateTimeFormat(localeTag(), { day: "numeric", month: "long" }).format(until) }), "paused");
    this.name = "RelayPausedError";
  }
}

/** The relay's error body, when the answer is the relay's own (never server text shown as is). */
async function relayError(res: Response): Promise<{ error?: unknown; until?: unknown } | null> {
  if (!(res.headers.get("content-type") ?? "").includes("json")) return null;
  const body: unknown = await res.clone().json().catch(() => null);
  return body && typeof body === "object" ? (body as { error?: unknown; until?: unknown }) : null;
}

/**
 * Plan 362: an upstream's limit (429, Anthropic's 402) or failure (5xx) on Terno's own key: Terno's to fix, never the
 * user's key or credit, so it's said as Terno AI's and passes (the background readers wait and come back by themselves).
 * Other statuses go to the SDK as they came: its structured-output ladder reads a 400 or a 422.
 */
async function passing(res: Response, body: { error?: unknown } | null, now: number): Promise<AiError | null> {
  // Anthropic's spent credit is a 400 (sdk-errors reads it as the user's credit, which under Pro it never is)
  const message = (body?.error as { message?: unknown } | undefined)?.message;
  const credit = res.status === 400 && typeof message === "string" && /credit balance/i.test(message);
  const limit = res.status === 429 || res.status === 402 || credit;
  if (!limit && res.status < 500) return null;
  await res.body?.cancel().catch(() => {});
  const detail = { retryAfterMs: retryAfterMs(res.headers, now) };
  return limit ? new AiError(L("errors.ai.managed.busy"), "rate_limited", detail) : new AiError(L("errors.ai.managed.failed"), "unavailable", detail);
}

/**
 * The fetch a managed adapter runs on: the credential in the header the relay reads for that adapter (Anthropic's
 * `x-api-key`, Bearer for OpenAI and JEV), nothing while the guard's pause lasts, and the relay's own answers read
 * first: `ai_guard` (the month's guard reached) pauses Terno AI until its date; `ai_busy` (no room for this request
 * yet) waits a moment and tries again, twice at most; `too_large` (no room for it ever) and `already_processed` (a
 * retried request the relay already took) fail this request alone; a refused credential is replaced once; an upstream's
 * limit or failure is Terno AI's and passes (plan 362). Plan 305:
 * `feature` (the app's job) goes in its own header, for Terno's totals of what each feature costs; nothing else of the
 * request is described.
 */
export function relayFetch(access: RelayAccess, upstream: RelayUpstream, base: typeof fetch, feature?: string): typeof fetch {
  const send = (input: Parameters<typeof fetch>[0], init: RequestInit | undefined, token: string) => {
    const headers = new Headers(input instanceof Request ? input.headers : undefined);
    new Headers(init?.headers).forEach((value, name) => headers.set(name, value));
    headers.delete("authorization");
    headers.delete("x-api-key");
    if (upstream === "anthropic") headers.set("x-api-key", token);
    else headers.set("authorization", `Bearer ${token}`);
    if (feature) headers.set(RELAY_FEATURE_HEADER, feature);
    return base(input, { ...init, headers });
  };
  const credential = async (signal: AbortSignal | undefined, rejected?: string): Promise<string> => {
    try {
      return await access.credential(signal, rejected);
    } catch (error) {
      if (error instanceof AiError) throw error;
      if (signal?.aborted) throw new AiError(L("errors.ai.cancelled"), "cancelled");
      // signed out, Pro ended meanwhile, or Terno's server out of reach: Pro's own change tells the app which
      throw Object.assign(new AiError(L("errors.ai.managed.unreachable"), "unavailable"), { cause: error });
    }
  };
  return (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const until = access.pausedUntil();
    if (until !== null && until > access.now()) throw new RelayPausedError(until);
    const signal = init?.signal ?? undefined;
    let token = await credential(signal);
    let res = await send(input, init, token);
    // a body that can't be sent twice (a stream) gets no second try
    const again = init?.body === undefined || init.body === null || typeof init.body === "string";
    let refreshed = false;
    for (let busy = 0; ; ) {
      // an upstream's own error passes as it came (its `error` is an object): only the relay's codes are read here
      const body = res.status >= 400 ? await relayError(res) : null;
      const code = typeof body?.error === "string" ? body.error : null;
      if (code === null) {
        if (res.ok && res.headers.get(RELAY_HINT_HEADER) === "upgrade") {
          const until = Number(res.headers.get(RELAY_HINT_UNTIL_HEADER));
          access.hinted(Number.isFinite(until) && until > access.now() ? until : null);
        }
        const failed = res.ok ? null : await passing(res, body, access.now());
        if (failed) throw failed;
        return res;
      }
      const until = typeof body?.until === "number" && body.until > access.now() ? body.until : null;
      if (code === "ai_guard") {
        await res.body?.cancel().catch(() => {});
        const resumes = until ?? access.now() + PAUSE_UNDATED_MS;
        access.paused(resumes);
        throw new RelayPausedError(resumes);
      }
      if (code === "ai_busy") {
        await res.body?.cancel().catch(() => {});
        if (busy >= BUSY_TRIES || !again) throw new AiError(L("errors.ai.managed.busy"), "rate_limited", { retryAfterMs: until === null ? null : until - access.now() });
        busy++;
        await sleep(Math.min(Math.max((until ?? 0) - access.now(), BUSY_WAIT_MIN_MS), BUSY_WAIT_MAX_MS), signal);
        res = await send(input, init, token);
        continue;
      }
      if (code === "too_large") {
        await res.body?.cancel().catch(() => {});
        throw new AiError(L("errors.ai.managed.tooLarge"), "invalid_output");
      }
      if (code === "already_processed") {
        await res.body?.cancel().catch(() => {});
        throw new AiError(L("errors.ai.managed.failed"), "unavailable");
      }
      if ((res.status !== 401 && res.status !== 403) || !REFUSED.has(code)) {
        // the relay's own failure (its upstream unconfigured, a bug) passes as an upstream's would
        const failed = await passing(res, body, access.now());
        if (failed) throw failed;
        return res;
      }
      await res.body?.cancel().catch(() => {});
      if (refreshed || !again) throw new AiError(L("errors.ai.managed.refused"), "auth");
      refreshed = true;
      token = await credential(signal, token);
      res = await send(input, init, token);
    }
  }) as typeof fetch;
}

/**
 * A managed adapter's config: the relay's path for that upstream as the SDK's base URL, Pro's model, and the relay's
 * fetch over the network policy's. The SDK's own retries stay off: a refused credential is retried here, once, and the
 * guard never is.
 */
export function relayConfig(o: { upstream: RelayUpstream; baseURL: string; model: string; access: RelayAccess; fetch: typeof fetch; feature?: string; browserOrigin?: string }): ProviderConfig {
  return {
    id: o.upstream,
    // the relay passes OpenAI's own request fields through: prompt caching's breakpoints go as to OpenAI (plan 291)
    ...(o.upstream === "openai" ? { explicitCache: true } : {}),
    model: o.model,
    baseURL: o.baseURL,
    apiKey: PLACEHOLDER_KEY,
    fetch: relayFetch(o.access, o.upstream, o.fetch, o.feature),
    ...(o.browserOrigin !== undefined ? { browserOrigin: o.browserOrigin } : {}),
    timeoutMs: 30_000,
    maxRetries: 0,
  };
}
