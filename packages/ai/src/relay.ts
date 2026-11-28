import { L, localeTag } from "@terno/i18n";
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
  now(): number;
}

/** The SDKs refuse to run without a key; the credential replaces it on each request, so this never leaves. */
const PLACEHOLDER_KEY = "terno-relay";
/** A guard's answer with no date: try again in an hour rather than at once. */
const PAUSE_UNDATED_MS = 60 * 60_000;
/** The relay's own refusals of the credential (cloud-protocol's CLOUD_ERRORS), told apart from an upstream's status. */
const REFUSED = new Set(["unauthorized", "not_pro"]);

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
 * The fetch a managed adapter runs on: the credential in the header the relay reads for that adapter (Anthropic's
 * `x-api-key`, Bearer for OpenAI and JEV), nothing while the guard's pause lasts, the guard decoded into a pause, and a
 * refused credential replaced once.
 */
export function relayFetch(access: RelayAccess, upstream: RelayUpstream, base: typeof fetch): typeof fetch {
  const send = (input: Parameters<typeof fetch>[0], init: RequestInit | undefined, token: string) => {
    const headers = new Headers(input instanceof Request ? input.headers : undefined);
    new Headers(init?.headers).forEach((value, name) => headers.set(name, value));
    headers.delete("authorization");
    headers.delete("x-api-key");
    if (upstream === "anthropic") headers.set("x-api-key", token);
    else headers.set("authorization", `Bearer ${token}`);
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
    for (let tried = false; ; tried = true) {
      if (res.status === 429) {
        const body = await relayError(res);
        if (body?.error === "ai_guard") {
          await res.body?.cancel().catch(() => {});
          const resumes = typeof body.until === "number" && body.until > access.now() ? body.until : access.now() + PAUSE_UNDATED_MS;
          access.paused(resumes);
          throw new RelayPausedError(resumes);
        }
      }
      if (res.status !== 401 && res.status !== 403) return res;
      const body = await relayError(res);
      if (!REFUSED.has(String(body?.error))) return res;
      await res.body?.cancel().catch(() => {});
      if (tried || !again) throw new AiError(L("errors.ai.managed.refused"), "auth");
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
export function relayConfig(o: { upstream: RelayUpstream; baseURL: string; model: string; access: RelayAccess; fetch: typeof fetch; browserOrigin?: string }): ProviderConfig {
  return {
    id: o.upstream,
    model: o.model,
    baseURL: o.baseURL,
    apiKey: PLACEHOLDER_KEY,
    fetch: relayFetch(o.access, o.upstream, o.fetch),
    ...(o.browserOrigin !== undefined ? { browserOrigin: o.browserOrigin } : {}),
    timeoutMs: 30_000,
    maxRetries: 0,
  };
}
