/**
 * Sentry's ingest, without its SDK (plan 78): a report built elsewhere
 * (report.ts) goes out as a one-event envelope over whatever fetch the host
 * hands in; feedback the user wrote (feedback.ts, plan 332) as a one-feedback one. The consent boundary is asked for every report at send time, so
 * revoking it stops the very next one. No queue, no flush on quit, no
 * integrations, sessions or client reports: one request per report the user
 * chose to send. Rate limits are a stored deadline (no timer). Loaded lazily,
 * and only by builds that were given a DSN.
 */
import type { FeedbackEvent } from "./feedback";
import type { ReportEvent } from "./report";

/** What an envelope carries: an error report, or the user's feedback (Sentry's `feedback` item). */
export type ItemType = "event" | "feedback";

export type SendResult = { sent: true; status: number } | { sent: false; reason: "policy" | "type" | "error" | "timeout" | "rate" };

export interface Ingest {
  /** <scheme>://<host>/<path>api/<project>/envelope/ */
  url: string;
  key: string;
  dsn: string;
}

/** A DSN's envelope endpoint and public key; null for anything that isn't one. */
export function parseDsn(dsn: string): Ingest | null {
  let u: URL;
  try {
    u = new URL(dsn);
  } catch {
    return null;
  }
  if ((u.protocol !== "https:" && u.protocol !== "http:") || !u.username || u.password) return null;
  const parts = u.pathname.split("/").filter(Boolean);
  const project = parts.pop();
  if (!project || !/^\d+$/.test(project)) return null;
  const prefix = parts.length ? `/${parts.join("/")}` : "";
  let key: string;
  try {
    key = decodeURIComponent(u.username);
  } catch {
    // a malformed escape in an override: no DSN, never a throw at startup
    return null;
  }
  return { url: `${u.protocol}//${u.host}${prefix}/api/${project}/envelope/`, key, dsn: `${u.protocol}//${u.username}@${u.host}${prefix}/${project}` };
}

function utf8Length(s: string): number {
  return new TextEncoder().encode(s).length;
}

/** The envelope, exactly: its header, one item header, and the event the preview shows (or the feedback as built). */
export function serializeEnvelope(event: ReportEvent | FeedbackEvent, ingest: Ingest, now = Date.now(), type: ItemType = "event"): string {
  const payload = JSON.stringify(event);
  const header = JSON.stringify({ event_id: event.event_id, sent_at: new Date(now).toISOString(), dsn: ingest.dsn });
  return `${header}\n${JSON.stringify({ type, length: utf8Length(payload) })}\n${payload}\n`;
}

const DEFAULT_RETRY_MS = 60_000;

/** Sentry's rate-limit categories that hold each item back (plan 332: feedback is its own). */
const CATEGORIES: Record<ItemType, readonly string[]> = { event: ["error", "default"], feedback: ["feedback"] };

export type RateLimits = Record<ItemType, number | null>;

/**
 * Until when each item type may not be sent, from any response's headers, whatever it answered (Sentry's rules):
 * X-Sentry-Rate-Limits wins when present (an item with no categories covers all of them; seconds may have a fraction);
 * else a 429's Retry-After (seconds or an HTTP date), else 60 s, for every type. Null: not limited.
 */
export function rateLimits(status: number, headers: { get(name: string): string | null }, now = Date.now()): RateLimits {
  const out: RateLimits = { event: null, feedback: null };
  const limits = headers.get("X-Sentry-Rate-Limits");
  if (limits) {
    for (const item of limits.split(",")) {
      const [after, categories = ""] = item.trim().split(":", 3);
      const seconds = Number.parseFloat(after ?? "");
      const until = now + (Number.isFinite(seconds) && seconds >= 0 ? seconds : 60) * 1000;
      const cats = categories.split(";").filter(Boolean);
      for (const type of ["event", "feedback"] as const) {
        if (cats.length === 0 || cats.some((c) => CATEGORIES[type].includes(c))) out[type] = Math.max(out[type] ?? 0, until);
      }
    }
    return out;
  }
  if (status !== 429) return out;
  let until = now + DEFAULT_RETRY_MS;
  const after = headers.get("Retry-After");
  if (after) {
    const seconds = Number(after);
    const date = Date.parse(after);
    if (Number.isFinite(seconds) && seconds >= 0) until = now + seconds * 1000;
    else if (!Number.isNaN(date)) until = Math.max(now, date);
  }
  return { event: until, feedback: until };
}

/** Until when error reports may not be sent (see rateLimits). */
export function rateLimitUntil(status: number, headers: { get(name: string): string | null }, now = Date.now()): number | null {
  return rateLimits(status, headers, now).event;
}

export type ReportFetch = (
  url: string,
  init: { method: "POST"; body: string; headers: Record<string, string>; signal: AbortSignal },
) => Promise<{ status: number; headers: { get(name: string): string | null } }>;

export interface ReporterOptions {
  dsn: string;
  /** terno/<version>, in the auth header */
  client: string;
  /**
   * "header" (main): X-Sentry-Auth and the envelope content type. "query" (a
   * page): the key in the URL and a text/plain body, a simple request with no
   * CORS preflight, the way Sentry's browser SDK sends.
   */
  auth?: "header" | "query";
  fetch: ReportFetch;
  /** asked for every report and every feedback, at send time */
  allow(eventId: string, type: ItemType): boolean;
  /** every report's (and feedback's) fate (counted by the host; never logged as a report itself) */
  onResult?(eventId: string, result: SendResult, type: ItemType): void;
  now?: () => number;
}

export interface Reporter {
  /** resolves with what happened to this report */
  send(event: ReportEvent): Promise<SendResult>;
  /** plan 332: the user's feedback, the same way (its own rate limit) */
  sendFeedback(event: FeedbackEvent): Promise<SendResult>;
  close(): void;
}

const SEND_TIMEOUT_MS = 30_000;

export function createReporter(o: ReporterOptions): Reporter {
  const ingest = parseDsn(o.dsn);
  const now = o.now ?? Date.now;
  const limitedUntil: Record<ItemType, number> = { event: 0, feedback: 0 };
  // an event goes out once at a time: a second send of the same id waits for the first
  const inFlight = new Map<string, Promise<SendResult>>();
  const controllers = new Set<AbortController>();
  let closed = false;

  async function attempt(event: ReportEvent | FeedbackEvent, type: ItemType): Promise<SendResult> {
    if (!ingest || closed) return { sent: false, reason: "policy" };
    if (!o.allow(event.event_id, type)) return { sent: false, reason: "policy" };
    if (now() < limitedUntil[type]) return { sent: false, reason: "rate" };
    const controller = new AbortController();
    controllers.add(controller);
    const timer = setTimeout(() => controller.abort(), SEND_TIMEOUT_MS);
    try {
      const query = o.auth === "query";
      const res = await o.fetch(query ? `${ingest.url}?sentry_version=7&sentry_key=${encodeURIComponent(ingest.key)}&sentry_client=${encodeURIComponent(o.client)}` : ingest.url, {
        method: "POST",
        body: serializeEnvelope(event, ingest, now(), type),
        headers: query ? { "Content-Type": "text/plain;charset=UTF-8" } : { "Content-Type": "application/x-sentry-envelope", "X-Sentry-Auth": `Sentry sentry_version=7, sentry_key=${ingest.key}, sentry_client=${o.client}` },
        signal: controller.signal,
      });
      // a limit announced on any answer holds back what it names, not only this item's type
      const limits = rateLimits(res.status, res.headers, now());
      for (const t of ["event", "feedback"] as const) if (limits[t] !== null) limitedUntil[t] = Math.max(limitedUntil[t], limits[t]!);
      if (res.status >= 200 && res.status < 300) return { sent: true, status: res.status };
      return { sent: false, reason: res.status === 429 ? "rate" : "error" };
    } catch {
      return { sent: false, reason: controller.signal.aborted && !closed ? "timeout" : "error" };
    } finally {
      clearTimeout(timer);
      controllers.delete(controller);
    }
  }

  function once(event: ReportEvent | FeedbackEvent, type: ItemType): Promise<SendResult> {
    const running = inFlight.get(event.event_id);
    if (running) return running;
    const p = attempt(event, type).then((r) => {
      inFlight.delete(event.event_id);
      o.onResult?.(event.event_id, r, type);
      return r;
    });
    inFlight.set(event.event_id, p);
    return p;
  }

  return {
    send: (event) => once(event, "event"),
    sendFeedback: (event) => once(event, "feedback"),
    close() {
      // never finish on the way out: a report must not outlive the decision that allowed it
      closed = true;
      for (const c of controllers) c.abort();
    },
  };
}
