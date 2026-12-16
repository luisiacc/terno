// Plan 475 stage 4 (§6.7, the owner's answer 9): agents read the calendar and act in it, on plan 183's levels. Reading
// is Read; making, changing and deleting events is Read and organize, since no event in a Terno calendar notifies
// anyone yet (organizer invitations are stage 6, and a change that reaches guests will need Send). Every change goes
// through the user's own calendar.save and calendar.delete, so it shows at once and has the same Undo.

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { CALENDAR_ALERTS_MAX, CALENDAR_NOTES_MAX, CALENDAR_RANGE_MAX_MS, CALENDAR_TITLE_MAX, mailLink, type CalendarEventDraft, type CalendarEventView, type CalendarInfo, type CalendarInstance, type CalendarRepeat, type CalendarTime } from "@terno/core";
import { DAY_MS, formatDate, formatLocal, MINUTE_MS, parseDate, parseLocal, splitWall, weekdayOf } from "@terno/calendar/wall";
import { zoneTimeline } from "@terno/calendar/zone-time";
import { z } from "zod";
import { AgentMistake, answer, failure, localTime, timeZone, type Session } from "../session";
import { needs } from "./organize";

/** The most instances one list_events answer holds (a narrower range gets the rest). */
export const EVENTS_MAX = 200;
/** The most free slots one find_free_time answer holds. */
export const SLOTS_MAX = 50;

const OFF = "Calendar is off in Terno: the user turns it on in Terno → Settings → Calendar → Use Calendar. Tell them, rather than trying again.";

const when = z.string().max(40).describe("A date (2027-03-01) or a time, the user's local (2027-03-01T14:30) or with an offset (2027-03-01T14:30+02:00)");
const repeat = z
  .object({
    freq: z.enum(["daily", "weekly", "monthly", "yearly"]),
    interval: z.number().int().min(1).max(999).default(1),
    weekdays: z.array(z.number().int().min(0).max(6)).max(7).optional().describe("weekly: 0 Sunday … 6 Saturday"),
    count: z.number().int().min(1).max(9999).optional(),
    until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  })
  .describe("How it repeats; leave out for a single event");

/** A moment as the agent gave it, in the user's zone: the wall time there, and its instant. */
export function readWhen(text: string, zone: string): { date: string | null; wall: number; ms: number } {
  const t = text.trim();
  const day = parseDate(t);
  const timeline = zoneTimeline(zone);
  if (!timeline) throw new AgentMistake(`Terno can't read the time zone ${zone}.`);
  if (day !== null) return { date: t, wall: day * DAY_MS, ms: timeline.instantOf(day * DAY_MS) };
  const m = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})(:\d{2})?(?:\.\d+)?(Z|[+-]\d{2}:?\d{2})?$/.exec(t);
  const local = m ? parseLocal(`${m[1]}${m[2] ?? ":00"}`) : null;
  if (!m || local === null) throw new AgentMistake(`'${text}' isn't a date or time Terno reads: give 2027-03-01, 2027-03-01T14:30 (the user's local time) or 2027-03-01T14:30+02:00.`);
  if (!m[3]) return { date: null, wall: local, ms: timeline.instantOf(local) };
  const sign = m[3] === "Z" ? 0 : m[3][0] === "-" ? -1 : 1;
  const digits = m[3].replace(/[^\d]/g, "");
  const offset = m[3] === "Z" ? 0 : sign * (Number(digits.slice(0, 2)) * 60 + Number(digits.slice(2, 4))) * MINUTE_MS;
  const ms = local - offset;
  return { date: null, wall: timeline.wallAt(ms), ms };
}

const minuteLocal = (wall: number) => formatLocal(wall).slice(0, 16);
const dayOfWall = (wall: number) => Math.floor(wall / DAY_MS);
const timeline = (zone: string) => zoneTimeline(zone) ?? zoneTimeline("UTC")!;

/** A stored time as an instant (a date: its midnight in the user's zone; a floating time: in the user's zone). */
export function instantOfTime(t: CalendarTime, zone: string): number {
  if (t.kind === "date") return timeline(zone).instantOf(parseDate(t.date)! * DAY_MS);
  const wall = parseLocal(t.local.length === 16 ? `${t.local}:00` : t.local)!;
  return timeline(t.kind === "zoned" ? t.zone : zone).instantOf(wall);
}

/**
 * An instant as a stored time in `zone`, to the minute. One its wall time can't name (in the hour the clocks go back,
 * which comes twice) is kept in UTC, so the instant given is the one saved (Astra's stage 4 review #10).
 */
export function zonedAt(ms: number, zone: string): CalendarTime {
  const at = Math.floor(ms / MINUTE_MS) * MINUTE_MS;
  const tl = timeline(zone);
  const wall = tl.wallAt(at);
  return tl.instantOf(wall) === at ? { kind: "zoned", local: minuteLocal(wall), zone } : { kind: "zoned", local: minuteLocal(at), zone: "UTC" };
}

/** An instant as the same kind of time as `like`, in its zone (an end beside its start). */
const timeLike = (like: CalendarTime, ms: number, zone: string): CalendarTime =>
  like.kind === "floating" ? { kind: "floating", local: minuteLocal(timeline(zone).wallAt(ms)) } : zonedAt(ms, like.kind === "zoned" ? like.zone : zone);

/** A time as the agent reads it: a date, or the user's local time with its offset. */
const timeText = (t: CalendarTime, zone: string): string => (t.kind === "date" ? t.date : localTime(instantOfTime(t, zone)));

/** An event's start and end as the agent reads them: an all-day end is its last day (Astra's stage 4 review #7). */
const spanText = (e: { start: CalendarTime; end: CalendarTime; allDay: boolean }, zone: string) => ({
  start: timeText(e.start, zone),
  end: e.allDay && e.end.kind === "date" ? formatDate(parseDate(e.end.date)! - 1) : timeText(e.end, zone),
  ...(e.allDay ? { allDay: true } : {}),
});

/** An all-day instance's dates (read at UTC midnight), its end the last day it covers. */
const dayOf = (ms: number) => formatDate(Math.floor(ms / DAY_MS));

function instanceOut(i: CalendarInstance, calendars: ReadonlyMap<number, CalendarInfo>) {
  return {
    eventId: i.eventId,
    occurrenceKey: i.occurrenceKey,
    title: i.title,
    ...(i.allDay ? { allDay: true, start: dayOf(i.startMs), end: dayOf(Math.max(i.startMs, i.endMs - DAY_MS)) } : { start: localTime(i.startMs), end: localTime(i.endMs) }),
    ...(i.location ? { location: i.location } : {}),
    calendar: calendars.get(i.calendarId)?.name ?? null,
    ...(i.status !== "confirmed" ? { status: i.status } : {}),
    ...(i.myAnswer ? { yourAnswer: i.myAnswer } : {}),
    ...(i.recurring ? { repeats: true } : {}),
    ...(!i.busy ? { free: true } : {}),
  };
}

/** An all-day instance's stretch in the user's zone: from its first day's midnight there to the midnight after its last. */
const localDays = (i: CalendarInstance, zone: string) => ({ startMs: timeline(zone).instantOf(Math.floor(i.startMs / DAY_MS) * DAY_MS), endMs: timeline(zone).instantOf(Math.ceil(i.endMs / DAY_MS) * DAY_MS) });

/** The draft a change starts from: the event as stored (a rule the editor can't show is left as it is). */
export const draftOf = (e: CalendarEventView): CalendarEventDraft => ({
  calendarId: e.calendarId,
  title: e.title,
  location: e.location,
  notes: e.notes,
  start: e.start,
  end: e.end,
  allDay: e.allDay,
  repeat: e.rrule && !e.repeat ? undefined : e.repeat,
  alerts: e.alerts,
  busy: e.busy,
});

type Span = { start: CalendarTime; end: CalendarTime; allDay: boolean };

/** Days, first to last (inclusive), as an event keeps them: its end the day after (RFC 5545). */
function daySpan(first: number, last: number): Span {
  if (last < first) throw new AgentMistake("The end is before the start.");
  return { start: { kind: "date", date: formatDate(first) }, end: { kind: "date", date: formatDate(last + 1) }, allDay: true };
}

/** A timed stretch from its start: to the end given (a date: its midnight), else for `minutes`; the end in the start's zone. */
function timedSpan(start: CalendarTime, startMs: number, end: string | undefined, minutes: number, zone: string): Span {
  const endMs = end !== undefined ? readWhen(end, zone).ms : startMs + minutes * MINUTE_MS;
  if (endMs <= startMs) throw new AgentMistake("The end must be after the start.");
  return { start, end: timeLike(start, endMs, zone), allDay: false };
}

/** A new event's span: dates when the start is one (or allDay says so), else times in the user's zone. */
export function createSpan(a: { start: string; end?: string; minutes?: number; allDay?: boolean }, zone: string): Span {
  const s = readWhen(a.start, zone);
  if (a.allDay ?? s.date !== null) return daySpan(dayOfWall(s.wall), a.end !== undefined ? dayOfWall(readWhen(a.end, zone).wall) : dayOfWall(s.wall));
  return timedSpan(zonedAt(s.ms, zone), s.ms, a.end, a.minutes ?? 60, zone);
}

/**
 * A changed span. `occ` is what's changed (an event, or one occurrence of a series); `lengthOf` gives the length kept
 * (the series' own for a change to all of it). What isn't given stays: without a new start, the stored start (its
 * zone too: Astra's stage 4 review #3); a new start keeps the length (its days, all day); an end or a length replaces it.
 */
export function changedSpan(occ: CalendarEventView, lengthOf: CalendarEventView, a: { start?: string; end?: string; minutes?: number; allDay?: boolean }, zone: string): Span {
  const allDay = a.allDay ?? (a.start !== undefined ? readWhen(a.start, zone).date !== null : occ.allDay);
  if (allDay) {
    const first = a.start !== undefined ? dayOfWall(readWhen(a.start, zone).wall) : occ.start.kind === "date" ? parseDate(occ.start.date)! : dayOfWall(timeline(zone).wallAt(instantOfTime(occ.start, zone)));
    const days = lengthOf.allDay && lengthOf.start.kind === "date" && lengthOf.end.kind === "date" ? parseDate(lengthOf.end.date)! - parseDate(lengthOf.start.date)! : 1;
    return daySpan(first, a.end !== undefined ? dayOfWall(readWhen(a.end, zone).wall) : first + days - 1);
  }
  if (occ.allDay && a.start === undefined) throw new AgentMistake("Give the start time it should have (start: 2027-03-01T14:30).");
  const startMs = a.start !== undefined ? readWhen(a.start, zone).ms : instantOfTime(occ.start, zone);
  const start = a.start !== undefined ? zonedAt(startMs, zone) : occ.start;
  const length = lengthOf.allDay ? 60 : Math.round((instantOfTime(lengthOf.end, zone) - instantOfTime(lengthOf.start, zone)) / MINUTE_MS);
  return timedSpan(start, startMs, a.end, a.minutes ?? length, zone);
}

/** Free stretches of at least `minutes` within each day's hours, in the user's zone, between busy instances. */
export function freeSlots(o: { fromMs: number; toMs: number; busy: readonly { startMs: number; endMs: number }[]; minutes: number; dayStart: number; dayEnd: number; weekends: boolean; zone: string; max: number }): { startMs: number; endMs: number }[] {
  const tl = zoneTimeline(o.zone);
  if (!tl) return [];
  const busy = [...o.busy].sort((a, b) => a.startMs - b.startMs);
  const out: { startMs: number; endMs: number }[] = [];
  const firstDay = splitWall(tl.wallAt(o.fromMs)).days;
  const lastDay = splitWall(tl.wallAt(o.toMs - 1)).days;
  for (let d = firstDay; d <= lastDay && out.length < o.max; d++) {
    const wd = weekdayOf(d);
    if (!o.weekends && (wd === 0 || wd === 6)) continue;
    let from = Math.max(o.fromMs, tl.instantOf(d * DAY_MS + o.dayStart));
    const to = Math.min(o.toMs, tl.instantOf(d * DAY_MS + o.dayEnd));
    for (const b of busy) {
      if (b.endMs <= from || b.startMs >= to) continue;
      if (b.startMs - from >= o.minutes * MINUTE_MS) out.push({ startMs: from, endMs: b.startMs });
      from = Math.max(from, b.endMs);
      if (out.length >= o.max) break;
    }
    if (out.length < o.max && to - from >= o.minutes * MINUTE_MS) out.push({ startMs: from, endMs: to });
  }
  return out.slice(0, o.max);
}

const hours = (text: string, what: string): number => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(text);
  const v = m ? (Number(m[1]) * 60 + Number(m[2])) * MINUTE_MS : NaN;
  if (!m || Number(m[1]) > 24 || Number(m[2]) > 59 || v > DAY_MS) throw new AgentMistake(`${what} '${text}' isn't a time of day: give it as 09:00.`);
  return v;
};

export function registerCalendarTools(server: McpServer, session: Session): void {
  const { app } = session;

  /** The calendars, or why there are none (Calendar off). */
  const calendars = async (): Promise<CalendarInfo[]> => {
    const state = await app.call("calendar.state", {});
    if (!state.enabled) throw new AgentMistake(OFF);
    return state.calendars;
  };
  const byId = (list: readonly CalendarInfo[]) => new Map(list.map((c) => [c.id, c]));

  /** A range the agent gave, defaulting to the next week from now, within what one read takes (with a day each side). */
  const rangeOf = async (from: string | undefined, to: string | undefined, zone: string) => {
    const now = await session.now();
    const fromMs = from ? readWhen(from, zone).ms : now;
    const t = to ? readWhen(to, zone) : null;
    // a date as the end means through that day
    const toMs = t ? (t.date !== null ? timeline(zone).instantOf(t.wall + DAY_MS) : t.ms) : fromMs + 7 * DAY_MS;
    if (toMs <= fromMs) throw new AgentMistake("`to` must be after `from`.");
    if (toMs - fromMs > CALENDAR_RANGE_MAX_MS - 2 * DAY_MS) throw new AgentMistake("That range is too long: read at most 398 days at a time.");
    return { fromMs, toMs };
  };

  /**
   * The instances in a range: timed ones by their instants, all-day ones by the user's own days (an all-day date is read
   * at UTC midnight, so the read takes a day each side: Astra's stage 4 review #4).
   */
  const instancesIn = async (range: { fromMs: number; toMs: number }, ids: number[] | undefined, zone: string) => {
    const hits = await app.call("calendar.range", { fromMs: range.fromMs - DAY_MS, toMs: range.toMs + DAY_MS, ...(ids ? { calendarIds: ids } : {}) });
    return hits.filter((h) => {
      const at = h.allDay ? localDays(h, zone) : h;
      return at.startMs < range.toMs && (at.endMs > range.fromMs || at.startMs >= range.fromMs);
    });
  };

  const inTurn = <T>(fn: () => Promise<T>) => session.calendarTurn(fn);

  const calendarIds = z.array(z.number().int().positive()).max(200).optional().describe("Only these calendars (list_calendars); default: the ones the user shows");

  server.registerTool(
    "list_calendars",
    {
      title: "List calendars",
      description: "The user's calendars in Terno (id, name, its account, whether events can be made there, whether it shows), and the user's time zone. Terno's own calendar for an IMAP account holds the invitations accepted there. Calendar is optional: when it's off, this says so.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () => {
      try {
        const list = await calendars();
        const { accounts } = await session.bootstrap();
        return answer({
          zone: timeZone(),
          calendars: list.map((c) => ({ id: c.id, name: c.name, account: accounts.find((a) => a.id === c.accountId)?.email ?? null, writable: c.writable, shown: c.visible, ...(c.primary ? { primary: true } : {}) })),
        });
      } catch (e) {
        return failure(e);
      }
    },
  );

  server.registerTool(
    "list_events",
    {
      title: "List events",
      description: `Events between two moments (default: the next 7 days), each occurrence of a repeating one on its own, in order. Times are the user's local time. \`query\` keeps those whose title or location has the words. At most ${EVENTS_MAX}; a narrower range gets the rest.`,
      inputSchema: { from: when.optional(), to: when.optional(), query: z.string().max(200).optional(), calendarIds },
      annotations: { readOnlyHint: true },
    },
    async ({ from, to, query, calendarIds: ids }) => {
      try {
        const list = byId(await calendars());
        const zone = timeZone();
        const range = await rangeOf(from, to, zone);
        let hits = await instancesIn(range, ids, zone);
        const words = query?.toLowerCase().split(/\s+/).filter(Boolean) ?? [];
        if (words.length) hits = hits.filter((h) => words.every((w) => `${h.title} ${h.location ?? ""}`.toLowerCase().includes(w)));
        hits = [...hits].sort((a, b) => a.startMs - b.startMs || a.eventId - b.eventId);
        return answer({ events: hits.slice(0, EVENTS_MAX).map((h) => instanceOut(h, list)), ...(hits.length > EVENTS_MAX ? { more: hits.length - EVENTS_MAX, note: "Narrow the range for the rest." } : {}) });
      } catch (e) {
        return failure(e);
      }
    },
  );

  server.registerTool(
    "get_event",
    {
      title: "Get an event",
      description: "One event in full: its notes, how it repeats, its organizer and guests, alerts, and a link to the email it came from. Give occurrenceKey (from list_events) for one occurrence of a repeating event.",
      inputSchema: { eventId: z.number().int().positive(), occurrenceKey: z.string().max(64).optional() },
      annotations: { readOnlyHint: true },
    },
    async ({ eventId, occurrenceKey }) => {
      try {
        const list = byId(await calendars());
        const e = await app.call("calendar.event", { id: eventId, ...(occurrenceKey ? { occurrenceKey } : {}) });
        if (!e) throw new AgentMistake("No event with that id (it may have been deleted): list_events gives the current ones.");
        const links = e.sourceMessageId !== null ? await session.linksOf({ messageIds: [e.sourceMessageId] }) : null;
        const link = e.sourceMessageId !== null ? mailLink(links?.messages[e.sourceMessageId] ?? null) : null;
        return answer({
          eventId: e.id,
          title: e.title,
          ...spanText(e, timeZone()),
          ...(e.location ? { location: e.location } : {}),
          ...(e.notes ? { notes: e.notes } : {}),
          calendar: list.get(e.calendarId)?.name ?? null,
          ...(e.repeat ? { repeat: e.repeat } : e.rrule ? { repeat: e.rrule } : {}),
          ...(e.status !== "confirmed" ? { status: e.status } : {}),
          ...(e.myAnswer ? { yourAnswer: e.myAnswer } : {}),
          ...(e.organizer ? { organizer: e.organizer } : {}),
          ...(e.attendees.length ? { guests: e.attendees } : {}),
          ...(e.alerts.length ? { alertsMinutesBefore: e.alerts } : {}),
          ...(!e.busy ? { free: true } : {}),
          writable: e.writable,
          ...(link ? { email: link, threadId: e.sourceThreadId } : {}),
        });
      } catch (e) {
        return failure(e);
      }
    },
  );

  server.registerTool(
    "find_free_time",
    {
      title: "Find free time",
      description: `Free stretches of at least \`minutes\` between the user's events, within each day's hours (default 09:00–18:00, weekdays), in their local time. Events marked free, declined or cancelled don't count. At most ${SLOTS_MAX}.`,
      inputSchema: {
        minutes: z.number().int().min(5).max(24 * 60),
        from: when.optional(),
        to: when.optional(),
        dayStart: z.string().max(5).default("09:00"),
        dayEnd: z.string().max(5).default("18:00"),
        weekends: z.boolean().default(false),
        calendarIds,
      },
      annotations: { readOnlyHint: true },
    },
    async ({ minutes, from, to, dayStart, dayEnd, weekends, calendarIds: ids }) => {
      try {
        await calendars();
        const zone = timeZone();
        const range = await rangeOf(from, to, zone);
        const start = hours(dayStart, "dayStart");
        const end = hours(dayEnd, "dayEnd");
        if (end <= start) throw new AgentMistake("dayEnd must be after dayStart.");
        const hits = await instancesIn(range, ids, zone);
        // (an all-day one that keeps the user busy: their whole day, in their zone)
        const busy = hits.filter((h) => h.busy && h.status !== "cancelled" && h.myAnswer !== "declined").map((h) => (h.allDay ? localDays(h, zone) : h));
        const slots = freeSlots({ ...range, busy, minutes, dayStart: start, dayEnd: end, weekends, zone, max: SLOTS_MAX });
        return answer({ free: slots.map((s) => ({ start: localTime(s.startMs), end: localTime(s.endMs), minutes: Math.round((s.endMs - s.startMs) / MINUTE_MS) })) });
      } catch (e) {
        return failure(e);
      }
    },
  );

  const fields = {
    title: z.string().min(1).max(CALENDAR_TITLE_MAX),
    end: when.optional().describe("Default: an hour after the start (a date start: that day)"),
    minutes: z.number().int().min(1).max(60 * 24 * 14).optional().describe("Instead of end: how long it lasts"),
    allDay: z.boolean().optional().describe("Default: whether start is a date"),
    location: z.string().max(1000).optional(),
    notes: z.string().max(CALENDAR_NOTES_MAX).optional(),
    alertsMinutesBefore: z.array(z.number().int().min(0).max(40_320)).max(CALENDAR_ALERTS_MAX).optional(),
    free: z.boolean().optional().describe("Shows the user as free (default busy)"),
    repeat: repeat.optional(),
  };
  const changeNote = (undo: string) => {
    session.calendarUndos.add(undo);
    return { calendarUndoId: undo, note: "undo with this calendarUndoId takes it back (while nothing changed the event since)" };
  };

  server.registerTool(
    "create_event",
    {
      title: "Create an event",
      description: "Makes an event in one of the user's calendars (default: the first shown that takes events, their account's Terno calendar for IMAP). It notifies no one. Times are the user's local time unless they carry an offset. Returns its eventId and a calendarUndoId." + needs("organize"),
      inputSchema: { start: when, ...fields, calendarId: z.number().int().positive().optional() },
      annotations: { destructiveHint: false },
    },
    (a) => inTurn(async () => {
      try {
        const list = await calendars();
        const writable = list.filter((c) => c.writable);
        const cal = a.calendarId ? list.find((c) => c.id === a.calendarId) : (writable.find((c) => c.visible && c.primary) ?? writable.find((c) => c.visible) ?? writable[0]);
        if (!cal) throw new AgentMistake(a.calendarId ? "No calendar with that id: list_calendars gives them." : "No calendar here takes events.");
        if (!cal.writable) throw new AgentMistake(`Events can't be made in ${cal.name}: pick a writable calendar (list_calendars).`);
        const span = createSpan(a, timeZone());
        const draft: CalendarEventDraft = { calendarId: cal.id, title: a.title, location: a.location ?? null, notes: a.notes ?? null, ...span, repeat: (a.repeat as CalendarRepeat | undefined) ?? null, alerts: a.alertsMinutesBefore ?? [], busy: !a.free };
        const r = await app.call("calendar.save", { draft });
        return answer({ eventId: r.event.id, ...(r.occurrenceKey ? { occurrenceKey: r.occurrenceKey } : {}), calendar: cal.name, ...spanText(r.event, timeZone()), ...changeNote(r.undo) });
      } catch (e) {
        return failure(e);
      }
    }),
  );

  const scope = z.enum(["this", "all"]).optional().describe("A repeating event: this occurrence (give occurrenceKey) or all of them; required for one");
  const target = { eventId: z.number().int().positive(), occurrenceKey: z.string().max(64).optional(), scope };
  /**
   * The event a change is about, as it is now: a repeating one's change names its reach, one occurrence names which, and
   * that occurrence must still be one of the series (a key from before a change could name one deleted or moved: Astra's
   * stage 4 review #6).
   */
  const current = async (id: number, s: "this" | "all" | undefined, key: string | undefined): Promise<CalendarEventView> => {
    const e = await app.call("calendar.event", { id, ...(key ? { occurrenceKey: key } : {}) });
    if (!e) throw new AgentMistake("No event with that id (it may have been deleted): list_events gives the current ones.");
    if (!e.writable) throw new AgentMistake("That event's calendar can't be changed here.");
    const repeating = e.rrule !== null || e.recurrenceId !== "";
    if (repeating && !s) throw new AgentMistake("This event repeats: pass scope 'this' (with its occurrenceKey from list_events) or 'all'.");
    if (s === "this" && !key && e.recurrenceId === "") throw new AgentMistake("scope 'this' needs the occurrenceKey from list_events.");
    if (key && e.recurrenceId === "" && e.rrule) {
      const at = instantOfTime(e.start, timeZone());
      const near = await app.call("calendar.range", { fromMs: at - DAY_MS, toMs: at + DAY_MS, calendarIds: [e.calendarId] });
      if (!near.some((h) => h.eventId === e.id && h.occurrenceKey === key)) throw new AgentMistake("That occurrence isn't in the series any more (it was deleted or the series changed): list_events gives the current ones.");
    }
    return e;
  };

  server.registerTool(
    "update_event",
    {
      title: "Change an event",
      description: "Changes what's given of an event (its time, title, place, notes, alerts, how it repeats, its calendar); the rest stays. Notifies no one. Returns a calendarUndoId." + needs("organize"),
      inputSchema: { ...target, title: fields.title.optional(), start: when.optional(), end: fields.end, minutes: fields.minutes, allDay: fields.allDay, location: z.string().max(1000).nullable().optional(), notes: z.string().max(CALENDAR_NOTES_MAX).nullable().optional(), alertsMinutesBefore: fields.alertsMinutesBefore, free: fields.free, repeat: repeat.nullable().optional(), calendarId: z.number().int().positive().optional() },
      annotations: { destructiveHint: true },
    },
    (a) => inTurn(async () => {
      try {
        await calendars();
        const e = await current(a.eventId, a.scope, a.occurrenceKey);
        const repeating = e.rrule !== null || e.recurrenceId !== "";
        // one occurrence stays in its series and its calendar (Astra's stage 4 review #8)
        if (repeating && a.scope === "this" && (a.calendarId !== undefined || a.repeat !== undefined)) throw new AgentMistake("One occurrence can't move to another calendar or repeat on its own: use scope 'all' for the whole series.");
        // all of a series from a changed occurrence: the series' own fields, never that occurrence's (Astra's stage 4 review #5)
        const all = repeating && a.scope === "all";
        const series = all && e.seriesId !== null ? await app.call("calendar.event", { id: e.seriesId }) : e;
        if (!series) throw new AgentMistake("That event's series isn't here any more: list_events gives the current ones.");
        const draft = draftOf(series);
        const timed = a.start !== undefined || a.end !== undefined || a.minutes !== undefined || a.allDay !== undefined;
        // (a time given moves the series as much as this occurrence moves, the series' length kept; none: the series' own)
        if (timed) Object.assign(draft, changedSpan(e, series, a, timeZone()));
        if (a.title !== undefined) draft.title = a.title;
        if (a.location !== undefined) draft.location = a.location;
        if (a.notes !== undefined) draft.notes = a.notes;
        if (a.alertsMinutesBefore !== undefined) draft.alerts = a.alertsMinutesBefore;
        if (a.free !== undefined) draft.busy = !a.free;
        if (a.repeat !== undefined) draft.repeat = a.repeat as CalendarRepeat | null;
        if (a.calendarId !== undefined) draft.calendarId = a.calendarId;
        const fromSeries = series !== e && !timed;
        const r = await app.call("calendar.save", { id: fromSeries ? series.id : e.id, ...(a.occurrenceKey && !fromSeries ? { occurrenceKey: a.occurrenceKey } : {}), ...(a.scope ? { scope: a.scope } : {}), draft });
        return answer({ eventId: r.event.id, ...(r.occurrenceKey ? { occurrenceKey: r.occurrenceKey } : {}), title: r.event.title, ...spanText(r.event, timeZone()), ...changeNote(r.undo) });
      } catch (e) {
        return failure(e);
      }
    }),
  );

  server.registerTool(
    "delete_event",
    {
      title: "Delete an event",
      description: "Deletes an event, or one occurrence of a repeating one (scope 'this' with its occurrenceKey). Notifies no one. Returns a calendarUndoId." + needs("organize"),
      inputSchema: target,
      annotations: { destructiveHint: true },
    },
    ({ eventId, occurrenceKey, scope: s }) => inTurn(async () => {
      try {
        await calendars();
        await current(eventId, s, occurrenceKey);
        const r = await app.call("calendar.delete", { id: eventId, ...(occurrenceKey ? { occurrenceKey } : {}), ...(s ? { scope: s } : {}) });
        return answer(r.undo ? { deleted: true, ...changeNote(r.undo) } : { deleted: false, note: "It was already gone." });
      } catch (e) {
        return failure(e);
      }
    }),
  );
}
