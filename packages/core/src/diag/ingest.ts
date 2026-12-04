/**
 * Sentry's ingest, the parts with no host in them (plan 78, plan 303): a DSN's envelope endpoint, an envelope's exact
 * bytes, and Sentry's rate-limit rules. No imports, so a Worker (the Pro server) uses them as the app's reporter does.
 */

/** What an envelope carries: an error report, or the user's feedback (Sentry's `feedback` item). */
export type ItemType = "event" | "feedback";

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

/** The envelope, exactly: its header, one item header, and the event the preview shows, the feedback as built, or (plan 303) the server's own. */
export function serializeEnvelope(event: { event_id: string }, ingest: Ingest, now = Date.now(), type: ItemType = "event"): string {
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
