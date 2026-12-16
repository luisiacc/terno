// Plan 475 stage 3: an Outlook account's calendars mirrored into the store, read only. The calendar list is read whole
// (new calendars added, renamed ones followed, removed ones dropped with their events). Graph v1.0 has no unbounded
// events delta, so events are read in a rolling window, one year back to two ahead (§3, Codex #11):
// - the default calendar by `calendarView/delta`: the whole window once, then only what changed by the delta link the
//   last page gave; the window moves on each month (or when Graph says the link expired) and is read whole again;
// - every other shown calendar by a plain `calendarView` of the window, read whole at most every few minutes (Graph
//   documents its delta for the default calendar alone), unchanged events (same `changeKey`) written nothing.
// A read whole sweeps what Graph no longer has in the window. A delta's `@removed` may be an event deleted or one that
// left the window; either way it leaves the mirror, which holds the window only.
//
// Series are stored as Graph gives them, never expanded by Terno: a calendar view gives occurrences and exceptions but
// never the series' master, and the master's cancelled occurrences need `$select`, which a delta refuses. So each
// occurrence is a row of its own (an override of its series, keyed by the master's id and its original start) and the
// master is read only to change a series (the writes, another stage). Nothing here writes to Outlook.

import { calendarFromGraph, eventFromGraph, graphMyAnswer, type GraphCalendarEntry, type GraphEvent } from "@terno/calendar/graph";
import type { CalendarEvent } from "@terno/calendar/model";
import { MICROSOFT_CALENDAR_SCOPES } from "@terno/mail/portable";
import type { CalendarRecord, EventInput, EventRecord } from "@terno/store";
import { GraphCalendarError, graphCalendarApi, type GraphCalendarApi, type GraphPage, type GraphWindow } from "./graph-api";
import type { GoogleSyncHost as CalendarSyncHost } from "./google-sync";
import type { RemoteAdapter } from "./remote";
import { writeSeries } from "./family";
import { importInput } from "./transfer";
import { instantOf } from "./times";

/** Calendar list pages read at most: far beyond anyone's list, and never a loop. */
const LIST_PAGES_MAX = 20;
/** Event pages read per calendar per sync (200 or 500 each); a window bigger than that is read on at the next pass. */
const EVENT_PAGES_MAX = 100;
/** A calendar other than the default one is read whole at most this often (each read is the whole window). */
export const VIEW_EVERY_MS = 10 * 60_000;
/** The fields of Graph's own an event keeps in its row (`detail.graph`): not the body, which is the notes already. */
const UNKEPT = new Set(["body"]);

/** What a calendar keeps of its sync in `sync_json`. */
interface GraphSyncState {
  /** the window's month (`2027-01`): the window starts a year before it and ends two years after */
  anchor?: string | null;
  /** the default calendar's: where its next delta starts */
  deltaLink?: string | null;
  /** another calendar's: when its window was last read whole */
  readAt?: number | null;
}

const syncOf = (c: CalendarRecord): GraphSyncState => c.sync as GraphSyncState;

/**
 * A read cut short by the page cap, carried to the next pass (and the next sync) instead of starting again from its
 * first page, so a window bigger than one pass still ends (Astra's stage 2 review #12). Kept in memory, per store and
 * calendar: a restart reads from the beginning, as before.
 */
interface Resume {
  anchor: string;
  link: string;
  full: boolean;
  seen: Set<string>;
}
const resumes = new WeakMap<object, Map<number, Resume>>();
const resumesOf = (store: object) => {
  let m = resumes.get(store);
  if (!m) resumes.set(store, (m = new Map()));
  return m;
};

/** The window for a moment: from the first of its month (UTC) a year back, to the same day two years on. */
export function windowAt(nowMs: number): { anchor: string; window: GraphWindow } {
  const d = new Date(nowMs);
  const y = d.getUTCFullYear(), m = d.getUTCMonth();
  return { anchor: `${y}-${String(m + 1).padStart(2, "0")}`, window: { start: new Date(Date.UTC(y - 1, m, 1)).toISOString(), end: new Date(Date.UTC(y + 2, m, 1)).toISOString() } };
}

const ANSWER: Readonly<Record<string, EventInput["myAnswer"]>> = { accepted: "accepted", tentative: "tentative", declined: "declined", "needs-action": "needsAction" };

/**
 * The account's calendar list as Graph has it now: one added there is added here (the default and the user's own
 * shown), one renamed or whose access changed follows, one gone is dropped with its events. True when anything changed.
 */
export async function syncGraphCalendars(host: CalendarSyncHost, accountId: number, accountEmail: string, api: GraphCalendarApi, signal?: AbortSignal): Promise<boolean> {
  const entries: GraphCalendarEntry[] = [];
  let next: string | null = null;
  for (let page = 0; page < LIST_PAGES_MAX; page++) {
    const r: GraphPage<GraphCalendarEntry> = await api.calendars(next, signal);
    entries.push(...r.items);
    next = r.next;
    if (!next) break;
  }
  // a list cut short (more pages than read) never drops a calendar it didn't reach
  const whole = next === null;
  if (!host.live()) return false;
  return host.write(async () => {
    if (!host.live()) return false;
    const store = host.store.calendar;
    const mine = (await store.calendars()).filter((c) => c.source === "graph" && c.accountId === accountId);
    const byRemote = new Map(mine.map((c) => [c.remoteId, c]));
    const now = host.now();
    const listed = new Set<string>();
    let changed = false;
    for (const [i, entry] of entries.entries()) {
      const c = calendarFromGraph(entry, { accountId, accountEmail, position: 1000 + i });
      if (!c || !c.remoteId || listed.has(c.remoteId)) continue;
      listed.add(c.remoteId);
      const was = byRemote.get(c.remoteId);
      if (!was) {
        await store.createCalendar({ syncId: host.uuid(), accountId, source: "graph", remoteId: c.remoteId, name: c.name, access: c.access === "unknown" ? "reader" : c.access, primary: c.primary, visible: c.visible, position: c.position, now });
        changed = true;
        continue;
      }
      const access = c.access === "unknown" ? was.access : c.access;
      if (was.name !== c.name || was.access !== access) {
        await store.updateCalendar(was.id, { name: c.name, ...(access !== "unknown" && { access }), now });
        changed = true;
      }
    }
    if (whole)
      for (const c of mine)
        if (c.remoteId && !listed.has(c.remoteId)) {
          await store.removeCalendar(c.id);
          changed = true;
        }
    return changed;
  });
}

/** One of Graph's events as a save's input for this calendar (Graph's id, changeKey, the user's answer and its own fields kept). */
function inputOf(e: CalendarEvent, g: GraphEvent, cal: CalendarRecord, stored: readonly EventRecord[], host: CalendarSyncHost): EventInput | null {
  const input = importInput(e, cal.id, cal.zone ?? "UTC", host.uuid(), host.now());
  if (!input) return null;
  const was = stored.find((s) => s.recurrenceId === (input.recurrenceId ?? ""));
  const answer = graphMyAnswer(g);
  const kept = Object.fromEntries(Object.entries(e.extra).filter(([k]) => !UNKEPT.has(k)));
  return {
    ...input,
    ...(was && { id: was.id, syncId: was.syncId }),
    remoteId: e.remoteId,
    etag: e.etag,
    myAnswer: answer ? (ANSWER[answer] ?? null) : null,
    detail: {
      ...input.detail,
      ...(e.attendees.length && { attendees: e.attendees.map((a) => ({ email: a.email, name: a.name, answer: a.answer, role: a.role })) }),
      ...(Object.keys(kept).length && { graph: kept }),
    },
  };
}

export interface GraphEventsSync {
  /** rows written or removed */
  changed: number;
  /** the whole window was read (first time, a new month, a link expired, or another calendar's read) */
  full: boolean;
  /** more pages are left for the next pass */
  more: boolean;
}

/**
 * One calendar's events brought up to date: the default calendar's by delta, another's by a read of the window. The
 * delta link is kept only once the last page is written, so a sync cut off reads those pages again next time (writing
 * them again changes nothing). `isDefault`: Graph's delta covers this calendar.
 */
export async function syncGraphEvents(host: CalendarSyncHost, cal: CalendarRecord, api: GraphCalendarApi, o: { isDefault: boolean; signal?: AbortSignal }): Promise<GraphEventsSync> {
  if (cal.source !== "graph" || !cal.remoteId) return { changed: 0, full: false, more: false };
  const store = host.store.calendar;
  const state = syncOf(cal);
  const { anchor, window } = windowAt(host.now());
  const sameWindow = state.anchor === anchor;
  // another calendar read whole a moment ago: nothing to do yet
  if (!o.isDefault && sameWindow && typeof state.readAt === "number" && host.now() - state.readAt < VIEW_EVERY_MS) return { changed: 0, full: false, more: false };
  const carried = resumesOf(host.store).get(cal.id);
  const resume = carried && carried.anchor === anchor ? carried : null;
  resumesOf(host.store).delete(cal.id);
  let link = resume ? resume.link : o.isDefault && sameWindow ? (state.deltaLink ?? null) : null;
  let full = resume ? resume.full : link === null;
  let seen = resume ? resume.seen : new Set<string>();
  let restarted = false;
  let changed = 0;
  let pages = 0;
  let deltaLink: string | null = null;

  /** A row gone by its Graph id (deleted, left the window, or no longer one Terno can read). */
  const drop = (id: string) =>
    host.write(async () => {
      const row = await store.eventByRemote(cal.id, id);
      if (!row) return 0;
      await store.writeEvents([], [row.id]);
      return 1;
    });

  const write = (g: GraphEvent, e: CalendarEvent) =>
    host.write(async () => {
      if (!host.live()) return 0;
      const before = await store.eventByRemote(cal.id, e.remoteId!);
      // unchanged since it was written (its changeKey is the same): nothing to write
      if (before && e.etag !== null && before.etag === e.etag) return 0;
      const stored = await store.eventsByUid(cal.id, e.uid);
      const input = inputOf(e, g, cal, stored, host);
      if (!input || instantOf(input.start) === null) return 0;
      // the same Graph event stored under another key before (never expected with immutable ids): that row goes
      const dropped = before && !stored.some((s) => s.id === before.id) ? [before.id] : [];
      if (e.recurrenceId) await writeSeries(host.store, null, [input], stored, host.now(), dropped);
      else await writeSeries(host.store, input, [], stored.filter((s) => s.recurrenceId === ""), host.now(), dropped);
      return 1 + dropped.length;
    });

  const apply = async (items: readonly GraphEvent[]) => {
    // a page may name an event twice: the later entry is the event as it is now
    const last = new Map<string, GraphEvent>();
    for (const g of items) if (typeof g.id === "string" && g.id) { last.delete(g.id); last.set(g.id, g); }
    for (const [id, g] of last) {
      if (!host.live()) return;
      if (g["@removed"] !== undefined) {
        seen.delete(id);
        changed += await drop(id);
        continue;
      }
      const e = eventFromGraph(g, { calendarId: String(cal.id) });
      if (!e) {
        // changed into one Terno can't hold: what's stored of it is no longer what Graph has
        if (!full) changed += await drop(id);
        continue;
      }
      seen.add(id);
      changed += await write(g, e);
      await host.yieldTurn();
    }
  };

  for (;;) {
    if (pages >= EVENT_PAGES_MAX || !host.live()) {
      // where it got to, for the next pass
      if (link && host.live()) resumesOf(host.store).set(cal.id, { anchor, link, full, seen });
      return { changed, full, more: true };
    }
    let page: GraphPage<GraphEvent>;
    try {
      page = o.isDefault ? await api.delta({ ...(link ? { link } : { window }), signal: o.signal }) : await api.view(cal.remoteId, { ...(link ? { link } : { window }), signal: o.signal });
    } catch (error) {
      // the delta link spent: the window whole again, once
      // (a carried read's link spent too: its window whole again)
      if (error instanceof GraphCalendarError && error.failure === "gone" && pages === 0 && !restarted && ((o.isDefault && !full) || resume)) {
        restarted = true;
        link = null;
        full = true;
        seen = new Set();
        continue;
      }
      throw error;
    }
    pages++;
    await apply(page.items);
    if (page.next) {
      link = page.next;
      continue;
    }
    deltaLink = page.delta;
    break;
  }
  if (!host.live()) return { changed, full, more: true };
  // read whole: what Graph no longer has in the window goes (a row Terno made that Graph hasn't had yet has no Graph id, and stays)
  const swept = seen;
  changed += await host.write(async () => {
    let gone: number[] = [];
    if (full) {
      gone = (await store.eventKeys(cal.id)).filter((k) => k.remoteId !== null && !swept.has(k.remoteId)).map((k) => k.id);
      if (gone.length) await store.writeEvents([], gone);
    }
    const fresh = await store.calendar(cal.id);
    const next: GraphSyncState = o.isDefault ? { anchor, deltaLink } : { anchor, readAt: host.now() };
    if (fresh) await store.updateCalendar(cal.id, { sync: { ...fresh.sync, ...next }, now: host.now() });
    return gone.length;
  });
  return { changed, full, more: false };
}

/** Outlook's calendars for the sync coordinator (remote.ts): the list, then each shown calendar's events. */
export function graphAdapter(fetch: typeof globalThis.fetch, root?: string): RemoteAdapter {
  return {
    provider: "outlook",
    accountKind: "outlook",
    // Microsoft's refresh names its scopes: once the calendar is granted, every refresh asks for it beside mail's
    refreshScopes: MICROSOFT_CALENDAR_SCOPES,
    async sync(host, accountId, tokens, signal) {
      const account = await host.store.accounts.get(accountId);
      if (!account) return { changed: false, more: false };
      const api = graphCalendarApi({ fetch, tokens, root, now: () => host.now() });
      let changed = await syncGraphCalendars(host, accountId, account.email, api, signal);
      let more = false;
      const shown = (await host.store.calendar.calendars()).filter((c) => c.source === "graph" && c.accountId === accountId && c.visible);
      for (const cal of shown) {
        if (!host.live()) break;
        try {
          const r = await syncGraphEvents(host, cal, api, { isDefault: cal.primary, signal });
          changed ||= r.changed > 0;
          more ||= r.more;
        } catch (error) {
          // a calendar shared with the user that they may no longer read: the others go on (the list itself read, so the
          // permission is there; a calendar refused for all would have refused the list first)
          if (!cal.primary && error instanceof GraphCalendarError && error.failure === "refused") continue;
          throw error;
        }
      }
      return { changed, more };
    },
    failure(error) {
      if (!(error instanceof GraphCalendarError)) return { kind: "other" };
      switch (error.failure) {
      case "refused": return { kind: "refused" };
      case "auth": return { kind: "auth" };
      case "quota": return { kind: "quota", retryAfterMs: error.retryAfterMs };
      default: return { kind: "other" };
      }
    },
  };
}
