/**
 * Plan 303: the server's own bugs, to Sentry's `terno` project (`proc: cloud`), through `@terno/core`'s envelope (plan
 * 78, no SDK). Only what's ours: a handler's throw that isn't a Refusal, a background job's failure. An event is built
 * from an allowlist, never from the request: a known class name (else "Error"), an HTTP status when the error carries
 * one, frames in the Worker's own code, the route's pattern, the Worker's request id, where it happened and the deploy.
 * Never the error's message, a body, a header, an address, a token, a key, an account, an install or the relay's
 * client-chosen request id. Sent from `waitUntil`, with a short deadline, and never able to fail the request.
 */
import { parseDsn, rateLimitUntil, serializeEnvelope } from "@terno/core/diag/ingest";
import { normalizeError } from "@terno/core/diag/error";

/** what a report needs of the request's context (plain, so tests build events without the Worker's types) */
export interface ReportContext {
  env: { ENVIRONMENT: string; SENTRY_DSN?: string; CF_VERSION_METADATA?: { id: string } };
  rid: string;
  route: string;
}

/** where the error happened: the request itself, or a job after its answer */
export type Where = "request" | "sweep" | "resync" | "settle" | "usage";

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
export async function reportError(c: ReportContext, error: unknown, where: Where, status?: number): Promise<void> {
  try {
    const ingest = parseDsn(c.env.SENTRY_DSN ?? "");
    // Sentry's own ingest over HTTPS, nowhere else
    if (!ingest || !ingest.url.startsWith("https://") || !new URL(ingest.url).hostname.endsWith(".sentry.io")) return;
    const now = Date.now();
    if (now < limitedUntil) return;
    const res = await fetch(ingest.url, {
      method: "POST",
      body: serializeEnvelope(buildEvent(c, error, where, status, now), ingest, now),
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
