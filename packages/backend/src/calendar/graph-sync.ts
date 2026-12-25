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
// occurrence is a row of its own (an override of its series, keyed by the master's id and its original start), changed
// here one at a time (graph-push.ts sends them). A family with a change of its own waiting to be sent is left as it is
// (the delta link isn't moved past it), as Google's sync does.

import { calendarDescription } from "@terno/core";
import { calendarFromGraph, eventFromGraph, graphMyAnswer, type GraphCalendarEntry, type GraphEvent } from "@terno/calendar/graph";
import type { CalendarEvent } from "@terno/calendar/model";
import { occurrenceKey } from "@terno/calendar/recurrence";
import { MICROSOFT_CALENDAR_SCOPES } from "@terno/mail/portable";
import type { CalendarRecord, EventInput, EventRecord } from "@terno/store";
import { GraphCalendarError, graphCalendarApi, type GraphCalendarApi, type GraphPage, type GraphWindow } from "./graph-api";
import type { GoogleSyncHost as CalendarSyncHost } from "./google-sync";
import { PROVIDER_ORDER } from "./order";
import type { RemoteAdapter } from "./remote";
import { answerOnGraph, pushGraph } from "./graph-push";
import { commitChunk, seriesSaves, writeSeries, type ChunkOp } from "./family";
import { markUnreadable } from "./mirror";
import { importInput } from "./transfer";
import { instantOf } from "./times";

/** Calendar list pages read at most: far beyond anyone's list, and never a loop. */
const LIST_PAGES_MAX = 20;
/** Event pages read per calendar per sync (200 or 500 each); a window bigger than that is read on at the next pass. */
const EVENT_PAGES_MAX = 100;
/** Events/occurrences batched into one `host.write` + `store.writeEvents` transaction (plan 556). */
const CHUNK_ITEMS = 40;
/** Generated instances at which a chunk flushes early so RRULE expansion stays within the slicer budget (plan 556). */
const CHUNK_INSTANCES = 500;
/** RRULE expansions per chunk: caps sparse rules that spend full step budgets while emitting few instances (plan 556). */
const CHUNK_RRULES = 3;
/** Newly decoded family rows (`eventsByUid`) per chunk so updates across many distinct series still yield within budget (plan 556). */
const CHUNK_DECODED_ROWS = 1000;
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

export function graphMirrorEnd(anchor: unknown): number | undefined {
  if (typeof anchor !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(anchor)) return;
  return Date.parse(windowAt(Date.parse(anchor + "-01T00:00:00Z")).window.end);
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
      const c = calendarFromGraph(entry, { accountId, accountEmail, position: PROVIDER_ORDER + i });
      if (!c || !c.remoteId || listed.has(c.remoteId)) continue;
      listed.add(c.remoteId);
      const canShare = c.access === "owner" && entry.canShare === true;
      const canDelete = c.access === "owner" && entry.canEdit === true && entry.isDefaultCalendar === false;
      const was = byRemote.get(c.remoteId);
      if (!was) {
        const made = await store.createCalendar({ syncId: host.uuid(), accountId, source: "graph", remoteId: c.remoteId, name: c.name, access: c.access === "unknown" ? "reader" : c.access, primary: c.primary, visible: c.visible, position: c.position, now });
        if (canShare || canDelete) await store.updateCalendar(made.id, { sync: { canShare, canDelete }, now });
        changed = true;
        continue;
      }
      const access = c.access === "unknown" ? was.access : c.access;
      if (was.name !== c.name || was.access !== access || (was.sync.canShare === true) !== canShare || (was.sync.canDelete === true) !== canDelete) {
        await store.updateCalendar(was.id, { name: c.name, sync: { ...was.sync, canShare, canDelete }, ...(access !== "unknown" && { access }), now });
        changed = true;
      }
    }
    if (whole) {
      // gone there: removed here, a change that hadn't reached Outlook kept as a Terno event
      const gone = mine.filter((c) => c.remoteId && !listed.has(c.remoteId));
      if (gone.length) {
        if (host.dropMirrors) await host.dropMirrors(gone, accountId);
        else for (const c of gone) await store.removeCalendar(c.id);
        changed = true;
      }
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
      // what was read: an edit sends only what it changed, so Outlook's own (its notes' formatting, a reminder, oof or
      // tentative, a second place) stays as it is (graph-push.ts; Astra's Outlook review #8)
      ...graphReadOf(input),
    },
  };
}

/** The fields of a row Terno sends Outlook, as read from it (the baselines a later change is compared with). */
function graphReadOf(input: EventInput | null): Record<string, unknown> {
  return {
    graphNotes: calendarDescription(input?.detail ?? {}),
    graphAlerts: input?.detail?.alerts ?? [],
    graphRead: input ? { title: input.title ?? "", location: input.location ?? null, busy: input.busy !== false, allDay: input.allDay === true, start: input.start, end: input.end } : undefined,
  };
}

/** The notes and reminder of Graph's copy as a row keeps them, the baselines a later change is compared with. */
export function graphBaseline(cal: CalendarRecord, g: GraphEvent): Record<string, unknown> {
  const e = eventFromGraph(g, { calendarId: String(cal.id) });
  return graphReadOf(e ? importInput(e, cal.id, cal.zone ?? "UTC", "", 0) : null);
}

/**
 * Graph's copy of an event written over what's stored of it, as a read writes it (a write's answer, Use Outlook's). A
 * series' master (made here) is written as it is, and the calendar read whole next, so its occurrences, as Graph keeps
 * them, take its place.
 */
export async function adoptGraphEvent(host: CalendarSyncHost, cal: CalendarRecord, g: GraphEvent): Promise<void> {
  const e = eventFromGraph(g, { calendarId: String(cal.id) });
  if (!e) return;
  const store = host.store.calendar;
  const stored = await store.eventsByUid(cal.id, e.uid);
  const input = inputOf(e, g, cal, stored, host);
  if (!input || instantOf(input.start) === null) return;
  if (e.recurrenceId) await writeSeries(host.store.calendar, null, [input], stored, host.now());
  else await writeSeries(host.store.calendar, input, [], stored.filter((s) => s.recurrenceId === ""), host.now());
  if (g.type === "seriesMaster") await rereadGraph(host, cal);
}

/** The calendar read whole next time (its delta link and read time let go, a read cut off started again). */
export async function rereadGraph(host: CalendarSyncHost, cal: CalendarRecord): Promise<void> {
  const fresh = await host.store.calendar.calendar(cal.id);
  if (fresh) await host.store.calendar.updateCalendar(cal.id, { sync: { ...fresh.sync, deltaLink: null, readAt: null }, now: host.now() });
  resumesOf(host.store).delete(cal.id);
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
  if (!o.isDefault && (!cal.visible || cal.sync.mirrorReady !== false) && sameWindow && typeof state.readAt === "number" && host.now() - state.readAt < VIEW_EVERY_MS) return { changed: 0, full: false, more: false };
  const carried = resumesOf(host.store).get(cal.id);
  const resume = carried && carried.anchor === anchor ? carried : null;
  resumesOf(host.store).delete(cal.id);
  let link = resume ? resume.link : o.isDefault && sameWindow ? (state.deltaLink ?? null) : null;
  let full = resume ? resume.full : link === null;
  let seen = resume ? resume.seen : new Set<string>();
  let restarted = false;
  let changed = 0;
  /** a family left as it is (a change of its own waits to be sent): the delta link isn't moved past what it skipped */
  let skipped = false;
  const held = async (rows: readonly Pick<EventRecord, "id">[], remoteId: string | null) => {
    if (!(await host.held?.(rows, cal.id, remoteId))) return false;
    skipped = true;
    return true;
  };
  let pages = 0;
  let deltaLink: string | null = null;

  const apply = async (items: readonly GraphEvent[]) => {
    // a page may name an event twice: the later entry is the event as it is now
    const last = new Map<string, GraphEvent>();
    for (const g of items) if (typeof g.id === "string" && g.id) { last.delete(g.id); last.set(g.id, g); }
    const entries = [...last];

    // Plan 556: chunk writes so each page commits a handful of transactions instead of one per occurrence. Event
    // conversion runs lazily per chunk, family snapshots are cached within a chunk for distinct-slot occurrence
    // batching, and any collision (drop, stored rrule master, same slot, single/master write, or rekey) breaks the
    // chunk early so reads never see stale pre-commit rows and deletes/saves never conflict inside writeEvents.
    let idx = 0;
    while (idx < entries.length) {
      if (!host.live()) return;
      const wrote = await host.write(async () => {
        if (!host.live()) return 0;
        const ops: ChunkOp[] = [];
        const touchedUids = new Set<string>();
        const exclusiveUids = new Set<string>();
        const touchedKeys = new Set<string>();
        const touchedIds = new Set<number>();
        const familyCache = new Map<string, { rows: EventRecord[]; byId: Set<number>; hasRruleMaster: boolean }>();
        let decodedRows = 0;
        const loadFamily = async (uid: string) => {
          let cached = familyCache.get(uid);
          if (!cached) {
            const rows = await store.eventsByUid(cal.id, uid);
            decodedRows += rows.length;
            cached = { rows, byId: new Set(rows.map((r) => r.id)), hasRruleMaster: rows.some((s) => s.recurrenceId === "" && s.rrule !== null) };
            familyCache.set(uid, cached);
          }
          return cached;
        };
        let itemsInChunk = 0;
        let instancesInChunk = 0;
        let rrulesInChunk = 0;
        let chunkChanged = 0;

        while (idx < entries.length && itemsInChunk < CHUNK_ITEMS && instancesInChunk < CHUNK_INSTANCES && decodedRows < CHUNK_DECODED_ROWS) {
          if (!host.live()) return 0;
          const [id, g] = entries[idx]!;
          const removed = g["@removed"] !== undefined;
          const e = removed ? null : eventFromGraph(g, { calendarId: String(cal.id) });
          if (removed || !e) {
            // removed in delta, or changed into one Terno can't hold: drop stored row (full read sweeps unreadable ones)
            if (removed || !full) {
              const row = await store.eventByRemote(cal.id, id);
              if (!row) {
                if (removed) seen.delete(id);
                idx++;
                itemsInChunk++;
                continue;
              }
              if (touchedIds.has(row.id) || touchedUids.has(row.uid)) break;
              if (await held([row], id)) {
                if (removed) seen.delete(id);
                idx++;
                itemsInChunk++;
                continue;
              }
              if (!host.live()) return 0;
              if (removed) seen.delete(id);
              ops.push({ saves: [], removes: [row.id] });
              touchedIds.add(row.id);
              touchedUids.add(row.uid);
              exclusiveUids.add(row.uid);
              chunkChanged += 1;
            }
            idx++;
            itemsInChunk++;
            continue;
          }
          if (exclusiveUids.has(e.uid)) break;
          const before = await store.eventByRemote(cal.id, e.remoteId!);
          if (before && touchedIds.has(before.id)) break;
          // unchanged since it was written (its changeKey is the same): nothing to write
          if (before && e.etag !== null && before.etag === e.etag) {
            seen.add(id);
            idx++;
            itemsInChunk++;
            continue;
          }
          const targetRecId = e.recurrenceId ? (occurrenceKey(e.recurrenceId) ?? "") : "";
          const key = JSON.stringify([e.uid, targetRecId]);
          if (touchedKeys.has(key)) break;
          const fam = await loadFamily(e.uid);
          const stored = fam.rows;
          // the same Graph event stored under another UID or slot before: that row goes
          const rekeyed = before !== null && (before.uid !== e.uid || before.recurrenceId !== targetRecId);
          if ((fam.hasRruleMaster || !e.recurrenceId || rekeyed) && touchedUids.has(e.uid)) break;
          if (rekeyed && touchedUids.has(before.uid)) break;
          const expandsRrule = fam.hasRruleMaster || (!e.recurrenceId && e.recurrence !== null);
          if (ops.length > 0 && expandsRrule && (instancesInChunk >= CHUNK_INSTANCES / 2 || rrulesInChunk >= CHUNK_RRULES)) break;
          // a change of the user's to this event (or its series, or the row being rekeyed) waits to be sent: it stays as it is
          const holdRows = before && !fam.byId.has(before.id) ? [...stored, before] : stored;
          if (await held(holdRows, e.remoteId)) {
            seen.add(id);
            idx++;
            itemsInChunk++;
            continue;
          }
          if (!host.live()) return 0;
          const targetStored = rekeyed ? stored.filter((s) => s.id !== before.id) : stored;
          const input = inputOf(e, g, cal, targetStored, host);
          if (!input || instantOf(input.start) === null) {
            seen.add(id);
            idx++;
            itemsInChunk++;
            continue;
          }
          seen.add(id);
          const dropped = rekeyed ? [before.id] : [];
          const itemSaves = e.recurrenceId
            ? seriesSaves(null, [input], targetStored, host.now())
            : seriesSaves(input, [], targetStored.filter((s) => s.recurrenceId === ""), host.now());
          touchedUids.add(e.uid);
          touchedKeys.add(key);
          if (fam.hasRruleMaster || !e.recurrenceId || rekeyed) exclusiveUids.add(e.uid);
          if (before) {
            touchedIds.add(before.id);
            if (before.uid !== e.uid) {
              touchedUids.add(before.uid);
              exclusiveUids.add(before.uid);
            }
          }
          for (const s of itemSaves) if (s.input.id !== undefined) touchedIds.add(s.input.id);
          ops.push({ saves: itemSaves, removes: dropped });
          for (const s of itemSaves) instancesInChunk += s.instances.length;
          if (expandsRrule) rrulesInChunk++;
          chunkChanged += 1 + dropped.length;
          idx++;
          itemsInChunk += Math.max(1, itemSaves.length);
        }

        if (!host.live()) return 0;
        await commitChunk(store, ops, () => host.live());
        return host.live() ? chunkChanged : 0;
      });
      changed += wrote;
      if (!host.live()) return;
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
    if (!host.live()) return 0;
    let gone: number[] = [];
    if (full) {
      for (const k of await store.eventKeys(cal.id)) if (k.remoteId !== null && !swept.has(k.remoteId) && !(await held([k], null))) gone.push(k.id);
      if (!host.live()) return 0;
      if (gone.length) await store.writeEvents([], gone);
    }
    if (!host.live()) return 0;
    const fresh = await store.calendar(cal.id);
    // a family skipped keeps the delta link where it was: what it skipped is read again next time
    const next: GraphSyncState = o.isDefault ? { anchor, deltaLink: skipped && sameWindow ? (state.deltaLink ?? null) : skipped ? null : deltaLink } : { anchor, readAt: skipped ? null : host.now() };
    if (fresh && host.live()) await store.updateCalendar(cal.id, { sync: { ...fresh.sync, ...next, mirrorReady: fresh.visible && !skipped }, now: host.now() });
    return gone.length;
  });
  if (!host.live()) return { changed, full, more: true };
  return { changed, full, more: false };
}

const GRAPH_SERIES_KEY = "calendar.graphInvitationSeries";
/** the newest invitations answered whose series is remembered (one entry each; older ones read their own mail again) */
const GRAPH_SERIES_MAX = 500;

/** An invitation answered from here, in Outlook: its series' id, and the series' own answer (when it was the whole one). */
export interface GraphSeriesAnswer {
  series: string;
  answer?: "accepted" | "tentative" | "declined";
}
const ANSWERS = new Set(["accepted", "tentative", "declined"]);
const seriesAnswerOf = (v: unknown): GraphSeriesAnswer | null => {
  // (one kept before the series' answer was: its id alone)
  if (typeof v === "string") return { series: v };
  if (typeof v !== "object" || v === null || typeof (v as { series?: unknown }).series !== "string") return null;
  const { series, answer } = v as { series: string; answer?: unknown };
  return { series, ...(typeof answer === "string" && ANSWERS.has(answer) && { answer: answer as GraphSeriesAnswer["answer"] }) };
};

/**
 * An invitation's series as Outlook names it (its master's id), by the account and the invitation's UID, with the
 * series' answer when the whole series was answered (one occurrence's answer is its own: Astra's verification #11).
 */
export async function rememberGraphSeries(store: CalendarSyncHost["store"], accountId: number, uid: string, series: string, answer: GraphSeriesAnswer["answer"] | null): Promise<void> {
  const all = (await store.settings.get<Record<string, unknown>>(GRAPH_SERIES_KEY, {})) ?? {};
  const key = `${accountId}\n${uid}`;
  const was = seriesAnswerOf(all[key]);
  const next = Object.entries(all).filter(([k, v]) => k !== key && seriesAnswerOf(v));
  const own = answer ?? (was?.series === series ? was.answer : undefined);
  next.push([key, { series, ...(own && { answer: own }) }]);
  await store.settings.set(GRAPH_SERIES_KEY, Object.fromEntries(next.slice(-GRAPH_SERIES_MAX)));
}

/** The Outlook series an invitation was answered in, if it was answered from here. */
export async function graphSeriesOf(store: Pick<CalendarSyncHost["store"], "settings">, accountId: number, uid: string): Promise<GraphSeriesAnswer | null> {
  const all = (await store.settings.get<Record<string, unknown>>(GRAPH_SERIES_KEY, {})) ?? {};
  return seriesAnswerOf(all[`${accountId}\n${uid}`]);
}

/** Outlook's calendars for the sync coordinator (remote.ts): the list, then each shown calendar's events. */
import { staleMeeting, graphSchedules } from "./provider-actions";
export function graphAdapter(request: typeof fetch, root?: string): RemoteAdapter {
  return {
    provider: "outlook",
    accountKind: "outlook",
    // Microsoft's refresh names its scopes: once the calendar is granted, every refresh asks for it beside mail's
    refreshScopes: MICROSOFT_CALENDAR_SCOPES,
    async schedule(tokens, c, signal) {
      const api = graphCalendarApi({ fetch: request, tokens, root });
      if (c.kind === "check") {
        const time = (ms: number) => ({ dateTime: new Date(ms).toISOString().slice(0, -1), timeZone: "UTC" });
        const data = await api.schedules({ startTime: time(c.startMs), endTime: time(c.endMs), schedules: c.addresses, availabilityViewInterval: 5 }, signal);
        return graphSchedules(c, data);
      }
      // Graph's event PATCH has no documented conditional update for the attendee list.
      throw staleMeeting();
    },
    async manage(host, account, tokens, c, action, name, signal, committed) {
      const api = graphCalendarApi({ fetch: request, tokens, root, now: () => host.now() });
      const id = c.remoteId;
      if (action === "delete") {
        if (!id) throw new GraphCalendarError("refused", 403, null);
        const entry = await api.calendar(id, signal);
        const fresh = calendarFromGraph(entry, { accountId: account.id, accountEmail: account.email, position: 0 });
        if (!host.live() || fresh?.remoteId !== id || fresh.name !== name || fresh.access !== "owner" || entry.canEdit !== true || entry.isDefaultCalendar !== false) {
          throw new GraphCalendarError("refused", 403, null);
        }
        await api.deleteCalendar(id, signal);
        committed();
        // Graph confirmed this exact deletion. An eventually consistent list could still include it.
        return host.write(async () => {
          if (!host.live()) return false;
          const current = await host.store.calendar.calendar(c.id);
          if (current?.syncId === c.syncId) await host.dropMirrors!([current], account.id);
          return true;
        });
      }
      const created = await api.createCalendar(name, signal);
      committed();
      await syncGraphCalendars(host, account.id, account.email, api, signal);
      return host.live() && typeof created.id === "string" && (await host.store.calendar.calendars()).some((row) =>
        row.source === "graph" && row.accountId === account.id && row.remoteId === created.id);
    },
    async sync(host, accountId, tokens, signal) {
      const account = await host.store.accounts.get(accountId);
      if (!account) return { changed: false, more: false };
      const api = graphCalendarApi({ fetch: request, tokens, root, now: () => host.now() });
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
          if (!cal.primary && error instanceof GraphCalendarError && error.failure === "refused") {
            if (await markUnreadable(host, cal)) changed = true;
            continue;
          }
          throw error;
        }
      }
      return { changed, more };
    },
    async push(host, accountId, tokens, outbox, signal) {
      const account = await host.store.accounts.get(accountId);
      if (!account) return false;
      return pushGraph(host, accountId, account.email, graphCalendarApi({ fetch: request, tokens, root, now: () => host.now() }), outbox, signal);
    },
    async answer(host, accountId, tokens, a, signal) {
      // Outlook finds the event through the meeting message it came in
      if (!a.messageId) throw new GraphCalendarError("notFound", 404, "invitation");
      const api = graphCalendarApi({ fetch: request, tokens, root, now: () => host.now() });
      const { copy: g, series } = await answerOnGraph(host, api, { messageId: a.messageId, occurrenceMs: a.occurrenceMs, answer: a.answer, beforeSend: a.beforeSend }, signal);
      // Outlook's answer shown at once where its copy is mirrored (the read that follows brings the rest)
      await host.write(async () => {
        if (!host.live()) return;
        // the invitation's series as Outlook names it: its card finds the answer among the occurrences (Astra's Outlook
        // review #11)
        if (series) await rememberGraphSeries(host.store, accountId, a.uid, series, a.occurrenceMs === null ? a.answer : null);
        if (!g) return;
        const cals = (await host.store.calendar.calendars()).filter((c) => c.source === "graph" && c.accountId === accountId && c.visible);
        for (const cal of cals) if (typeof g.id === "string" && (await host.store.calendar.eventByRemote(cal.id, g.id))) await adoptGraphEvent(host, cal, g);
      });
    },
    failure(error) {
      if (!(error instanceof GraphCalendarError)) return { kind: "other" };
      switch (error.failure) {
      case "refused": return { kind: "refused" };
      case "auth": return { kind: "auth" };
      case "quota": return { kind: "quota", retryAfterMs: error.retryAfterMs };
      case "notFound":
      case "gone": return { kind: "missing" };
      default: return { kind: "other" };
      }
    },
  };
}
