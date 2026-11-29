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
import { parseDsn, rateLimits, serializeEnvelope, type ItemType } from "./ingest";

export { parseDsn, rateLimits, rateLimitUntil, serializeEnvelope, type Ingest, type ItemType, type RateLimits } from "./ingest";

export type SendResult = { sent: true; status: number } | { sent: false; reason: "policy" | "type" | "error" | "timeout" | "rate" };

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
