// Plan 475 stage 3: the changes made here to an Outlook account's events, sent to Microsoft Graph before its calendars
// are read (push.ts has the order, conflicts and acknowledgements). Only what Graph documents is relied on:
// - a create carries a `transactionId` Terno chose (the row's), so a retry Graph already took isn't made twice
//   (https://learn.microsoft.com/en-us/graph/api/user-post-events?view=graph-rest-1.0);
// - Graph documents no If-Match on an update or delete, so each is read first: a `changeKey` other than the one last
//   read means it changed in Outlook since, and the user's edit waits as a conflict (never an atomic check: the moment
//   between the read and the write is the one gap, and it's said so);
// - an update sends only what Terno changes (its title, place, times, busy, and its notes or reminder only once changed
//   here), never the guests: only events without them change here (service.ts);
// - a series' occurrence is its own event in Graph (an id of its own), changed on its own; a series made here is found
//   again as its occurrences on the next read (graph-sync.ts).
// Outlook's answer to a write is written back as a read would write it.

import { calendarDescription } from "@terno/core";
import type { RemoteAnswer } from "./remote";
import { graphMyAnswer, eventToGraph, recurrenceToGraph, type GraphEvent } from "@terno/calendar/graph";
import type { CalendarRecord, EventRecord } from "@terno/store";
import { engineEvent } from "./expand";
import { GraphCalendarError, type GraphCalendarApi } from "./graph-api";
import { adoptGraphEvent, graphBaseline, rereadGraph, syncGraphCalendars } from "./graph-sync";
import type { GoogleSyncHost } from "./google-sync";
import type { CalendarOutbox } from "./outbox";
import { NowShared, pushChanges, REFUSED_AS_IS, Waiting, type PushDriver, type SendContext } from "./push";
import { deviceZone, instantOf } from "./times";

const DAY_MS = 86_400_000;
/** a lost create's look, bounded: pages of a window, and series read for their transactionId */
const MADE_PAGES = 10;
const MADE_SERIES = 20;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const failure = (e: unknown) => (e instanceof GraphCalendarError ? e.failure : null);

/** A row Graph can't hold as it is (a repeat Outlook has no way to say): kept as a Terno event instead, never half sent. */
export class Unsendable extends Error {}

/** Whether Graph's copy has anyone but the user in it: guests, or another organizer (service.ts's rule, there). */
export function sharedOnGraph(g: GraphEvent, you: string): boolean {
  const me = you.toLowerCase();
  if (g.isOrganizer === false) return true;
  const attendees = Array.isArray(g.attendees) ? g.attendees : [];
  return attendees.some((a) => {
    const address = isObject(a) && isObject(a.emailAddress) ? a.emailAddress.address : null;
    return typeof address === "string" && address.toLowerCase() !== me;
  });
}

/** The transaction id an event made here is created under: its own, so a retry never makes it twice. */
const transactionOf = (e: EventRecord): string => (typeof e.detail.graphTransaction === "string" ? e.detail.graphTransaction : e.syncId);

/** What a row was when last read from Outlook (graph-sync.ts), field by field; null for a row read before it was kept. */
function readOf(row: EventRecord): { title: unknown; location: unknown; busy: unknown; allDay: unknown; start: unknown; end: unknown } | null {
  const r = row.detail.graphRead;
  return isObject(r) ? { title: r.title, location: r.location, busy: r.busy, allDay: r.allDay, start: r.start, end: r.end } : null;
}

/**
 * A row as the body Graph is sent: what Terno changes and nothing else (a field left out of an update stays as Outlook
 * has it). On an update, only the fields changed here since Outlook's copy was read: a place sent replaces Outlook's
 * places, and busy replaces oof or tentative (Astra's Outlook review #8). The notes and reminder only once changed
 * here (or when it's made); a series' rule only on a series.
 */
function bodyOf(row: EventRecord, cal: CalendarRecord, made: boolean, there: GraphEvent | null = null): GraphEvent {
  // (a day's midnights in a zone: the calendar's, else this device's, never UTC for a day Outlook shows in Pacific time)
  const full = eventToGraph(engineEvent(row), cal.zone ?? deviceZone());
  // what Outlook had as last read; a row read before that was kept compares with Outlook's copy as read now
  // (Astra's verification #10)
  const was = made ? null : (readOf(row) ?? (there ? readOf({ detail: graphBaseline(cal, there) } as EventRecord) : null));
  const changed = (field: keyof NonNullable<ReturnType<typeof readOf>>, now: unknown) => !was || JSON.stringify(was[field] ?? null) !== JSON.stringify(now ?? null);
  const body: GraphEvent = {};
  if (changed("title", row.title)) body.subject = full.subject;
  if (changed("location", row.location)) body.location = full.location;
  if (changed("start", row.start) || changed("end", row.end) || changed("allDay", row.allDay)) {
    Object.assign(body, { start: full.start, end: full.end, isAllDay: full.isAllDay });
    // an all-day event's midnights in the zone Outlook made it in (verification #10)
    const own = there?.originalStartTimeZone;
    if (row.allDay && typeof own === "string" && own && full.start && full.end) Object.assign(body, { start: { ...full.start, timeZone: own }, end: { ...full.end, timeZone: own } });
  }
  if (changed("busy", row.busy)) body.showAs = full.showAs;
  const notes = calendarDescription(row.detail);
  const read = row.detail.graphNotes;
  if (made || read === undefined || String(read ?? "").trim() !== (notes ?? "").trim()) body.body = { contentType: "text", content: notes ?? "" };
  const alerts = row.detail.graphAlerts;
  if (made || alerts === undefined || JSON.stringify(row.detail.alerts ?? []) !== JSON.stringify(alerts)) {
    body.isReminderOn = full.isReminderOn;
    if (full.isReminderOn) body.reminderMinutesBeforeStart = full.reminderMinutesBeforeStart;
  }
  if (row.recurrenceId === "" && row.rrule) {
    const model = engineEvent(row);
    const rule = model.recurrence ? recurrenceToGraph(model.recurrence, row.start, row.start.kind === "zoned" ? row.start.zone : (cal.zone ?? "UTC")) : null;
    // a rule Outlook can't state is never sent as a single event, nor half changed
    if (!rule) throw new Unsendable("rule");
    body.recurrence = rule;
  }
  return body;
}

/** What waits for this Outlook account is sent (push.ts has the order and the acknowledgements). */
export function pushGraph(host: GoogleSyncHost, accountId: number, you: string, api: GraphCalendarApi, outbox: CalendarOutbox, signal?: AbortSignal): Promise<boolean> {
  const store = host.store.calendar;
  const read = async (remoteId: string): Promise<GraphEvent | null> => {
    try {
      return await api.event(remoteId, signal);
    } catch (error) {
      if (failure(error) === "notFound" || failure(error) === "gone") return null;
      throw error;
    }
  };
  /** Graph's copy now, to be written over: gone if it was deleted (or cancelled), refused if it has guests now */
  const current = async (remoteId: string): Promise<GraphEvent> => {
    const there = await read(remoteId);
    if (!there || there.isCancelled === true || typeof there.changeKey !== "string" || !there.changeKey) throw new GraphCalendarError("gone", 410, "cancelled");
    // an online meeting now (its joining details in the body an edit would replace) is Outlook's too (verification #5)
    if (sharedOnGraph(there, you) || there.isOnlineMeeting === true) throw new NowShared(there);
    return there;
  };
  /** an update of what Outlook has, unless it changed there since it was read (`forced`: the user kept theirs over it) */
  const update = async (row: EventRecord, cal: CalendarRecord, remoteId: string, etag: string | null, c: SendContext): Promise<GraphEvent> => {
    const there = await current(remoteId);
    if (!c.forced && there.changeKey !== etag) throw new GraphCalendarError("conflict", 412, "changeKey");
    // a series Outlook has, no longer repeating here: Graph documents no way to take a series' rule away (verification #10)
    if (row.recurrenceId === "" && !row.rrule && there.type === "seriesMaster") throw new Unsendable("unrepeat");
    const body = bodyOf(row, cal, false, there);
    // nothing changed since it was read (a delete undone): Outlook's copy as it is
    return Object.keys(body).length ? api.update(remoteId, body, signal) : there;
  };

  /**
   * An event made before under this transaction id, found in the calendar around each time it was sent at (the row may
   * have moved since: Astra's Outlook review #10). A calendar view lists a series' occurrences, never the series: each
   * series seen there is read for its own transactionId (an event's documented property; an occurrence's isn't).
   * `complete`: every page was read (verification #9).
   */
  const madeBefore = async (cal: CalendarRecord, tx: string, spans: readonly (readonly [number, number])[]): Promise<{ found: GraphEvent | null; complete: boolean }> => {
    const seen = new Set<string>();
    const masters = new Set<string>();
    for (const [from, to] of spans) {
      if (seen.has(`${from}-${to}`)) continue;
      seen.add(`${from}-${to}`);
      let link: string | null = null;
      let page = 0;
      for (;; page++) {
        if (page === MADE_PAGES) return { found: null, complete: false };
        const r = await api.view(cal.remoteId!, link ? { link, signal } : { window: { start: new Date(from - DAY_MS).toISOString(), end: new Date(to + DAY_MS).toISOString() }, signal });
        for (const g of r.items) {
          if (typeof g.id !== "string") continue;
          const inSeries = g.type === "occurrence" || g.type === "exception";
          if (!inSeries && g.transactionId === tx) return { found: g, complete: true };
          if (!inSeries || typeof g.seriesMasterId !== "string" || masters.has(g.seriesMasterId)) continue;
          masters.add(g.seriesMasterId);
          if (masters.size > MADE_SERIES) return { found: null, complete: false };
          const master = await read(g.seriesMasterId);
          if (master?.transactionId === tx) return { found: master, complete: true };
        }
        if (!r.next) break;
        link = r.next;
      }
    }
    return { found: null, complete: true };
  };
  const spansOf = (row: EventRecord, c: SendContext): [number, number][] => {
    const from = instantOf(row.start), to = instantOf(row.end);
    return [...c.spans, ...(from !== null && to !== null ? [[from, to] as [number, number]] : [])];
  };

  const send = async (cal: CalendarRecord, row: EventRecord, c: SendContext): Promise<GraphEvent> => {
    if (row.remoteId && row.etag !== null) return update(row, cal, row.remoteId, row.etag, c);
    if (row.recurrenceId === "") {
      const tx = transactionOf(row);
      // a retry of one whose answer was lost: looked for first by its transactionId (an event's own property), since
      // what Graph answers a repeated one isn't documented. Unchanged here since, Outlook's copy is the answer; changed,
      // the row as it is now goes over it
      const look = c.again ? await madeBefore(cal, tx, spansOf(row, c)) : { found: null, complete: true };
      // a look cut short: never made again blind (it may be there), tried again next time
      if (!look.complete) throw new Waiting();
      const found = look.found;
      if (found) return c.retried ? found : update(row, cal, found.id!, null, { ...c, forced: true });
      try {
        return await api.create(cal.remoteId!, { ...bodyOf(row, cal, true), transactionId: tx }, signal);
      } catch (error) {
        // refused as a repeat after all (made between the look and the create): what was made is read back. Not found
        // there, it's kept as a Terno event rather than left as a change with no Outlook copy to settle it with
        if (failure(error) !== "conflict") throw error;
        const look = await madeBefore(cal, tx, spansOf(row, c));
        if (!look.complete) throw new Waiting();
        const again = look.found;
        if (!again) throw new Unsendable("repeat");
        return update(row, cal, again.id!, null, { ...c, forced: true });
      }
    }
    // an occurrence of a series made here, changed on its own before its occurrences were read: found among the
    // series' instances by its original start
    const series = (await store.eventsByUid(row.calendarId, row.uid)).find((e) => e.recurrenceId === "") ?? null;
    if (series && (!series.remoteId || series.etag === null)) throw new Waiting();
    // the series made here and taken away by the read that brought its occurrences (Outlook's series aren't kept): its
    // id is the family's UID now (verification #6)
    const masterId = series?.remoteId ?? row.uid;
    const at = instantOf((row.detail.recurrenceTime as EventRecord["start"] | undefined) ?? row.start);
    if (at === null) throw new GraphCalendarError("bad", 0, "occurrence");
    const instances = await api.instances(masterId, { start: new Date(at - DAY_MS).toISOString(), end: new Date(at + 2 * DAY_MS).toISOString() }, signal);
    const inst = instances.find((i) => i.isCancelled !== true && typeof i.originalStart === "string" && Date.parse(i.originalStart) === at && typeof i.id === "string");
    if (!inst) throw new GraphCalendarError(c.forced ? "gone" : "conflict", c.forced ? 410 : 412, "occurrence");
    return update(row, cal, inst.id!, inst.changeKey ?? null, c);
  };

  const driver: PushDriver<GraphEvent> = {
    source: "graph",
    send,
    read: (_cal, remoteId) => read(remoteId),
    remove: async (_cal, d, still) => {
      const there = await read(d.remoteId);
      // gone already: done; changed in Outlook since: Outlook's version stays
      if (!there || there.isCancelled === true) return false;
      if (there.changeKey !== d.etag) return true;
      // undone while it was read: it stays (Astra's Outlook review #4)
      if (!(await still())) return false;
      try {
        await api.remove(d.remoteId, signal);
      } catch (error) {
        if (failure(error) !== "notFound" && failure(error) !== "gone") throw error;
      }
      return false;
    },
    madeKey: (row) => transactionOf(row),
    findMade: (cal, key, spans) => madeBefore(cal, key, spans),
    shared: (_cal, g) => sharedOnGraph(g, you) || g.isOnlineMeeting === true,
    reread: (cal) => rereadGraph(host, cal),
    adopt: (cal, g) => adoptGraphEvent(host, cal, g),
    relist: async () => {
      const account = await host.store.accounts.get(accountId);
      if (account) await syncGraphCalendars(host, accountId, account.email, api, signal);
    },
    identity: (g) => ({
      remoteId: typeof g.id === "string" ? g.id : null,
      etag: typeof g.changeKey === "string" ? g.changeKey : null,
      // as a read names it (graph-sync.ts): a series by its master's id, a single event by its iCalUId
      uid: g.type === "seriesMaster" ? (g.id ?? null) : typeof g.iCalUId === "string" && g.iCalUId ? g.iCalUId : (g.id ?? null),
    }),
    cancelled: (g) => g.isCancelled === true,
    baseline: (cal, g) => graphBaseline(cal, g),
    again: (detail) => ({ ...detail, graphTransaction: host.uuid() }),
    classify: (error) => {
      if (error instanceof Unsendable) return "kept";
      const f = failure(error);
      // Outlook refusing this event's change as it is (a 400: an occurrence moved past the next one), or an occurrence
      // whose time can't be read: kept as a Terno event, the account's sync going on (Astra's Outlook review #9, plan 575)
      if (f === "bad" && error instanceof GraphCalendarError && (REFUSED_AS_IS.has(error.status) || error.code === "occurrence")) return "kept";
      // a calendar that may be read-only now: its list says so (a permission the account itself lost stays its own failure)
      if (f === "refused") return "denied";
      return f === "conflict" ? "conflict" : f === "notFound" || f === "gone" ? "gone" : null;
    },
  };
  return pushChanges(host, accountId, outbox, driver);
}

/** An invitation's answer in the account's Outlook calendar, found through the meeting message it came in. */
export interface GraphAnswer {
  beforeSend?: RemoteAnswer["beforeSend"];
  /** the meeting message's Graph id */
  messageId: string;
  /** the occurrence answered, as an instant (null: the series, or a single event) */
  occurrenceMs: number | null;
  answer: "accepted" | "tentative" | "declined";
}

/**
 * Answers an invitation in Outlook: the event the meeting message is about (Graph's `eventMessage.event`, the documented
 * way to reach it), one occurrence among its series' instances by its original start; the organizer told, as Outlook
 * tells them (`sendResponse`). Anything but exactly one live event someone else organizes refuses (`notFound`), never a
 * guess. Graph's copy is read back for the mirror (a series' master isn't kept: the next read brings its occurrences).
 */
export async function answerOnGraph(host: GoogleSyncHost, api: GraphCalendarApi, a: GraphAnswer, signal?: AbortSignal): Promise<{ copy: GraphEvent | null; series: string | null }> {
  const event = await api.eventOfMessage(a.messageId, signal);
  if (!event || typeof event.id !== "string" || event.isCancelled === true || event.isOrganizer !== false) throw new GraphCalendarError("notFound", 404, "invitation");
  let target: GraphEvent = event;
  if (a.occurrenceMs !== null) {
    const at = a.occurrenceMs;
    const own = (g: GraphEvent) => typeof g.originalStart === "string" && Date.parse(g.originalStart) === at;
    if (event.type !== "seriesMaster") {
      if (!own(event)) throw new GraphCalendarError("notFound", 404, "invitation");
    } else {
      const found = (await api.instances(event.id, { start: new Date(at - DAY_MS).toISOString(), end: new Date(at + 2 * DAY_MS).toISOString() }, signal)).filter((g) => g.isCancelled !== true && own(g));
      if (found.length !== 1 || typeof found[0]!.id !== "string") throw new GraphCalendarError("notFound", 404, "invitation");
      target = found[0]!;
    }
  } else if (event.type === "occurrence" || event.type === "exception") {
    throw new GraphCalendarError("notFound", 404, "invitation");
  }
  if (a.beforeSend) await a.beforeSend(graphMyAnswer(target));
  // disconnected (or Calendar turned off) while it was found: nothing is sent
  if (!host.live()) throw new GraphCalendarError("refused", 0, "disconnected");
  await api.respond(target.id!, a.answer, signal);
  // the series it belongs to (Outlook names its occurrences by it, never by the invitation's UID: graph-sync.ts)
  const series = event.type === "seriesMaster" ? event.id : typeof event.seriesMasterId === "string" ? event.seriesMasterId : null;
  return { copy: target.type === "seriesMaster" ? null : await api.event(target.id!, signal).catch(() => null), series };
}
