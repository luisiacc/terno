// Plan 475 stage 2: a Google account's calendars mirrored into the store, read only. The calendar list is read whole
// (new calendars added, renamed ones followed, removed ones dropped with their events); each shown calendar's events are
// read the way Google's sync guide says (https://developers.google.com/workspace/calendar/api/guides/sync): everything
// once (series as their masters, with their changed and cancelled occurrences), then only what changed since, by the
// sync token the last page gave. A 410 spends the token: everything is read again, and what Google no longer has goes.
// Google is the truth for its events: what it says is written over the mirror. Nothing here writes to Google.

import { eventFromGoogle, calendarFromGoogle, selfAnswer, type GoogleEvent } from "@terno/calendar/google";
import type { CalendarEvent } from "@terno/calendar/model";
import type { CalendarRecord, EventInput, EventRecord, MailStore } from "@terno/store";
import { GoogleCalendarError, type GoogleCalendarApi } from "./google-api";
import { writeSeries } from "./family";
import { importInput } from "./transfer";
import { instantOf } from "./times";

export interface GoogleSyncHost {
  readonly store: MailStore;
  now(): number;
  uuid(): string;
  yieldTurn(): Promise<void>;
  /** false once Calendar went off or the backend stopped: nothing more is written */
  live(): boolean;
}

/** Calendar list pages read at most (250 each): far beyond anyone's list, and never a loop. */
const LIST_PAGES_MAX = 20;
/** Event pages read per calendar per sync (2,500 each); a calendar bigger than that goes on at the next sync. */
const EVENT_PAGES_MAX = 40;

/** What a calendar keeps of its sync in `sync_json`. */
interface GoogleSyncState {
  syncToken?: string | null;
  /** the reminders events with `useDefault` get (the calendar list's, or an events page's) */
  defaultReminders?: { method?: string; minutes?: number }[];
}

const syncOf = (c: CalendarRecord): GoogleSyncState => c.sync as GoogleSyncState;

const ANSWER: Readonly<Record<string, EventInput["myAnswer"]>> = { accepted: "accepted", tentative: "tentative", declined: "declined", "needs-action": "needsAction" };

/**
 * The account's calendar list as Google has it now: one added there is added here (shown as Google shows it), one renamed
 * or whose zone or access changed follows, one gone is dropped with its events. Whether it's shown is the user's in Terno
 * once it's here. True when anything changed.
 */
export async function syncCalendarList(host: GoogleSyncHost, accountId: number, api: GoogleCalendarApi, signal?: AbortSignal): Promise<boolean> {
  const entries = [];
  let pageToken: string | null = null;
  for (let page = 0; page < LIST_PAGES_MAX; page++) {
    const r = await api.calendarList(pageToken, signal);
    entries.push(...r.items);
    pageToken = r.nextPageToken;
    if (!pageToken) break;
  }
  // a list cut short (more pages than read) never drops a calendar it didn't reach
  const whole = pageToken === null;
  if (!host.live()) return false;
  const store = host.store.calendar;
  const mine = (await store.calendars()).filter((c) => c.source === "google" && c.accountId === accountId);
  const byRemote = new Map(mine.map((c) => [c.remoteId, c]));
  const now = host.now();
  const listed = new Set<string>();
  let changed = false;
  for (const [i, entry] of entries.entries()) {
    const c = calendarFromGoogle(entry, { accountId, position: 1000 + i });
    if (!c || !c.remoteId || listed.has(c.remoteId)) continue;
    listed.add(c.remoteId);
    const was = byRemote.get(c.remoteId);
    if (!was) {
      const made = await store.createCalendar({ syncId: host.uuid(), accountId, source: "google", remoteId: c.remoteId, name: c.name, zone: c.zone, access: c.access === "unknown" ? "reader" : c.access, primary: c.primary, visible: c.visible, position: c.position, now });
      await store.updateCalendar(made.id, { sync: { defaultReminders: c.defaultReminders }, now });
      changed = true;
      continue;
    }
    const access = c.access === "unknown" ? was.access : c.access;
    const sync = { ...was.sync, defaultReminders: c.defaultReminders };
    if (was.name !== c.name || was.zone !== c.zone || was.access !== access || JSON.stringify(was.sync.defaultReminders ?? []) !== JSON.stringify(c.defaultReminders)) {
      await store.updateCalendar(was.id, { name: c.name, zone: c.zone, ...(access !== "unknown" && { access }), sync, now });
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
}

/** One of Google's events as a save's input for this calendar (Google's id, etag, the user's answer and its own fields kept). */
function inputOf(e: CalendarEvent, g: GoogleEvent, cal: CalendarRecord, zone: string, stored: readonly EventRecord[], host: GoogleSyncHost): EventInput | null {
  const input = importInput(e, cal.id, zone, host.uuid(), host.now());
  if (!input) return null;
  const was = stored.find((s) => s.recurrenceId === (input.recurrenceId ?? ""));
  const answer = selfAnswer(g);
  return {
    ...input,
    // the row's own sync id stays (a mirror's rows never sync between devices, but they're the same rows)
    ...(was && { id: was.id, syncId: was.syncId }),
    remoteId: e.remoteId,
    etag: e.etag,
    myAnswer: answer ? (ANSWER[answer] ?? null) : null,
    detail: {
      ...input.detail,
      ...(e.attendees.length && { attendees: e.attendees.map((a) => ({ email: a.email, name: a.name, answer: a.answer, role: a.role })) }),
      ...(Object.keys(e.extra).length && { google: e.extra }),
    },
  };
}

/** A cancelled occurrence: its slot left out of the series, kept as a row so the master's expansion skips it. */
function cancelledInput(e: CalendarEvent, uid: string, cal: CalendarRecord, zone: string, stored: readonly EventRecord[], host: GoogleSyncHost): EventInput | null {
  const at = e.recurrenceId;
  if (!at) return null;
  return inputOf({ ...e, uid, start: at, end: at, status: "cancelled", title: "", location: null, description: null, attendees: [], alerts: [] }, {}, cal, zone, stored, host);
}

export interface EventsSync {
  /** rows written or removed */
  changed: number;
  /** the whole calendar was read (first time, or after a 410) */
  full: boolean;
  /** more pages are left for the next sync (a calendar past what one sync reads) */
  more: boolean;
}

/**
 * One calendar's events brought up to date. Its sync token is kept only once its last page is written, so a sync cut off
 * reads those pages again next time (writing them again changes nothing). A 410 reads everything again.
 */
export async function syncEvents(host: GoogleSyncHost, cal: CalendarRecord, api: GoogleCalendarApi, signal?: AbortSignal): Promise<EventsSync> {
  if (cal.source !== "google" || !cal.remoteId) return { changed: 0, full: false, more: false };
  const store = host.store.calendar;
  const state = syncOf(cal);
  let token = state.syncToken ?? null;
  let full = token === null;
  let seen = full ? new Set<string>() : null;
  let pageToken: string | null = null;
  let nextSyncToken: string | null = null;
  let zone = cal.zone ?? "UTC";
  let defaults = state.defaultReminders ?? [];
  let changed = 0;
  let pages = 0;
  /** changed occurrences whose series isn't here yet (pages come in no documented order), by the series' Google id */
  const waiting = new Map<string, GoogleEvent[]>();

  const apply = async (items: readonly GoogleEvent[]) => {
    const masters = items.filter((g) => !g.recurringEventId);
    const exceptions = new Map<string, GoogleEvent[]>();
    for (const g of items) if (g.recurringEventId) exceptions.set(g.recurringEventId, [...(exceptions.get(g.recurringEventId) ?? []), g]);
    for (const g of masters) {
      if (!host.live()) return;
      if (typeof g.id !== "string" || !g.id) continue;
      const own = [...(waiting.get(g.id) ?? []), ...(exceptions.get(g.id) ?? [])];
      waiting.delete(g.id);
      exceptions.delete(g.id);
      if (g.status === "cancelled") {
        // a deletion: only its id is sure to be there
        const row = await store.eventByRemote(cal.id, g.id);
        if (row) {
          const family = await store.eventsByUid(cal.id, row.uid);
          await store.writeEvents([], family.map((e) => e.id));
          changed += family.length;
        }
        continue;
      }
      const e = eventFromGoogle(g, { calendarId: String(cal.id), calendarZone: zone, defaultReminders: defaults });
      if (!e) continue;
      changed += await writeFamily(e, g, own);
      await host.yieldTurn();
    }
    // occurrences of a series already here (an incremental sync), or kept until theirs comes
    for (const [masterId, own] of exceptions) {
      if (!host.live()) return;
      const master = await store.eventByRemote(cal.id, masterId);
      if (!master || master.recurrenceId !== "") waiting.set(masterId, [...(waiting.get(masterId) ?? []), ...own]);
      else changed += await writeOccurrences(master.uid, own);
      await host.yieldTurn();
    }
  };

  /** A series (or single event) and the changed occurrences read with it, written over what's stored of it. */
  const writeFamily = async (e: CalendarEvent, g: GoogleEvent, own: readonly GoogleEvent[]): Promise<number> => {
    const stored = await store.eventsByUid(cal.id, e.uid);
    const master = inputOf(e, g, cal, zone, stored, host);
    if (!master || instantOf(master.start) === null) return 0;
    seen?.add(g.id!);
    const overrides = occurrenceInputs(e.uid, own, stored);
    // a series that stopped repeating, or a single event that started to: what's stored of the old shape goes
    const dropped = stored.filter((s) => s.recurrenceId !== "" && !e.recurrence).map((s) => s.id);
    await writeSeries(host.store, master, e.recurrence ? overrides : [], stored.filter((s) => !dropped.includes(s.id)), host.now(), dropped);
    return 1 + (e.recurrence ? overrides.length : 0) + dropped.length;
  };

  const occurrenceInputs = (uid: string, own: readonly GoogleEvent[], stored: readonly EventRecord[]): EventInput[] =>
    own.flatMap((o) => {
      const e = eventFromGoogle({ ...o, iCalUID: uid }, { calendarId: String(cal.id), calendarZone: zone, defaultReminders: defaults });
      if (!e) return [];
      const input = o.status === "cancelled" ? cancelledInput(e, uid, cal, zone, stored, host) : inputOf(e, o, cal, zone, stored, host);
      if (!input) return [];
      seen?.add(o.id!);
      return [input];
    });

  const writeOccurrences = async (uid: string, own: readonly GoogleEvent[]): Promise<number> => {
    const stored = await store.eventsByUid(cal.id, uid);
    const overrides = occurrenceInputs(uid, own, stored);
    if (!overrides.length) return 0;
    await writeSeries(host.store, null, overrides, stored, host.now());
    return overrides.length;
  };

  for (;;) {
    if (pages >= EVENT_PAGES_MAX || !host.live()) return { changed, full, more: true };
    let page;
    try {
      page = await api.events(cal.remoteId, { syncToken: token, pageToken, signal });
    } catch (error) {
      // the token spent: everything again, once
      if (error instanceof GoogleCalendarError && error.failure === "gone" && token !== null) {
        token = null;
        full = true;
        seen = new Set();
        pageToken = null;
        continue;
      }
      throw error;
    }
    pages++;
    if (page.timeZone) zone = page.timeZone;
    if (page.defaultReminders.length) defaults = page.defaultReminders;
    await apply(page.items);
    if (page.nextPageToken) {
      pageToken = page.nextPageToken;
      continue;
    }
    nextSyncToken = page.nextSyncToken;
    break;
  }
  if (!host.live()) return { changed, full, more: true };
  // a changed occurrence whose series never came: one that names its own event stands alone, a cancelled one is nothing
  for (const own of waiting.values()) {
    for (const o of own) {
      if (o.status === "cancelled") continue;
      const e = eventFromGoogle(o, { calendarId: String(cal.id), calendarZone: zone, defaultReminders: defaults });
      if (!e) continue;
      const stored = await store.eventsByUid(cal.id, e.uid);
      const input = inputOf(e, o, cal, zone, stored, host);
      if (!input) continue;
      seen?.add(o.id!);
      await writeSeries(host.store, null, [input], stored, host.now());
      changed++;
    }
  }
  // read whole: what Google no longer has goes (a row Terno made that Google hasn't had yet has no Google id, and stays)
  if (full && seen) {
    const gone = (await store.eventKeys(cal.id)).filter((k) => k.remoteId !== null && !seen.has(k.remoteId)).map((k) => k.id);
    if (gone.length) {
      await store.writeEvents([], gone);
      changed += gone.length;
    }
  }
  const now = host.now();
  const fresh = await store.calendar(cal.id);
  if (fresh) await store.updateCalendar(cal.id, { sync: { ...fresh.sync, syncToken: nextSyncToken, defaultReminders: defaults }, ...(zone !== cal.zone && { zone }), now });
  return { changed, full, more: false };
}
