// Plan 475 stage 2: a Google account's calendars mirrored into the store, read only. The calendar list is read whole
// (new calendars added, renamed ones followed, removed ones dropped with their events); each shown calendar's events are
// read the way Google's sync guide says (https://developers.google.com/workspace/calendar/api/guides/sync): everything
// once (series as their masters, with their changed and cancelled occurrences), then only what changed since, by the
// sync token the last page gave. A 410 spends the token: everything is read again, and what Google no longer has goes.
// Google is the truth for its events: what it says is written over the mirror. Nothing here writes to Google.

import { PROVIDER_ORDER } from "./order";
import { emailLeads } from "./event-options";
import { eventFromGoogle, calendarFromGoogle, selfAnswer, type GoogleCalendarEntry, type GoogleEvent } from "@terno/calendar/google";
import type { CalendarEvent } from "@terno/calendar/model";
import type { CalendarRecord, EventInput, EventRecord, MailStore } from "@terno/store";
import { GoogleCalendarError, googleCalendarApi, type GoogleCalendarApi } from "./google-api";
import type { RemoteAdapter } from "./remote";
import { answerOnGoogle, pushGoogle } from "./google-push";
import { commitChunk, seriesSaves, writeSeries, type ChunkOp } from "./family";
import { markUnreadable } from "./mirror";
import { importInput } from "./transfer";
import { instantOf } from "./times";

export interface GoogleSyncHost {
  readonly store: MailStore;
  now(): number;
  uuid(): string;
  yieldTurn(): Promise<void>;
  /** false once Calendar went off or the backend stopped: nothing more is written */
  live(): boolean;
  /**
   * Runs a read-then-write of the store in turn with the calendar's own changes (CalendarService's chain), so a family
   * Google rewrites is never extended or edited halfway. Network reads never run inside it.
   */
  write<T>(fn: () => Promise<T>): Promise<T>;
  /**
   * Whether a change made here to these rows (or a delete of this provider event) still waits to be sent (outbox.ts):
   * the read leaves them as they are, and keeps its place so it reads that change again once they're sent.
   */
  held?(rows: readonly Pick<EventRecord, "id">[], calendarId: number, remoteId: string | null): Promise<boolean>;
  /** Removes calendars gone at the provider, changes made here that hadn't reached it kept (service.ts `dropMirrors`); inside `write` */
  dropMirrors?(going: readonly CalendarRecord[], accountId: number): Promise<number>;
  /**
   * A change the provider can no longer take (its event deleted or shared there since, its calendar gone) kept as an event
   * of a Terno calendar, never lost: these rows, a series with its occurrences or one occurrence alone; inside `write`
   */
  keepAside?(rows: readonly EventRecord[], accountId: number): Promise<void>;
}

/** Calendar list pages read at most (250 each): far beyond anyone's list, and never a loop. */
const LIST_PAGES_MAX = 20;
/** Event pages read per calendar per sync (2,500 each); a calendar bigger than that goes on at the next sync. */
const EVENT_PAGES_MAX = 40;
/** Events/families batched into one `host.write` + `store.writeEvents` transaction (plan 556). */
const CHUNK_ITEMS = 40;
/** Generated instances at which a chunk flushes early so RRULE expansion stays within the slicer budget (plan 556). */
const CHUNK_INSTANCES = 500;
/** RRULE expansions per chunk: caps sparse rules that spend full step budgets while emitting few instances (plan 556). */
const CHUNK_RRULES = 3;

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
  const entries: GoogleCalendarEntry[] = [];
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
  return host.write(() => applyList(host, accountId, entries, whole));
}

async function applyList(host: GoogleSyncHost, accountId: number, entries: readonly GoogleCalendarEntry[], whole: boolean): Promise<boolean> {
  if (!host.live()) return false;
  const store = host.store.calendar;
  const mine = (await store.calendars()).filter((c) => c.source === "google" && c.accountId === accountId);
  const byRemote = new Map(mine.map((c) => [c.remoteId, c]));
  const now = host.now();
  const listed = new Set<string>();
  let changed = false;
  for (const [i, entry] of entries.entries()) {
    const c = calendarFromGoogle(entry, { accountId, position: PROVIDER_ORDER + i });
    if (!c || !c.remoteId || listed.has(c.remoteId)) continue;
    listed.add(c.remoteId);
    const canShare = c.access === "owner";
    const was = byRemote.get(c.remoteId);
    if (!was) {
      const made = await store.createCalendar({ syncId: host.uuid(), accountId, source: "google", remoteId: c.remoteId, name: c.name, zone: c.zone, access: c.access === "unknown" ? "reader" : c.access, primary: c.primary, visible: c.visible, position: c.position, now });
      await store.updateCalendar(made.id, { sync: { defaultReminders: c.defaultReminders, canShare }, now });
      changed = true;
      continue;
    }
    const access = c.access === "unknown" ? was.access : c.access;
    const sync = { ...was.sync, canShare, defaultReminders: c.defaultReminders };
    if ((was.sync.canShare === true) !== canShare || was.name !== c.name || was.zone !== c.zone || was.access !== access || JSON.stringify(was.sync.defaultReminders ?? []) !== JSON.stringify(c.defaultReminders)) {
      await store.updateCalendar(was.id, { name: c.name, zone: c.zone, ...(access !== "unknown" && { access }), sync, now });
      changed = true;
    }
  }
  if (whole) {
    const gone = mine.filter((c) => c.remoteId && !listed.has(c.remoteId));
    if (gone.length) {
      if (host.dropMirrors) await host.dropMirrors(gone, accountId);
      else for (const c of gone) await store.removeCalendar(c.id);
      changed = true;
    }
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
      ...(g.organizer?.self && !g.attendeesOmitted && { selfOrganizer: true }),
      ...(e.attendees.length && { attendees: e.attendees.map((a) => ({ email: a.email, name: a.name, answer: a.answer, role: a.role })) }),
      ...(Object.keys(e.extra).length && { google: e.extra }),
      // the reminders as read: an edit that leaves them alone leaves Google's own as they are (google-push.ts)
      googleAlerts: input.detail?.alerts ?? [],
      emailAlerts: emailLeads(e),
      googleEmailAlerts: emailLeads(e),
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
  /** a family left as it is (a change of its own waits to be sent): the token isn't moved past what it skipped */
  let skipped = false;
  const held = async (rows: readonly Pick<EventRecord, "id">[], remoteId: string | null) => {
    if (!(await host.held?.(rows, cal.id, remoteId))) return false;
    skipped = true;
    return true;
  };
  /** changed occurrences whose series isn't here yet (pages come in no documented order), by the series' Google id */
  const waiting = new Map<string, GoogleEvent[]>();

  type PageWork =
    | { kind: "delete"; id: string }
    | { kind: "master"; g: GoogleEvent; own: GoogleEvent[] }
    | { kind: "exceptions"; masterId: string; own: GoogleEvent[] };

  const apply = async (items: readonly GoogleEvent[]) => {
    const masters = items.filter((g) => !g.recurringEventId);
    const exceptions = new Map<string, GoogleEvent[]>();
    for (const g of items) if (g.recurringEventId) exceptions.set(g.recurringEventId, [...(exceptions.get(g.recurringEventId) ?? []), g]);
    const work: PageWork[] = [];
    for (const g of masters) {
      if (typeof g.id !== "string" || !g.id) continue;
      const own = [...(waiting.get(g.id) ?? []), ...(exceptions.get(g.id) ?? [])];
      waiting.delete(g.id);
      exceptions.delete(g.id);
      if (g.status === "cancelled") {
        // a deletion: only its id is sure to be there
        work.push({ kind: "delete", id: g.id });
        continue;
      }
      work.push({ kind: "master", g, own });
    }
    // occurrences of a series already here (an incremental sync), or kept until theirs comes
    for (const [masterId, own] of exceptions) work.push({ kind: "exceptions", masterId, own });

    // Plan 556: chunk writes so each page commits a handful of transactions instead of one per event. Conversions run
    // lazily per chunk, RRULE expansions and instance counts are bounded for the slicer, and any same-UID or
    // same-remoteId collision breaks the chunk early so reads never see stale pre-commit rows and deletes/saves for the
    // same family never share one writeEvents call (which deletes before saving).
    let idx = 0;
    while (idx < work.length) {
      if (!host.live()) return;
      const wrote = await host.write(async () => {
        if (!host.live()) return 0;
        const ops: ChunkOp[] = [];
        const touchedUids = new Set<string>();
        const touchedRemotes = new Set<string>();
        const defer: [string, GoogleEvent[]][] = [];
        let itemsInChunk = 0;
        let instancesInChunk = 0;
        let rrulesInChunk = 0;
        let chunkChanged = 0;

        while (idx < work.length && itemsInChunk < CHUNK_ITEMS && instancesInChunk < CHUNK_INSTANCES) {
          if (!host.live()) return 0;
          const item = work[idx]!;
          if (item.kind === "delete") {
            if (touchedRemotes.has(item.id)) break;
            const row = await store.eventByRemote(cal.id, item.id);
            if (!row) { idx++; itemsInChunk++; continue; }
            if (touchedUids.has(row.uid)) break;
            const family = await store.eventsByUid(cal.id, row.uid);
            if (family.some((f) => f.remoteId !== null && touchedRemotes.has(f.remoteId))) break;
            const hasRrule = family.some((f) => f.rrule !== null);
            if (ops.length > 0 && (family.length >= CHUNK_ITEMS || (hasRrule && rrulesInChunk >= CHUNK_RRULES))) break;
            if (await held(family, item.id)) { idx++; itemsInChunk++; continue; }
            if (!host.live()) return 0;
            touchedUids.add(row.uid);
            touchedRemotes.add(item.id);
            const removeIds: number[] = [];
            for (const f of family) {
              removeIds.push(f.id);
              if (f.remoteId) touchedRemotes.add(f.remoteId);
            }
            ops.push({ saves: [], removes: removeIds });
            if (hasRrule) rrulesInChunk++;
            chunkChanged += family.length;
            idx++;
            itemsInChunk += Math.max(1, family.length);
            continue;
          }
          if (item.kind === "master") {
            const { g, own } = item;
            const e = eventFromGoogle(g, { calendarId: String(cal.id), calendarZone: zone, defaultReminders: defaults });
            if (!e) { idx++; itemsInChunk++; continue; }
            if (touchedUids.has(e.uid) || touchedRemotes.has(g.id!) || own.some((o) => typeof o.id === "string" && touchedRemotes.has(o.id))) break;
            const expandsRrule = e.recurrence !== null;
            if (ops.length > 0 && ((expandsRrule && (instancesInChunk >= CHUNK_INSTANCES / 2 || rrulesInChunk >= CHUNK_RRULES)) || own.length >= CHUNK_ITEMS)) break;
            const stored = await store.eventsByUid(cal.id, e.uid);
            if (stored.some((s) => s.remoteId !== null && touchedRemotes.has(s.remoteId))) break;
            // a series that stopped repeating also drops its stored overrides and replaces its stored instances
            const dropped = stored.filter((s) => s.recurrenceId !== "" && !e.recurrence).map((s) => s.id);
            const touchesRrule = expandsRrule || stored.some((s) => s.recurrenceId === "" && s.rrule !== null);
            if (ops.length > 0 && ((touchesRrule && (instancesInChunk >= CHUNK_INSTANCES / 2 || rrulesInChunk >= CHUNK_RRULES)) || dropped.length >= CHUNK_ITEMS)) break;
            if (await held(stored, g.id ?? null)) {
              seen?.add(g.id!);
              for (const o of own) seen?.add(o.id!);
              idx++;
              itemsInChunk++;
              continue;
            }
            if (!host.live()) return 0;
            const master = inputOf(e, g, cal, zone, stored, host);
            if (!master || instantOf(master.start) === null) { idx++; itemsInChunk++; continue; }
            seen?.add(g.id!);
            const overrides = occurrenceInputs(e.uid, own, stored);
            const itemSaves = seriesSaves(master, e.recurrence ? overrides : [], stored.filter((s) => !dropped.includes(s.id)), host.now());
            touchedUids.add(e.uid);
            touchedRemotes.add(g.id!);
            for (const o of own) if (typeof o.id === "string") touchedRemotes.add(o.id);
            for (const s of stored) if (s.remoteId) touchedRemotes.add(s.remoteId);
            ops.push({ saves: itemSaves, removes: dropped });
            for (const s of itemSaves) instancesInChunk += s.instances.length;
            if (touchesRrule) rrulesInChunk++;
            chunkChanged += 1 + (e.recurrence ? overrides.length : 0) + dropped.length;
            idx++;
            itemsInChunk += Math.max(1, itemSaves.length) + dropped.length;
            continue;
          }
          const { masterId, own } = item;
          if (touchedRemotes.has(masterId) || own.some((o) => typeof o.id === "string" && touchedRemotes.has(o.id))) break;
          const master = await store.eventByRemote(cal.id, masterId);
          if (!master || master.recurrenceId !== "") {
            defer.push([masterId, own]);
            idx++;
            itemsInChunk++;
            continue;
          }
          if (touchedUids.has(master.uid)) break;
          const stored = await store.eventsByUid(cal.id, master.uid);
          if (stored.some((s) => s.remoteId !== null && touchedRemotes.has(s.remoteId))) break;
          const expandsRrule = stored.some((s) => s.recurrenceId === "" && s.rrule !== null);
          if (ops.length > 0 && ((expandsRrule && (instancesInChunk >= CHUNK_INSTANCES / 2 || rrulesInChunk >= CHUNK_RRULES)) || own.length >= CHUNK_ITEMS)) break;
          if (await held(stored, null)) { idx++; itemsInChunk++; continue; }
          if (!host.live()) return 0;
          const overrides = occurrenceInputs(master.uid, own, stored);
          if (!overrides.length) { idx++; itemsInChunk++; continue; }
          const itemSaves = seriesSaves(null, overrides, stored, host.now());
          touchedUids.add(master.uid);
          touchedRemotes.add(masterId);
          for (const o of own) if (typeof o.id === "string") touchedRemotes.add(o.id);
          for (const s of stored) if (s.remoteId) touchedRemotes.add(s.remoteId);
          ops.push({ saves: itemSaves, removes: [] });
          for (const s of itemSaves) instancesInChunk += s.instances.length;
          if (expandsRrule) rrulesInChunk++;
          chunkChanged += overrides.length;
          idx++;
          itemsInChunk += Math.max(1, itemSaves.length);
        }

        if (!host.live()) return 0;
        for (const [masterId, own] of defer) waiting.set(masterId, [...(waiting.get(masterId) ?? []), ...own]);
        await commitChunk(store, ops, () => host.live());
        return host.live() ? chunkChanged : 0;
      });
      changed += wrote;
      if (!host.live()) return;
      await host.yieldTurn();
    }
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
  const orphans: GoogleEvent[] = [];
  for (const own of waiting.values()) for (const o of own) if (o.status !== "cancelled") orphans.push(o);
  let orphanIdx = 0;
  while (orphanIdx < orphans.length) {
    if (!host.live()) return { changed, full, more: true };
    const wrote = await host.write(async () => {
      if (!host.live()) return 0;
      const ops: ChunkOp[] = [];
      const touchedUids = new Set<string>();
      const touchedRemotes = new Set<string>();
      let itemsInChunk = 0;
      let instancesInChunk = 0;
      let rrulesInChunk = 0;
      let chunkChanged = 0;
      while (orphanIdx < orphans.length && itemsInChunk < CHUNK_ITEMS && instancesInChunk < CHUNK_INSTANCES) {
        if (!host.live()) return 0;
        const o = orphans[orphanIdx]!;
        const e = eventFromGoogle(o, { calendarId: String(cal.id), calendarZone: zone, defaultReminders: defaults });
        if (!e) { orphanIdx++; itemsInChunk++; continue; }
        if (touchedUids.has(e.uid) || (typeof o.id === "string" && touchedRemotes.has(o.id))) break;
        const stored = await store.eventsByUid(cal.id, e.uid);
        if (stored.some((s) => s.remoteId !== null && touchedRemotes.has(s.remoteId))) break;
        const expandsRrule = stored.some((s) => s.recurrenceId === "" && s.rrule !== null);
        if (ops.length > 0 && expandsRrule && (instancesInChunk >= CHUNK_INSTANCES / 2 || rrulesInChunk >= CHUNK_RRULES)) break;
        if (await held(stored, o.id ?? null)) { orphanIdx++; itemsInChunk++; continue; }
        if (!host.live()) return 0;
        const input = inputOf(e, o, cal, zone, stored, host);
        if (!input) { orphanIdx++; itemsInChunk++; continue; }
        seen?.add(o.id!);
        const itemSaves = seriesSaves(null, [input], stored, host.now());
        touchedUids.add(e.uid);
        if (typeof o.id === "string") touchedRemotes.add(o.id);
        for (const s of stored) if (s.remoteId) touchedRemotes.add(s.remoteId);
        ops.push({ saves: itemSaves, removes: [] });
        for (const s of itemSaves) instancesInChunk += s.instances.length;
        if (expandsRrule) rrulesInChunk++;
        chunkChanged += 1;
        orphanIdx++;
        itemsInChunk += Math.max(1, itemSaves.length);
      }
      if (!host.live()) return 0;
      await commitChunk(store, ops, () => host.live());
      return host.live() ? chunkChanged : 0;
    });
    changed += wrote;
    if (!host.live()) return { changed, full, more: true };
    await host.yieldTurn();
  }
  if (!host.live()) return { changed, full, more: true };
  // read whole: what Google no longer has goes (a row Terno made that Google hasn't had yet has no Google id, and stays)
  const swept = seen;
  changed += await host.write(async () => {
    if (!host.live()) return 0;
    let gone: number[] = [];
    if (full && swept) {
      for (const k of await store.eventKeys(cal.id)) if (k.remoteId !== null && !swept.has(k.remoteId) && !(await held([k], null))) gone.push(k.id);
      if (!host.live()) return 0;
      if (gone.length) await store.writeEvents([], gone);
    }
    if (!host.live()) return 0;
    const fresh = await store.calendar(cal.id);
    // a family skipped keeps the token where it was: what it skipped is read again next time
    const syncToken = skipped ? (state.syncToken ?? null) : nextSyncToken;
    if (fresh && host.live()) await store.updateCalendar(cal.id, { sync: { ...fresh.sync, syncToken, defaultReminders: defaults, mirrorReady: fresh.visible && !skipped }, ...(zone !== cal.zone && { zone }), now: host.now() });
    return gone.length;
  });
  if (!host.live()) return { changed, full, more: true };
  return { changed, full, more: false };
}

/** Google's calendars for the sync coordinator (remote.ts): the list, then each shown calendar's events. */
import { googleBlock, googleChanges, googleSchedules } from "./provider-actions";
export function googleAdapter(request: typeof fetch, root?: string): RemoteAdapter {
  return {
    provider: "google",
    accountKind: "gmail",
    // Google's refresh grants every scope the account consented to: nothing to name
    refreshScopes: [],
    async schedule(tokens, c, signal, beforeWrite) {
      const api = googleCalendarApi({ fetch: request, tokens, root, beforeWrite: c.kind === "check" ? undefined : beforeWrite });
      if (c.kind === "check") {
        const response = await api.schedules({ timeMin: new Date(c.startMs).toISOString(), timeMax: new Date(c.endMs).toISOString(), items: c.addresses.map((id) => ({ id })) }, signal);
        return googleSchedules(c, response);
      }
      if (c.kind === "protect") {
        const block = googleBlock(c);
        await api.insert(c.calendar, block, "none", signal);
        return [];
      }
      const original = await api.event(c.calendar, c.remoteId, signal);
      const changes = googleChanges(c, original);
      await api.patch(c.calendar, c.remoteId, changes, c.revision, "all", signal);
      return [];
    },
    async sync(host, accountId, tokens, signal) {
      const api = googleCalendarApi({ fetch: request, tokens, root, now: () => host.now() });
      let changed = await syncCalendarList(host, accountId, api, signal);
      let more = false;
      const shown = (await host.store.calendar.calendars()).filter((c) => c.source === "google" && c.accountId === accountId && c.visible);
      for (const cal of shown) {
        if (!host.live()) break;
        try {
          const r = await syncEvents(host, cal, api, signal);
          changed ||= r.changed > 0;
          more ||= r.more;
        } catch (error) {
          // a missing permission or a limit is the account's own; one shared calendar no longer readable isn't
          if (cal.primary || !(error instanceof GoogleCalendarError) || (error.failure !== "forbidden" && error.failure !== "notFound")) throw error;
          if (await markUnreadable(host, cal)) changed = true;
        }
      }
      return { changed, more };
    },
    push(host, accountId, tokens, outbox, signal) {
      return pushGoogle(host, accountId, googleCalendarApi({ fetch: request, tokens, root, now: () => host.now() }), outbox, signal);
    },
    async answer(host, accountId, tokens, a, signal) {
      // Google keeps an invitation in the account's primary calendar
      const cal = (await host.store.calendar.calendars()).find((c) => c.source === "google" && c.accountId === accountId && c.primary);
      if (!cal?.remoteId) throw new GoogleCalendarError("notFound", 404, "calendar");
      const g = await answerOnGoogle(host, cal, googleCalendarApi({ fetch: request, tokens, root, now: () => host.now() }), a, signal);
      // its copy here takes the answer at once (a hidden calendar's events aren't kept: nothing to write)
      if (cal.visible) await host.write(async () => { if (host.live()) await adoptGoogleEvent(host, cal, g, a.uid); });
    },
    failure(error) {
      if (!(error instanceof GoogleCalendarError)) return { kind: "other" };
      switch (error.failure) {
      case "notFound": case "gone": return { kind: "missing" };
      case "refused": return { kind: "refused" };
      case "auth": return { kind: "auth" };
      case "quota": return { kind: "quota", retryAfterMs: error.retryAfterMs };
      default: return { kind: "other" };
      }
    },
  };
}

/** The reminders of Google's copy as a row keeps them (`googleAlerts`), the baseline a later change is compared with. */
export function googleAlertsOf(cal: CalendarRecord, g: GoogleEvent) {
  const e = eventFromGoogle(g, { calendarId: String(cal.id), calendarZone: cal.zone ?? "UTC", defaultReminders: syncOf(cal).defaultReminders ?? [] });
  const input = e ? importInput(e, cal.id, cal.zone ?? "UTC", "", 0) : null;
  return { googleAlerts: input?.detail?.alerts ?? [], googleEmailAlerts: e ? emailLeads(e) : [] };
}

/**
 * One of Google's events as Google answered a write (remote.ts's push): written over what's stored of it, as a sync
 * would write it, a series' changed occurrences kept. `uid`: the family it belongs to here (an occurrence's series, or
 * an event made here whose UID Google renamed). The caller runs it inside `host.write`.
 */
export async function adoptGoogleEvent(host: GoogleSyncHost, cal: CalendarRecord, g: GoogleEvent, uid?: string): Promise<void> {
  const zone = cal.zone ?? "UTC";
  const e = eventFromGoogle(uid ? { ...g, iCalUID: uid } : g, { calendarId: String(cal.id), calendarZone: zone, defaultReminders: syncOf(cal).defaultReminders ?? [] });
  if (!e) return;
  const stored = await host.store.calendar.eventsByUid(cal.id, e.uid);
  const input = g.status === "cancelled" && e.recurrenceId ? cancelledInput(e, e.uid, cal, zone, stored, host) : inputOf(e, g, cal, zone, stored, host);
  if (!input) return;
  if (e.recurrenceId) await writeSeries(host.store.calendar, null, [input], stored, host.now());
  else await writeSeries(host.store.calendar, input, [], stored, host.now());
}
