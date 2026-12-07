/**
 * Plan 303: the server's own bugs, to Sentry's `terno` project (`proc: cloud`), through `@terno/core`'s envelope (plan
 * 78, no SDK). Only what's ours: a handler's throw that isn't a Refusal, a background job's failure, and (plan 346) a
 * provider's limit on Terno's own key. An event is built
 * from an allowlist, never from the request: a known class name (else "Error"), an HTTP status when the error carries
 * one, frames in the Worker's own code, the route's pattern, the Worker's request id, where it happened and the deploy.
 * Never the error's message, a body, a header, an address, a token, a key, an account, an install or the relay's
 * client-chosen request id. Sent from `waitUntil`, with a short deadline, and never able to fail the request.
 */
import { parseDsn, rateLimitUntil, serializeEnvelope } from "@terno/core/diag/ingest";
import { normalizeError } from "@terno/core/diag/error";
import { LIMIT_CODES } from "./relay/provider-error";

/** what a report needs of the request's context (plain, so tests build events without the Worker's types) */
export interface ReportContext {
  env: { ENVIRONMENT: string; SENTRY_DSN?: string; CF_VERSION_METADATA?: { id: string } };
  rid: string;
  route: string;
}

/** where the error happened: the request itself, a job after its answer, or (plan 346) a provider's limit on our key */
export type Where = "request" | "sweep" | "resync" | "settle" | "usage" | "provider";

/** class names that say what went wrong without saying anything about the data */
const CLASSES = new Set(["Error", "TypeError", "RangeError", "ReferenceError", "SyntaxError", "EvalError", "URIError", "AggregateError", "CreemError"]);
/** frames kept: the Worker's own bundle (wrangler's `index.js`, the tests' `worker.mjs`), never another file */
const OWN_FILE = /^(?:index\.js|worker\.mjs)$/;
const SEND_MS = 3_000;

/** Sentry's rate limit, per isolate: best effort (another isolate may send once more) */
let limitedUntil = 0;

export interface ServerEvent {
  event_id: string;
  timestamp: number;
  platform: "javascript";
  level: "error";
  logger: "terno-cloud";
  release: string;
  environment: string;
  tags: Record<string, string>;
  contexts: { terno: Record<string, string | number> };
  exception: { values: { type: string; value: string; mechanism: { type: "terno"; handled: true }; stacktrace?: { frames: { function?: string; filename: string; abs_path: string; lineno?: number; colno?: number; in_app: true }[] } }[] };
  fingerprint: string[];
}

const hex32 = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");

export function buildEvent(c: ReportContext, error: unknown, where: Where, status: number | undefined, now: number): ServerEvent {
  const n = normalizeError(error);
  const type = CLASSES.has(n.name) ? n.name : "Error";
  const frames = n.frames
    .filter((f) => OWN_FILE.test(f.file))
    .reverse() // Sentry wants the outermost first
    .map((f) => ({ ...(f.fn ? { function: f.fn } : {}), filename: `app:///${f.file}`, abs_path: `app:///${f.file}`, ...(f.line !== undefined ? { lineno: f.line } : {}), ...(f.col !== undefined ? { colno: f.col } : {}), in_app: true as const }));
  // the innermost of our own functions groups one bug as one issue across deploys (line numbers move)
  const innermost = frames.at(-1)?.function ?? "?";
  const terno: Record<string, string | number> = { rid: c.rid, route: c.route, where };
  if (status !== undefined) terno.status = status;
  return {
    event_id: hex32(),
    timestamp: now / 1000,
    platform: "javascript",
    level: "error",
    logger: "terno-cloud",
    release: `cloud@${c.env.CF_VERSION_METADATA?.id ?? "dev"}`,
    environment: c.env.ENVIRONMENT,
    tags: { proc: "cloud", route: c.route, where },
    contexts: { terno },
    exception: { values: [{ type, value: n.status ? `HTTP ${n.status}` : "", mechanism: { type: "terno", handled: true }, ...(frames.length ? { stacktrace: { frames } } : {}) }] },
    fingerprint: [type, c.route, where, innermost],
  };
}

/** Sends a report of one of our bugs, when this environment has a DSN. Never throws or rejects. */
export function reportError(c: ReportContext, error: unknown, where: Where, status?: number): Promise<void> {
  return send(c, (now) => buildEvent(c, error, where, status, now));
}

/**
 * Plan 346: a provider refused Terno's own key for its limits (429: a rate limit or a spent quota; 402: billing). The
 * relay only ever carries Terno's keys, so every one is ours to fix. Built from an allowlist like a bug's report: the
 * provider, the status, the provider's error code (one of the documented codes, never its message, which can name the
 * org), the model (one the relay's price list allows), the route, the request id and the provider's documented
 * rate-limit headers, each parsed to its own shape.
 */
export interface ProviderLimit {
  upstream: string;
  status: number;
  /** one of `LIMIT_CODES` (`errorCode`), else null */
  code: string | null;
  model: string;
  headers: Headers;
}

const INT = /^\d{1,12}$/;
/** OpenAI's resets are durations (`6m0s`, `20ms`); Anthropic's are RFC 3339 instants */
const DURATION = /^(?:\d{1,6}(?:\.\d{1,6})?(?:ms|s|m|h)){1,4}$/;
const INSTANT = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?Z$/;
/** the documented rate-limit headers, by exact name, and the shape each value must have to be kept */
const LIMIT_HEADERS: Record<string, RegExp> = {
  "retry-after-ms": INT,
  ...Object.fromEntries(["requests", "tokens"].flatMap((k) => [[`x-ratelimit-limit-${k}`, INT], [`x-ratelimit-remaining-${k}`, INT], [`x-ratelimit-reset-${k}`, DURATION]])),
  ...Object.fromEntries(["requests", "tokens", "input-tokens", "output-tokens"].flatMap((k) => [[`anthropic-ratelimit-${k}-limit`, INT], [`anthropic-ratelimit-${k}-remaining`, INT], [`anthropic-ratelimit-${k}-reset`, INSTANT]])),
};
/** one report per provider, status and code a minute, per isolate: a spent quota fails every Pro request at once */
const LIMIT_EVERY_MS = 60_000;
const limitSent = new Map<string, number>();

const codeOf = (limit: ProviderLimit) => (limit.code && LIMIT_CODES.has(limit.code) ? limit.code : "unknown");

/** `Retry-After` as seconds: its delay, or until its HTTP date (RFC 9110), bounded to a day */
function retryAfterSeconds(value: string | null, now: number): number | null {
  if (!value) return null;
  const seconds = INT.test(value.trim()) ? Number(value.trim()) : Math.ceil((Date.parse(value) - now) / 1000);
  return Number.isFinite(seconds) ? Math.min(Math.max(seconds, 0), 86_400) : null;
}

export function buildLimitEvent(c: ReportContext, limit: ProviderLimit, now: number): ServerEvent {
  const code = codeOf(limit);
  const status = String(limit.status);
  const terno: Record<string, string | number> = { rid: c.rid, route: c.route, where: "provider", status: limit.status, upstream: limit.upstream, code, model: limit.model };
  const retry = retryAfterSeconds(limit.headers.get("retry-after"), now);
  if (retry !== null) terno["retry-after"] = retry;
  for (const [name, shape] of Object.entries(LIMIT_HEADERS)) {
    const value = limit.headers.get(name);
    if (value !== null && shape.test(value)) terno[name] = value;
  }
  return {
    event_id: hex32(),
    timestamp: now / 1000,
    platform: "javascript",
    level: "error",
    logger: "terno-cloud",
    release: `cloud@${c.env.CF_VERSION_METADATA?.id ?? "dev"}`,
    environment: c.env.ENVIRONMENT,
    tags: { proc: "cloud", route: c.route, where: "provider", upstream: limit.upstream, status, code, model: limit.model },
    contexts: { terno },
    exception: { values: [{ type: "ProviderLimit", value: `${limit.upstream} ${status} ${code}`, mechanism: { type: "terno", handled: true } }] },
    fingerprint: ["ProviderLimit", limit.upstream, status, code],
  };
}

/** Sends a provider's limit on Terno's key, at most once a minute per kind. Never throws or rejects. */
export function reportProviderLimit(c: ReportContext, limit: ProviderLimit): Promise<void> {
  // a fixed set of kinds (providers × statuses × codes), so the map stays small
  const kind = `${limit.upstream} ${limit.status} ${codeOf(limit)}`;
  // the minute is claimed only by a report that goes out, never by one Sentry's pause held back (Codex review #4)
  const claim = (now: number) => {
    if ((limitSent.get(kind) ?? -Infinity) > now - LIMIT_EVERY_MS) return false;
    limitSent.set(kind, now);
    return true;
  };
  return send(c, (at) => buildLimitEvent(c, limit, at), claim);
}

async function send(c: ReportContext, event: (now: number) => ServerEvent, claim: (now: number) => boolean = () => true): Promise<void> {
  try {
    const ingest = parseDsn(c.env.SENTRY_DSN ?? "");
    // Sentry's own ingest over HTTPS, nowhere else
    if (!ingest || !ingest.url.startsWith("https://") || !new URL(ingest.url).hostname.endsWith(".sentry.io")) return;
    const now = Date.now();
    if (now < limitedUntil || !claim(now)) return;
    const res = await fetch(ingest.url, {
      method: "POST",
      body: serializeEnvelope(event(now), ingest, now),
      headers: { "content-type": "application/x-sentry-envelope", "x-sentry-auth": `Sentry sentry_version=7, sentry_key=${ingest.key}, sentry_client=terno-cloud/1` },
      // never forwarded elsewhere: a redirect is a failure
      redirect: "manual",
      signal: AbortSignal.timeout(SEND_MS),
    });
    await res.body?.cancel().catch(() => {});
    const until = rateLimitUntil(res.status, res.headers, Date.now());
    if (until !== null) limitedUntil = Math.max(limitedUntil, until);
  } catch {
    // a report that can't go out is dropped: it never becomes the request's problem
  }
}
