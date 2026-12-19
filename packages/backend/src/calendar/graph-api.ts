// Plan 475 stage 3: Microsoft Graph's calendar API (v1.0) over HTTP, as far as Terno uses it: the calendar list, the
// default calendar's changes in a window (`calendarView/delta`), another calendar's events in a window (`calendarView`)
// and the writes (create with a `transactionId`, update, delete). It holds no state: the account's token is borrowed
// (the mail session's, plan 475 stage 0) and fetch is injected. Only what Graph documents is relied on:
// - delta: https://learn.microsoft.com/en-us/graph/api/event-delta?view=graph-rest-1.0 (the window once, then its links;
//   `Prefer: odata.maxpagesize`; a deletion as `@removed`) and the expiry the delta overview names, 410 or
//   `syncStateNotFound` (https://learn.microsoft.com/en-us/graph/delta-query-overview)
// - a calendar's view: https://learn.microsoft.com/en-us/graph/api/calendar-list-calendarview?view=graph-rest-1.0 ($top
//   up to 1000, `@odata.nextLink`, `Prefer: outlook.timezone`)
// - ids that survive a move: https://learn.microsoft.com/en-us/graph/outlook-immutable-id (`Prefer: IdType`)
// - throttling: https://learn.microsoft.com/en-us/graph/throttling (429, Retry-After)
// - a series' instances: https://learn.microsoft.com/en-us/graph/api/event-list-instances?view=graph-rest-1.0
// - a meeting message's event: https://learn.microsoft.com/en-us/graph/api/eventmessage-get?view=graph-rest-1.0 (`$expand`)
// - answers: event-accept, event-tentativelyaccept, event-decline (`sendResponse`, 202 with no body)
// Graph documents no `If-Match` on an event's update (event-update lists only Authorization), so no write here is
// conditional: a writer reads the event's `changeKey` again first, and never promises an atomic check.

import type { GraphCalendarEntry, GraphEvent } from "@terno/calendar/graph";
import type { GoogleTokens } from "./google-api";
import { boundedText, retryAfter } from "./http";

export const GRAPH_ROOT = "https://graph.microsoft.com/v1.0";
/** events a delta page asks for at most (`Prefer: odata.maxpagesize`; Graph may send fewer) */
export const GRAPH_DELTA_PAGE = 200;
/** events a calendar view page asks for (`$top`, at most 1000) */
export const GRAPH_VIEW_PAGE = 500;
/** a page's body read at most; more is refused, never buffered */
export const GRAPH_BODY_MAX = 24 * 1024 * 1024;
/** a nextLink or deltaLink is opaque: kept whole, within a bound (as mail's Graph client keeps them) */
const LINK_MAX = 16_384;
const TIMEOUT_MS = 30_000;
/** every read in UTC, every id immutable (the same event keeps its id when it moves) */
const PREFER = 'outlook.timezone="UTC", IdType="ImmutableId"';

/**
 * Why a call failed, as Graph says it:
 * - `auth`: the token was refused twice (mail's own session says the account needs signing in again)
 * - `refused`: the calendar permission wasn't granted or was withdrawn (403 or `ErrorAccessDenied`); mail keeps working
 * - `quota`: throttled (429, or 503 with a Retry-After); try again after `retryAfterMs` at the earliest
 * - `gone`: a delta link expired (410 or `syncStateNotFound`: read the window again), or the event was deleted
 * - `conflict`: Graph refused a write as conflicting (409, 412)
 * - `notFound`: the calendar or event isn't there
 * - `server`, `network`: Graph or the way to it failed; the outcome of a write is unknown
 * - `bad`: Graph refused the request as written, or answered with what isn't a page (never retried)
 */
export type GraphFailure = "auth" | "refused" | "quota" | "gone" | "conflict" | "notFound" | "server" | "network" | "bad";

export class GraphCalendarError extends Error {
  constructor(readonly failure: GraphFailure, readonly status: number, readonly code: string | null, readonly retryAfterMs: number | null = null) {
    super(`graph calendar ${failure}${status ? ` (${status}${code ? ` ${code}` : ""})` : ""}`);
    this.name = "GraphCalendarError";
  }
}

/** Graph's error codes (`error.code` and `error.innerError.code`). */
function codesOf(body: string): string[] {
  try {
    const error = (JSON.parse(body) as { error?: { code?: unknown; innerError?: { code?: unknown }; innererror?: { code?: unknown } } }).error;
    return [error?.code, error?.innerError?.code, error?.innererror?.code].filter((c): c is string => typeof c === "string");
  } catch {
    return [];
  }
}

export function classify(status: number, body: string, headers: Headers, o: { delta?: boolean } = {}, now = Date.now()): GraphCalendarError {
  const codes = codesOf(body);
  const code = codes[0] ?? null;
  const has = (c: string) => codes.some((x) => x.toLowerCase() === c.toLowerCase());
  if (status === 401) return new GraphCalendarError("auth", status, code);
  if (status === 429) return new GraphCalendarError("quota", status, code, retryAfter(headers, now));
  const wait = retryAfter(headers, now);
  if (status === 503 && wait !== null) return new GraphCalendarError("quota", status, code, wait);
  if (status === 410 || (o.delta && status >= 400 && status < 500 && has("syncStateNotFound"))) return new GraphCalendarError("gone", status, code);
  if (status === 403 || has("ErrorAccessDenied")) return new GraphCalendarError("refused", status, code);
  if (status === 404) return new GraphCalendarError("notFound", status, code);
  if (status === 409 || status === 412) return new GraphCalendarError("conflict", status, code);
  if (status >= 500) return new GraphCalendarError("server", status, code, wait);
  return new GraphCalendarError("bad", status, code);
}

/** A collection page: its items, and at most one of a next link (more of this read) and a delta link (the read's end). */
export interface GraphPage<T> {
  items: T[];
  next: string | null;
  delta: string | null;
}

/** The window a read covers (ISO 8601 instants), given once: a delta's links carry it after. */
export interface GraphWindow {
  start: string;
  end: string;
}

export interface GraphCalendarApi {
  calendars(next?: string | null, signal?: AbortSignal): Promise<GraphPage<GraphCalendarEntry>>;
  /**
   * The default calendar's changes in a window: from its start (`window`) or a link Graph gave (`link`, a next or delta
   * link). Single events, occurrences and exceptions; a deletion (or one gone from the window) as `@removed`. An expired
   * link throws `gone`.
   */
  delta(o: { window?: GraphWindow; link?: string | null; signal?: AbortSignal }): Promise<GraphPage<GraphEvent>>;
  /** A calendar's events in a window, a page at a time: single events, occurrences and exceptions. */
  view(calendarId: string, o: { window?: GraphWindow; link?: string | null; signal?: AbortSignal }): Promise<GraphPage<GraphEvent>>;
  event(eventId: string, signal?: AbortSignal): Promise<GraphEvent>;
  /** a create named by Terno's `transactionId`, so a retry Graph already took isn't made twice */
  create(calendarId: string, body: GraphEvent & { transactionId: string }, signal?: AbortSignal): Promise<GraphEvent>;
  /** an update, unconditional (Graph documents no If-Match): the caller read the event's changeKey first */
  update(eventId: string, body: GraphEvent, signal?: AbortSignal): Promise<GraphEvent>;
  remove(eventId: string, signal?: AbortSignal): Promise<void>;
  /** a series' occurrences and exceptions in a window (`instances`): one is found by its original start */
  instances(masterId: string, window: GraphWindow, signal?: AbortSignal): Promise<GraphEvent[]>;
  /**
   * The event a meeting message is about (an `eventMessage`'s `event`, expanded): a request's, its series' or the
   * occurrence's. Null when the message isn't a meeting message, or names no event.
   */
  eventOfMessage(messageId: string, signal?: AbortSignal): Promise<GraphEvent | null>;
  /** the user's answer to an invitation, the organizer told (`accept`, `tentativelyAccept`, `decline` with `sendResponse`) */
  respond(eventId: string, answer: "accepted" | "tentative" | "declined", signal?: AbortSignal): Promise<void>;
}

/** how many of a series' instances one read takes at most (a window of three days never holds more) */
const INSTANCES_MAX = 50;
const RESPOND: Readonly<Record<"accepted" | "tentative" | "declined", string>> = { accepted: "accept", tentative: "tentativelyAccept", declined: "decline" };

import type { GraphBusy } from "./provider-actions";
export function graphCalendarApi(o: { fetch: typeof fetch; tokens: GoogleTokens; root?: string; now?: () => number }): GraphCalendarApi & {
  schedules(body: unknown, signal: AbortSignal): Promise<GraphBusy>;
  calendar(id: string, signal: AbortSignal): Promise<GraphCalendarEntry>;
  createCalendar(name: string, signal: AbortSignal): Promise<GraphCalendarEntry>;
  deleteCalendar(id: string, signal: AbortSignal): Promise<void>;
} {
  const root = (o.root ?? GRAPH_ROOT).replace(/\/$/, "");
  const base = new URL(root);
  const now = o.now ?? Date.now;
  const enc = encodeURIComponent;

  /**
   * A path under Graph's root, or a link Graph handed back: only ever to Graph's own root (privacy: plan 97), never
   * elsewhere on its host, never with credentials in it (as mail's Graph client checks its links).
   */
  function resolve(target: string): string {
    let url: URL;
    try { url = new URL(target.startsWith("/") ? `${root}${target}` : target); } catch { throw new GraphCalendarError("bad", 0, "link"); }
    if (target.length > LINK_MAX || url.origin !== base.origin || !url.pathname.startsWith(`${base.pathname.replace(/\/$/, "")}/`) || url.username || url.password) throw new GraphCalendarError("bad", 0, "link");
    return url.href;
  }

  async function call<T>(method: string, target: string, init: { body?: unknown; prefer?: string; signal?: AbortSignal; empty?: boolean; delta?: boolean }, retried = false): Promise<T> {
    const url = resolve(target);
    const token = await o.tokens.token();
    const signal = init.signal ? AbortSignal.any([init.signal, AbortSignal.timeout(TIMEOUT_MS)]) : AbortSignal.timeout(TIMEOUT_MS);
    let res: Response;
    try {
      res = await o.fetch(url, {
        method,
        signal,
        redirect: "error",
        headers: {
          authorization: `Bearer ${token}`,
          accept: "application/json",
          prefer: init.prefer ? `${PREFER}, ${init.prefer}` : PREFER,
          ...(init.body !== undefined ? { "content-type": "application/json" } : {}),
        },
        ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
      });
    } catch (error) {
      if (init.signal?.aborted) throw error;
      throw new GraphCalendarError("network", 0, error instanceof Error ? error.name : null);
    }
    if (res.status === 401 && !retried) {
      await res.body?.cancel().catch(() => {});
      o.tokens.invalidate(token);
      return call<T>(method, target, init, true);
    }
    if (!res.ok) throw classify(res.status, await boundedText(res, 65_536, () => new Error("too large")).catch(() => ""), res.headers, { delta: init.delta }, now());
    if (init.empty) {
      await res.body?.cancel().catch(() => {});
      return undefined as T;
    }
    const text = await boundedText(res, GRAPH_BODY_MAX, () => new GraphCalendarError("bad", res.status, "tooLarge"));
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new GraphCalendarError("server", res.status, "unreadable");
    }
  }

  /** A page as Graph documents one: `value`, and a next link or a delta link (never both), each checked before it's kept. */
  function pageOf<T>(r: unknown): GraphPage<T> {
    if (typeof r !== "object" || r === null || !Array.isArray((r as { value?: unknown }).value)) throw new GraphCalendarError("bad", 200, "page");
    const v = r as Record<string, unknown>;
    const link = (k: string): string | null => {
      const l = v[k];
      if (l === undefined || l === null) return null;
      if (typeof l !== "string" || !l) throw new GraphCalendarError("bad", 200, "link");
      resolve(l);
      return l;
    };
    const next = link("@odata.nextLink"), delta = link("@odata.deltaLink");
    if (next && delta) throw new GraphCalendarError("bad", 200, "page");
    return { items: (v.value as unknown[]).filter((x): x is T => typeof x === "object" && x !== null && !Array.isArray(x)), next, delta };
  }

  const windowQuery = (w: GraphWindow) => `startDateTime=${enc(w.start)}&endDateTime=${enc(w.end)}`;
  const first = (path: string, o2: { window?: GraphWindow; link?: string | null }, extra = "") => {
    if (o2.link) return o2.link;
    if (!o2.window) throw new GraphCalendarError("bad", 0, "window");
    return `${path}?${windowQuery(o2.window)}${extra}`;
  };

  return {
    schedules: (body, signal) => call("POST", "/me/calendar/getSchedule", { body, signal }),
    calendar: (id, signal) => call("GET", `/me/calendars/${enc(id)}`, { signal }),
    createCalendar: (name, signal) => call("POST", "/me/calendars", { body: { name }, signal }),
    deleteCalendar: (id, signal) => call("DELETE", `/me/calendars/${enc(id)}`, { signal, empty: true }),
    async calendars(next, signal) {
      return pageOf<GraphCalendarEntry>(await call("GET", next ?? "/me/calendars", { signal }));
    },
    async delta(q) {
      return pageOf<GraphEvent>(await call("GET", first("/me/calendarView/delta", q), { prefer: `odata.maxpagesize=${GRAPH_DELTA_PAGE}`, signal: q.signal, delta: true }));
    },
    async view(calendarId, q) {
      return pageOf<GraphEvent>(await call("GET", first(`/me/calendars/${enc(calendarId)}/calendarView`, q, `&$top=${GRAPH_VIEW_PAGE}`), { signal: q.signal }));
    },
    event(eventId, signal) {
      return call<GraphEvent>("GET", `/me/events/${enc(eventId)}`, { signal });
    },
    create(calendarId, body, signal) {
      return call<GraphEvent>("POST", `/me/calendars/${enc(calendarId)}/events`, { body, signal });
    },
    update(eventId, body, signal) {
      return call<GraphEvent>("PATCH", `/me/events/${enc(eventId)}`, { body, signal });
    },
    async remove(eventId, signal) {
      await call<void>("DELETE", `/me/events/${enc(eventId)}`, { signal, empty: true });
    },
    async instances(masterId, w, signal) {
      return pageOf<GraphEvent>(await call("GET", `/me/events/${enc(masterId)}/instances?${windowQuery(w)}&$top=${INSTANCES_MAX}`, { signal })).items;
    },
    async eventOfMessage(messageId, signal) {
      const m = await call<{ event?: unknown }>("GET", `/me/messages/${enc(messageId)}?$expand=${enc("microsoft.graph.eventMessage/event")}`, { signal });
      const e = m && typeof m === "object" ? m.event : null;
      return e && typeof e === "object" && !Array.isArray(e) ? (e as GraphEvent) : null;
    },
    async respond(eventId, answer, signal) {
      await call<void>("POST", `/me/events/${enc(eventId)}/${RESPOND[answer]}`, { body: { sendResponse: true }, signal, empty: true });
    },
  };
}
