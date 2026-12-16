// Plan 475 stage 2: Google Calendar's API v3 over HTTP, as far as Terno uses it: the calendar list, an events page (a
// full read or a sync token's changes) and the writes (insert with Terno's own id, patch and delete under the etag read).
// It holds no state: the account's token is borrowed (the mail provider's session, plan 475 stage 0's TokenLender) and
// fetch is injected, so tests run on recorded pages. Only what Google documents is relied on:
// - lists and sync: https://developers.google.com/workspace/calendar/api/guides/sync (410 = read everything again)
// - errors: https://developers.google.com/workspace/calendar/api/guides/errors
// - conditional writes: https://developers.google.com/workspace/calendar/api/guides/version-resources (412 = changed)

import type { GoogleCalendarEntry, GoogleEvent } from "@terno/calendar/google";

export const GOOGLE_CALENDAR_ROOT = "https://www.googleapis.com/calendar/v3";
/** the most events a page may hold (events.list's documented maximum) */
export const GOOGLE_EVENTS_PAGE = 2500;
/** the most calendar list entries a page may hold (calendarList.list's documented maximum) */
export const GOOGLE_CALENDARS_PAGE = 250;
/** a page's body read at most (2,500 events of a busy calendar stay well under it); more is refused, never buffered */
export const GOOGLE_BODY_MAX = 24 * 1024 * 1024;
const TIMEOUT_MS = 30_000;

/** The account's tokens, lent (never owned): a refused token is invalidated once and the call tried again. */
export interface GoogleTokens {
  token(): Promise<string>;
  invalidate(token: string): void;
}

/**
 * Why a call failed, as Google says it:
 * - `auth`: the token was refused twice (the account needs signing in again: mail's own session says so)
 * - `refused`: the calendar permission wasn't granted or was withdrawn (mail keeps working)
 * - `quota`: a rate or usage limit; try again after `retryAfterMs` at the earliest
 * - `gone`: a sync token expired (read everything again), or the event was deleted
 * - `conflict`: the event changed since it was read (an etag that no longer matches)
 * - `duplicate`: an insert's id is taken (a retry of one that went: read it back)
 * - `notFound`, `forbidden`: the calendar or event isn't there, or isn't the user's to change
 * - `server`, `network`: Google or the way to it failed; the outcome of a write is unknown
 * - `bad`: Google refused the request as written (a bug, never retried)
 */
export type GoogleFailure = "auth" | "refused" | "quota" | "gone" | "conflict" | "duplicate" | "notFound" | "forbidden" | "server" | "network" | "bad";

export class GoogleCalendarError extends Error {
  constructor(readonly failure: GoogleFailure, readonly status: number, readonly reason: string | null, readonly retryAfterMs: number | null = null) {
    super(`google calendar ${failure}${status ? ` (${status}${reason ? ` ${reason}` : ""})` : ""}`);
    this.name = "GoogleCalendarError";
  }
}

const QUOTA = new Set(["rateLimitExceeded", "userRateLimitExceeded", "dailyLimitExceeded", "quotaExceeded", "calendarUsageLimits"]);
const SCOPE = new Set(["insufficientPermissions", "ACCESS_TOKEN_SCOPE_INSUFFICIENT"]);

/** The reasons Google names in an error body (`error.errors[].reason`, and `error.details[].reason` for scopes). */
function reasonsOf(body: string): string[] {
  try {
    const error = (JSON.parse(body) as { error?: { errors?: { reason?: unknown }[]; details?: { reason?: unknown }[]; status?: unknown } }).error;
    const all = [...(error?.errors ?? []), ...(error?.details ?? [])].map((e) => e?.reason).filter((r): r is string => typeof r === "string");
    if (typeof error?.status === "string") all.push(error.status);
    return all;
  } catch {
    return [];
  }
}

/** Retry-After in seconds or as a date; null when absent or unreadable. */
function retryAfter(headers: Headers, now: number): number | null {
  const v = headers.get("retry-after");
  if (!v) return null;
  if (/^\d+$/.test(v.trim())) return Number(v) * 1000;
  const at = Date.parse(v);
  return Number.isFinite(at) ? Math.max(0, at - now) : null;
}

export function classify(status: number, body: string, headers: Headers, now = Date.now()): GoogleCalendarError {
  const reasons = reasonsOf(body);
  const reason = reasons[0] ?? null;
  const has = (set: ReadonlySet<string>) => reasons.some((r) => set.has(r));
  if (status === 401) return new GoogleCalendarError("auth", status, reason);
  if (status === 429 || (status === 403 && has(QUOTA))) return new GoogleCalendarError("quota", status, reason, retryAfter(headers, now));
  if (status === 403 && has(SCOPE)) return new GoogleCalendarError("refused", status, reason);
  if (status === 403) return new GoogleCalendarError("forbidden", status, reason);
  if (status === 404) return new GoogleCalendarError("notFound", status, reason);
  if (status === 409) return new GoogleCalendarError("duplicate", status, reason);
  if (status === 410) return new GoogleCalendarError("gone", status, reason);
  if (status === 412) return new GoogleCalendarError("conflict", status, reason);
  if (status >= 500) return new GoogleCalendarError("server", status, reason, retryAfter(headers, now));
  return new GoogleCalendarError("bad", status, reason);
}

/** A body read up to `limit` bytes; past it the read stops and the call fails (a page is never buffered unbounded). */
async function bodyText(res: Response, limit: number): Promise<string> {
  const length = Number(res.headers.get("content-length"));
  if (Number.isFinite(length) && length > limit) {
    await res.body?.cancel().catch(() => {});
    throw new GoogleCalendarError("bad", res.status, "tooLarge");
  }
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel().catch(() => {});
      throw new GoogleCalendarError("bad", res.status, "tooLarge");
    }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) { all.set(c, at); at += c.byteLength; }
  return new TextDecoder().decode(all);
}

export interface EventsPage {
  items: GoogleEvent[];
  nextPageToken: string | null;
  /** given on a list's last page: the next sync starts from it */
  nextSyncToken: string | null;
  /** the calendar's zone, which an event time without one is read in */
  timeZone: string | null;
  defaultReminders: { method?: string; minutes?: number }[];
}

export interface CalendarListPage {
  items: GoogleCalendarEntry[];
  nextPageToken: string | null;
}

/** Whether Google tells guests of a write: chosen on every write, never left to Google's default. */
export type SendUpdates = "all" | "externalOnly" | "none";

export interface GoogleCalendarApi {
  calendarList(pageToken?: string | null, signal?: AbortSignal): Promise<CalendarListPage>;
  /**
   * A page of a calendar's events, series as their masters and changed or cancelled occurrences (`singleEvents=false`).
   * With `syncToken`, only what changed since it (deletions included, as cancelled); without, everything. A 410 throws
   * `gone`: the token is spent and everything is read again.
   */
  events(calendarId: string, o: { syncToken?: string | null; pageToken?: string | null; signal?: AbortSignal }): Promise<EventsPage>;
  event(calendarId: string, eventId: string, signal?: AbortSignal): Promise<GoogleEvent>;
  /**
   * A series' occurrences between two instants (events.instances), each with its own id, etag and `originalStartTime`:
   * how one occurrence is found to change it on its own. Bounded to one page (the window is a day or two).
   */
  instances(calendarId: string, eventId: string, o: { fromMs: number; toMs: number; signal?: AbortSignal }): Promise<GoogleEvent[]>;
  /** The events with this iCalendar UID (events.list's `iCalUID`): a series' master and its changed occurrences. */
  byICalUID(calendarId: string, uid: string, signal?: AbortSignal): Promise<GoogleEvent[]>;
  insert(calendarId: string, body: GoogleEvent & { id: string }, sendUpdates: SendUpdates, signal?: AbortSignal): Promise<GoogleEvent>;
  /** a change under the etag read: a 412 throws `conflict` (it changed elsewhere since) */
  patch(calendarId: string, eventId: string, body: GoogleEvent, etag: string | null, sendUpdates: SendUpdates, signal?: AbortSignal): Promise<GoogleEvent>;
  remove(calendarId: string, eventId: string, etag: string | null, sendUpdates: SendUpdates, signal?: AbortSignal): Promise<void>;
}

export function googleCalendarApi(o: { fetch: typeof fetch; tokens: GoogleTokens; root?: string; now?: () => number }): GoogleCalendarApi {
  const root = o.root ?? GOOGLE_CALENDAR_ROOT;
  const now = o.now ?? Date.now;
  const cal = (id: string) => `/calendars/${encodeURIComponent(id)}`;
  const ev = (calendarId: string, eventId: string) => `${cal(calendarId)}/events/${encodeURIComponent(eventId)}`;

  async function call<T>(method: string, path: string, init: { query?: Record<string, string | null | undefined>; body?: unknown; etag?: string | null; signal?: AbortSignal; empty?: boolean }, retried = false): Promise<T> {
    const url = new URL(root + path);
    for (const [k, v] of Object.entries(init.query ?? {})) if (v !== null && v !== undefined) url.searchParams.set(k, v);
    const token = await o.tokens.token();
    const signal = init.signal ? AbortSignal.any([init.signal, AbortSignal.timeout(TIMEOUT_MS)]) : AbortSignal.timeout(TIMEOUT_MS);
    let res: Response;
    try {
      res = await o.fetch(url.toString(), {
        method,
        signal,
        redirect: "error",
        headers: {
          authorization: `Bearer ${token}`,
          accept: "application/json",
          ...(init.body !== undefined ? { "content-type": "application/json" } : {}),
          ...(init.etag ? { "if-match": init.etag } : {}),
        },
        ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
      });
    } catch (error) {
      if (init.signal?.aborted) throw error;
      throw new GoogleCalendarError("network", 0, error instanceof Error ? error.name : null);
    }
    if (res.status === 401 && !retried) {
      await res.body?.cancel().catch(() => {});
      o.tokens.invalidate(token);
      return call<T>(method, path, init, true);
    }
    if (!res.ok) throw classify(res.status, await bodyText(res, 65_536).catch(() => ""), res.headers, now());
    if (init.empty) {
      await res.body?.cancel().catch(() => {});
      return undefined as T;
    }
    const text = await bodyText(res, GOOGLE_BODY_MAX);
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new GoogleCalendarError("server", res.status, "unreadable");
    }
  }

  const list = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
  const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

  return {
    async calendarList(pageToken, signal) {
      const r = await call<Record<string, unknown>>("GET", "/users/me/calendarList", { query: { maxResults: String(GOOGLE_CALENDARS_PAGE), pageToken }, signal });
      return { items: list<GoogleCalendarEntry>(r.items), nextPageToken: str(r.nextPageToken) };
    },
    async events(calendarId, q) {
      const r = await call<Record<string, unknown>>("GET", `${cal(calendarId)}/events`, {
        // the same parameters on every read of a sync (the guide's rule); syncToken takes none of the time bounds
        query: { singleEvents: "false", maxResults: String(GOOGLE_EVENTS_PAGE), syncToken: q.syncToken, pageToken: q.pageToken },
        signal: q.signal,
      });
      return { items: list<GoogleEvent>(r.items), nextPageToken: str(r.nextPageToken), nextSyncToken: str(r.nextSyncToken), timeZone: str(r.timeZone), defaultReminders: list(r.defaultReminders) };
    },
    event(calendarId, eventId, signal) {
      return call<GoogleEvent>("GET", ev(calendarId, eventId), { signal });
    },
    async instances(calendarId, eventId, q) {
      const r = await call<Record<string, unknown>>("GET", `${ev(calendarId, eventId)}/instances`, {
        query: { timeMin: new Date(q.fromMs).toISOString(), timeMax: new Date(q.toMs).toISOString(), maxResults: "50", showDeleted: "true" },
        signal: q.signal,
      });
      return list<GoogleEvent>(r.items);
    },
    async byICalUID(calendarId, uid, signal) {
      const r = await call<Record<string, unknown>>("GET", `${cal(calendarId)}/events`, { query: { iCalUID: uid, singleEvents: "false", maxResults: "50" }, signal });
      return list<GoogleEvent>(r.items);
    },
    insert(calendarId, body, sendUpdates, signal) {
      // an insert names its event by `id` or `iCalUID`, never both (events.insert's rule): Terno's id, for retries
      const { iCalUID: _uid, ...named } = body;
      return call<GoogleEvent>("POST", `${cal(calendarId)}/events`, { query: { sendUpdates }, body: named, signal });
    },
    patch(calendarId, eventId, body, etag, sendUpdates, signal) {
      return call<GoogleEvent>("PATCH", ev(calendarId, eventId), { query: { sendUpdates }, body, etag, signal });
    },
    async remove(calendarId, eventId, etag, sendUpdates, signal) {
      await call<void>("DELETE", ev(calendarId, eventId), { query: { sendUpdates }, etag, signal, empty: true });
    },
  };
}
