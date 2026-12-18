// Plan 475 stage 3: Microsoft Graph's calendar resources (v1.0) as the model holds them, and back. Pure: no fetch, no store.
// Only what Graph documents is relied on (https://learn.microsoft.com/en-us/graph/api/resources/event?view=graph-rest-1.0,
// .../resources/calendar, .../resources/patternedrecurrence):
// - times are read as Graph writes them with `Prefer: outlook.timezone="UTC"` (`{ dateTime: "2027-01-04T08:00:00.0000000",
//   timeZone: "UTC" }`) and shown on the clock of the zone the event was made in (`originalStartTimeZone`, a Windows id
//   or an IANA name; one Terno can't place is read in UTC, the instant unchanged);
// - a calendar view (and its delta) gives single events, occurrences and exceptions, never the series' master; an
//   occurrence's `iCalUId` differs for each one, so a series is told apart by its master's id (`seriesMasterId`);
// - `changeKey` changes every time the event does: it's the etag; a field Terno doesn't model is kept in `extra`.

import { recurrenceOf } from "./ical-read";
import type { Alert, Attendee, AttendeeAnswer, AttendeeRole, Calendar, CalendarAccess, CalendarEvent, EventTime, Person, Recurrence } from "./model";
import { occurrenceKey, parseRule } from "./recurrence";
import { DAY_MS, civilOf, formatDate, formatLocal, parseDate, parseLocal, weekdayOf, type Weekday } from "./wall";
import { zoneTimeline } from "./zone-time";
import { resolveZone, windowsFromIana } from "./zones";

/** `start`, `end`: a wall time and the zone it's written in (dateTimeTimeZone). */
export interface GraphTime {
  dateTime?: string;
  timeZone?: string;
}

interface GraphAddress {
  emailAddress?: { name?: string; address?: string };
}

interface GraphResponse {
  response?: string;
  time?: string;
}

interface GraphAttendee extends GraphAddress {
  type?: string;
  status?: GraphResponse;
}

export interface GraphPattern {
  type?: string;
  interval?: number;
  month?: number;
  dayOfMonth?: number;
  daysOfWeek?: string[];
  firstDayOfWeek?: string;
  index?: string;
}

export interface GraphRange {
  type?: string;
  startDate?: string;
  endDate?: string;
  numberOfOccurrences?: number;
  recurrenceTimeZone?: string;
}

export interface GraphRecurrence {
  pattern?: GraphPattern;
  range?: GraphRange;
}

/** The event resource, as far as Terno reads it; everything else rides in `extra`. */
export interface GraphEvent {
  id?: string;
  iCalUId?: string;
  changeKey?: string;
  type?: string;
  seriesMasterId?: string;
  /** DateTimeOffset: an occurrence's or exception's start as the series placed it (absent on a single event) */
  originalStart?: string;
  originalStartTimeZone?: string;
  originalEndTimeZone?: string;
  subject?: string;
  body?: { contentType?: string; content?: string };
  bodyPreview?: string;
  location?: { displayName?: string };
  start?: GraphTime;
  end?: GraphTime;
  isAllDay?: boolean;
  recurrence?: GraphRecurrence | null;
  showAs?: string;
  isCancelled?: boolean;
  responseStatus?: GraphResponse;
  isOrganizer?: boolean;
  organizer?: GraphAddress;
  attendees?: GraphAttendee[];
  isReminderOn?: boolean;
  reminderMinutesBeforeStart?: number;
  lastModifiedDateTime?: string;
  /** a delta's deletion (`reason: "deleted"`): its id alone is sure to be there */
  "@removed"?: { reason?: string };
  [field: string]: unknown;
}

/**
 * The fields this module reads or writes: the rest of an event is Graph's, kept as it was. `body` is read (the notes) but
 * kept too, so an edit that leaves the notes alone sends its formatting back untouched.
 */
const MODELLED = new Set(["id", "iCalUId", "changeKey", "type", "seriesMasterId", "originalStart", "originalStartTimeZone", "originalEndTimeZone", "subject", "bodyPreview", "location", "start", "end", "isAllDay", "recurrence", "showAs", "isCancelled", "responseStatus", "isOrganizer", "organizer", "attendees", "isReminderOn", "reminderMinutesBeforeStart", "lastModifiedDateTime", "@odata.etag", "@removed"]);

/** responseStatus.response: `none` and `organizer` aren't a guest's answer. */
const ANSWER_IN: Readonly<Record<string, AttendeeAnswer>> = { notResponded: "needs-action", accepted: "accepted", tentativelyAccepted: "tentative", declined: "declined" };
const ANSWER_OUT: Readonly<Partial<Record<AttendeeAnswer, string>>> = { "needs-action": "notResponded", accepted: "accepted", tentative: "tentativelyAccepted", declined: "declined" };
const ROLE_IN: Readonly<Record<string, AttendeeRole>> = { required: "required", optional: "optional", resource: "non-participant" };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);

/** Graph's dateTime (`2027-01-04T08:00:00.0000000`, fractions of any length or none) as a wall time; null when it isn't one. */
function graphWall(dateTime: unknown): number | null {
  if (typeof dateTime !== "string") return null;
  const m = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.\d{1,7})?$/.exec(dateTime);
  return m ? parseLocal(m[1]!) : null;
}

/** The instant a Graph time names: its wall time on its zone's clock (UTC when asked for, as Terno asks). */
function instantOfGraph(t: unknown): number | null {
  if (!isObject(t)) return null;
  const wall = graphWall(t.dateTime);
  const zone = typeof t.timeZone === "string" ? resolveZone(t.timeZone) : null;
  const tl = zone ? zoneTimeline(zone) : null;
  return wall === null || !tl ? null : tl.instantOf(wall);
}

/** The zone an event names for a time (Windows id or IANA), as Terno shows it; UTC when it can't be placed. */
export function graphZone(name: unknown): string {
  return (typeof name === "string" && resolveZone(name)) || "UTC";
}

/**
 * A Graph time as the model keeps it, on `zone`'s clock. All day: the date it starts in its own zone. Graph says an all-day
 * event's times are midnight in one zone; read in UTC they may not be, so a time that isn't midnight is read on the
 * event's own clock, and either way the day is the one the event's maker saw.
 */
export function timeFromGraph(t: unknown, zone: string, allDay: boolean): EventTime | null {
  if (!isObject(t)) return null;
  const wall = graphWall(t.dateTime);
  if (wall === null) return null;
  if (allDay && wall % DAY_MS === 0) return { kind: "date", date: formatDate(wall / DAY_MS) };
  const ms = instantOfGraph(t);
  const tl = zoneTimeline(zone);
  if (ms === null || !tl) return null;
  const local = tl.wallAt(ms);
  if (allDay) return { kind: "date", date: formatDate(Math.round(local / DAY_MS)) };
  return { kind: "zoned", local: formatLocal(local), zone };
}

/** An occurrence's original start (a DateTimeOffset) as the model's time, of the same kind as its start. */
function originalOf(v: unknown, zone: string, allDay: boolean): EventTime | null {
  if (typeof v !== "string" || !/(Z|[+-]\d{2}:\d{2})$/i.test(v)) return null;
  const ms = Date.parse(v);
  const tl = zoneTimeline(zone);
  if (!Number.isFinite(ms) || !tl) return null;
  const local = tl.wallAt(ms);
  if (allDay) return { kind: "date", date: formatDate(Math.round(local / DAY_MS)) };
  return { kind: "zoned", local: formatLocal(local), zone };
}

function personOf(p: unknown): Person | null {
  if (!isObject(p) || !isObject(p.emailAddress)) return null;
  const email = text(p.emailAddress.address)?.toLowerCase() ?? null;
  const name = text(p.emailAddress.name);
  return email || name ? { email, name } : null;
}

function attendeeOf(a: GraphAttendee): Attendee | null {
  const p = personOf(a);
  if (!p) return null;
  const response = isObject(a.status) && typeof a.status.response === "string" ? a.status.response : "none";
  return { ...p, answer: ANSWER_IN[response] ?? (response === "none" ? "needs-action" : "unknown"), role: ROLE_IN[a.type ?? ""] ?? "unknown", rsvp: false };
}

/** The user's own answer to an event they're a guest of; null when they organize it or Graph says nothing. */
export function graphMyAnswer(g: GraphEvent): AttendeeAnswer | null {
  if (g.isOrganizer === true || !isObject(g.responseStatus)) return null;
  const r = g.responseStatus.response;
  return typeof r === "string" && r !== "none" && r !== "organizer" ? (ANSWER_IN[r] ?? "unknown") : null;
}

const ENTITIES: Readonly<Record<string, string>> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

/** An HTML body's words, line by line (blocks and breaks as new lines): what the notes show, never markup. */
export function htmlText(html: string): string {
  return html
    .replace(/<(script|style|head)\b[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<br\s*\/?>|<\/(p|div|li|tr|h[1-6])\s*>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (all, e: string) => {
      if (e[0] === "#") {
        const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return Number.isInteger(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
      }
      return ENTITIES[e.toLowerCase()] ?? all;
    })
    .replace(/[ \t\r\f\v]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function notesOf(body: unknown): string | null {
  if (!isObject(body) || typeof body.content !== "string") return null;
  return text(body.contentType === "html" ? htmlText(body.content) : body.content.trim());
}

// ——— recurrence ———

const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"] as const;
const BYDAY = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"] as const;
const INDEX: Readonly<Record<string, number>> = { first: 1, second: 2, third: 3, fourth: 4, last: -1 };
const INDEX_OUT: Readonly<Record<number, string>> = { 1: "first", 2: "second", 3: "third", 4: "fourth", [-1]: "last" };

const weekdayOfName = (d: unknown): Weekday | null => {
  const i = typeof d === "string" ? DAYS.indexOf(d.toLowerCase() as (typeof DAYS)[number]) : -1;
  return i < 0 ? null : (i as Weekday);
};

const pad = (n: number) => String(n).padStart(2, "0");

/**
 * A series' pattern and range as an RRULE (RFC 5545), on the series' first start. Null when Graph names something Terno
 * can't state (a pattern type it doesn't know, a weekly series with no days): such a series is shown as Graph expands it.
 * An `endDate` range ends on that day inclusive (in the range's zone, else the series'); UNTIL is its last instant in UTC
 * for a timed series, the date itself for an all-day one.
 */
export function rruleFromGraph(r: unknown, start: EventTime): string | null {
  if (!isObject(r) || !isObject(r.pattern) || !isObject(r.range)) return null;
  const p = r.pattern as GraphPattern, range = r.range as GraphRange;
  const interval = typeof p.interval === "number" && Number.isSafeInteger(p.interval) && p.interval >= 1 ? p.interval : null;
  if (interval === null) return null;
  const days = Array.isArray(p.daysOfWeek) ? p.daysOfWeek.map(weekdayOfName) : [];
  if (days.includes(null)) return null;
  const byDay = (days as Weekday[]).map((d) => BYDAY[d]).join(",");
  const index = INDEX[p.index ?? "first"];
  const month = typeof p.month === "number" && p.month >= 1 && p.month <= 12 ? p.month : null;
  const dayOfMonth = typeof p.dayOfMonth === "number" && p.dayOfMonth >= 1 && p.dayOfMonth <= 31 ? p.dayOfMonth : null;
  const parts: string[] = [];
  switch (p.type) {
  case "daily":
    parts.push("FREQ=DAILY");
    break;
  case "weekly": {
    if (!byDay) return null;
    const wkst = weekdayOfName(p.firstDayOfWeek ?? "sunday");
    parts.push("FREQ=WEEKLY", `BYDAY=${byDay}`, `WKST=${BYDAY[wkst ?? 0]}`);
    break;
  }
  case "absoluteMonthly":
    if (dayOfMonth === null) return null;
    parts.push("FREQ=MONTHLY", `BYMONTHDAY=${dayOfMonth}`);
    break;
  case "relativeMonthly":
    if (!byDay || index === undefined) return null;
    parts.push("FREQ=MONTHLY", `BYDAY=${byDay}`, `BYSETPOS=${index}`);
    break;
  case "absoluteYearly":
    if (dayOfMonth === null || month === null) return null;
    parts.push("FREQ=YEARLY", `BYMONTH=${month}`, `BYMONTHDAY=${dayOfMonth}`);
    break;
  case "relativeYearly":
    if (!byDay || index === undefined || month === null) return null;
    parts.push("FREQ=YEARLY", `BYMONTH=${month}`, `BYDAY=${byDay}`, `BYSETPOS=${index}`);
    break;
  default:
    return null;
  }
  if (interval > 1) parts.splice(1, 0, `INTERVAL=${interval}`);
  switch (range.type) {
  case "noEnd":
    break;
  case "numbered":
    if (typeof range.numberOfOccurrences !== "number" || !Number.isSafeInteger(range.numberOfOccurrences) || range.numberOfOccurrences < 1) return null;
    parts.push(`COUNT=${range.numberOfOccurrences}`);
    break;
  case "endDate": {
    const days = typeof range.endDate === "string" ? parseDate(range.endDate) : null;
    if (days === null) return null;
    const c = civilOf(days);
    const date = `${String(c.year).padStart(4, "0")}${pad(c.month)}${pad(c.day)}`;
    if (start.kind === "date") {
      parts.push(`UNTIL=${date}`);
      break;
    }
    const zone = (typeof range.recurrenceTimeZone === "string" && resolveZone(range.recurrenceTimeZone)) || (start.kind === "zoned" ? start.zone : "UTC");
    const tl = zoneTimeline(zone);
    if (!tl) return null;
    // the last instant of that day on the range's clock
    const last = tl.instantOf((days + 1) * DAY_MS) - 1000;
    const u = civilOf(Math.floor(last / DAY_MS));
    const s = Math.floor((last - Math.floor(last / DAY_MS) * DAY_MS) / 1000);
    parts.push(`UNTIL=${String(u.year).padStart(4, "0")}${pad(u.month)}${pad(u.day)}T${pad(Math.floor(s / 3600))}${pad(Math.floor(s / 60) % 60)}${pad(s % 60)}Z`);
    break;
  }
  default:
    return null;
  }
  return parts.join(";");
}

/** The calendar day a time starts on, on its own clock. */
function startDay(t: EventTime): number | null {
  if (t.kind === "date") return parseDate(t.date);
  const wall = parseLocal(t.local);
  return wall === null ? null : Math.floor(wall / DAY_MS);
}

/**
 * A model rule as Graph's patternedRecurrence, starting on the series' first day; null when Graph has no way to say it
 * (hourly, several BYSETPOS, a BYMONTHDAY list, RDATE or EXDATE, an UNTIL at a time Graph can't end on). Such a series
 * isn't written to Outlook as a rule.
 */
export function recurrenceToGraph(r: Recurrence, start: EventTime, zone: string): GraphRecurrence | null {
  if (!r.rrule || r.rdates.length || r.exdates.length) return null;
  const rule = parseRule(r.rrule);
  const first = startDay(start);
  if ("reason" in rule || first === null) return null;
  if (rule.bySecond || rule.byMinute || rule.byHour || rule.byYearDay || rule.byWeekNo) return null;
  const days = rule.byDay ?? [];
  const nth = [...new Set(days.map((d) => d.n))];
  const setPos = rule.bySetPos;
  const weekdays = days.map((d) => DAYS[d.weekday]);
  const pattern: GraphPattern = { interval: rule.interval };
  const one = <T>(list: readonly T[] | null): T | null => (list && list.length === 1 ? list[0]! : null);
  const civil = civilOf(first);
  switch (rule.freq) {
  case "DAILY":
    if (days.length || rule.byMonthDay || rule.byMonth || setPos) return null;
    pattern.type = "daily";
    break;
  case "WEEKLY":
    if (rule.byMonthDay || rule.byMonth || setPos || nth.some((n) => n !== 0)) return null;
    pattern.type = "weekly";
    pattern.daysOfWeek = days.length ? weekdays : [DAYS[weekdayOf(first)]];
    pattern.firstDayOfWeek = DAYS[rule.wkst];
    break;
  case "MONTHLY":
  case "YEARLY": {
    const yearly = rule.freq === "YEARLY";
    const month = yearly ? (rule.byMonth ? one(rule.byMonth) : civil.month) : null;
    if ((yearly && month === null) || (!yearly && rule.byMonth)) return null;
    if (days.length) {
      // the nth weekday: `BYDAY=2TU`, or `BYDAY=TU;BYSETPOS=2` (a list of days: the nth of any of them)
      const index = nth.length === 1 && nth[0] !== 0 && !setPos && days.length === 1 ? nth[0]! : nth.length === 1 && nth[0] === 0 ? one(setPos) : null;
      if (index === null || !INDEX_OUT[index] || rule.byMonthDay) return null;
      pattern.type = yearly ? "relativeYearly" : "relativeMonthly";
      pattern.daysOfWeek = weekdays;
      pattern.index = INDEX_OUT[index];
    } else {
      const day = rule.byMonthDay ? one(rule.byMonthDay) : civil.day;
      if (day === null || day < 1 || setPos) return null;
      pattern.type = yearly ? "absoluteYearly" : "absoluteMonthly";
      pattern.dayOfMonth = day;
    }
    if (month !== null) pattern.month = month;
    break;
  }
  default:
    return null;
  }
  const range: GraphRange = { type: "noEnd", startDate: formatDate(first), recurrenceTimeZone: windowsFromIana(zone) ?? "UTC" };
  if (rule.count !== null) {
    range.type = "numbered";
    range.numberOfOccurrences = rule.count;
  } else if (rule.until) {
    const u = rule.until;
    let day: number | null = null;
    if (u.kind === "date") day = u.days;
    else if (u.kind === "wall") day = Math.floor(u.wall / DAY_MS);
    else {
      const tl = zoneTimeline(zone);
      day = tl ? Math.floor(tl.wallAt(u.ms) / DAY_MS) : null;
    }
    if (day === null || day < first) return null;
    range.type = "endDate";
    range.endDate = formatDate(day);
  }
  return { pattern, range };
}

// ——— events ———

export interface GraphEventContext {
  calendarId: string;
}

/**
 * One event resource as the model's event; null when it isn't one Terno can hold (no id, no start). Its id and series:
 * - a single event is its `iCalUId` (the one an invitation carries);
 * - an occurrence or exception is its series' (`seriesMasterId`), at its original start (`originalStart`);
 * - a series' master is its own id, so it and its occurrences share one.
 * A deletion read from a delta (`@removed`) has its id alone, and is no event here: the sync removes it by id.
 */
export function eventFromGraph(g: GraphEvent, o: GraphEventContext): CalendarEvent | null {
  if (!isObject(g) || typeof g.id !== "string" || !g.id || g["@removed"] !== undefined) return null;
  const allDay = g.isAllDay === true;
  const startZone = graphZone(g.originalStartTimeZone);
  const endZone = typeof g.originalEndTimeZone === "string" ? graphZone(g.originalEndTimeZone) : startZone;
  const start = timeFromGraph(g.start, startZone, allDay);
  if (!start) return null;
  const end = timeFromGraph(g.end, endZone, allDay) ?? start;
  const inSeries = g.type === "occurrence" || g.type === "exception";
  const series = inSeries ? text(g.seriesMasterId) : null;
  const recurrenceId = inSeries ? originalOf(g.originalStart, startZone, allDay) : null;
  if (inSeries && (!series || !recurrenceId)) return null;
  const uid = series ?? (g.type === "seriesMaster" ? g.id : (text(g.iCalUId) ?? g.id));
  const rrule = g.type === "seriesMaster" ? rruleFromGraph(g.recurrence, start) : null;
  const recurrence: Recurrence | null = rrule ? recurrenceOf([`RRULE:${rrule}`]) : null;
  const minutes = g.reminderMinutesBeforeStart;
  const alerts: Alert[] = g.isReminderOn === true && typeof minutes === "number" && Number.isSafeInteger(minutes) ? [{ action: "display", minutesBefore: minutes }] : [];
  const updated = typeof g.lastModifiedDateTime === "string" ? Date.parse(g.lastModifiedDateTime) : NaN;
  const key = recurrenceId ? occurrenceKey(recurrenceId) : null;
  if (recurrenceId && !key) return null;
  return {
    id: key ? `${uid}#${key}` : uid,
    calendarId: o.calendarId,
    uid,
    recurrenceId,
    start,
    end,
    recurrence,
    status: g.isCancelled === true ? "cancelled" : "confirmed",
    busy: g.showAs !== "free",
    title: typeof g.subject === "string" ? g.subject : "",
    location: isObject(g.location) ? text(g.location.displayName) : null,
    description: notesOf(g.body),
    organizer: personOf(g.organizer),
    attendees: (Array.isArray(g.attendees) ? g.attendees : []).flatMap((a) => (isObject(a) ? [attendeeOf(a)].filter((x): x is Attendee => x !== null) : [])),
    alerts,
    sequence: 0,
    stampMs: Number.isFinite(updated) ? updated : null,
    remoteId: g.id,
    etag: text(g.changeKey),
    extra: Object.fromEntries(Object.entries(g).filter(([k]) => !MODELLED.has(k))),
  };
}

/** A model time as Graph takes it: the wall clock in a Windows zone Graph knows, else the instant in UTC; a day at midnight. */
export function timeToGraph(t: EventTime, zone: string): GraphTime {
  if (t.kind === "date") return { dateTime: `${t.date}T00:00:00`, timeZone: windowsFromIana(zone) ?? "UTC" };
  const local = t.local.length === 16 ? `${t.local}:00` : t.local;
  const own = t.kind === "zoned" ? t.zone : zone;
  const windows = windowsFromIana(own);
  if (windows) return { dateTime: local, timeZone: windows };
  const tl = zoneTimeline(own), wall = parseLocal(local);
  return { dateTime: tl && wall !== null ? formatLocal(tl.instantOf(wall)) : local, timeZone: "UTC" };
}

/**
 * A model event as the body of a create or update: what Terno models, over the Graph fields it kept (`extra`). The notes
 * are sent as text only when they changed (an HTML body left alone keeps its formatting). Attendees go whole; the
 * organizer is Graph's to set. A series' rule Graph can't state is left out (`recurrence` null means "not a series").
 */
export function eventToGraph(e: CalendarEvent, calendarZone: string | null): GraphEvent {
  const zone = calendarZone ?? (e.start.kind === "zoned" ? e.start.zone : "UTC");
  const kept = isObject(e.extra.body) ? e.extra.body : null;
  const alert = e.alerts.find((a) => a.action === "display" && a.minutesBefore >= 0);
  const recurrence = e.recurrence && !e.recurrenceId ? recurrenceToGraph(e.recurrence, e.start, e.start.kind === "zoned" ? e.start.zone : zone) : null;
  return {
    ...e.extra,
    subject: e.title,
    body: kept && notesOf(kept) === e.description ? kept : { contentType: "text", content: e.description ?? "" },
    location: { displayName: e.location ?? "" },
    start: timeToGraph(e.start, zone),
    end: timeToGraph(e.end, e.end.kind === "zoned" ? e.end.zone : zone),
    isAllDay: e.start.kind === "date",
    ...(recurrence && { recurrence }),
    showAs: e.busy ? "busy" : "free",
    attendees: e.attendees.flatMap((a) => (a.email ? [{ emailAddress: { address: a.email, ...(a.name ? { name: a.name } : {}) }, type: a.role === "optional" ? "optional" : a.role === "non-participant" ? "resource" : "required", ...(ANSWER_OUT[a.answer] ? { status: { response: ANSWER_OUT[a.answer] } } : {}) }] : [])),
    isReminderOn: alert !== undefined,
    ...(alert && { reminderMinutesBeforeStart: alert.minutesBefore }),
  };
}

// ——— calendars ———

/** The calendar resource, as far as Terno reads it. */
export interface GraphCalendarEntry {
  id?: string;
  name?: string;
  isDefaultCalendar?: boolean;
  canEdit?: boolean;
  canShare?: boolean;
  owner?: { name?: string; address?: string };
  [field: string]: unknown;
}

/**
 * A calendar as the model's. Graph keeps no zone on a calendar and no "shown" mark: the account's default calendar and
 * the ones it owns are shown, others (shared with it) wait until the user shows them, so nothing is read for them before.
 */
export function calendarFromGraph(c: GraphCalendarEntry, o: { accountId: number; accountEmail: string; position: number }): Omit<Calendar, "id"> | null {
  if (!isObject(c) || typeof c.id !== "string" || !c.id) return null;
  const owner = isObject(c.owner) && typeof c.owner.address === "string" ? c.owner.address.toLowerCase() : null;
  const mine = owner !== null && owner === o.accountEmail.toLowerCase();
  const primary = c.isDefaultCalendar === true;
  const access: CalendarAccess = mine ? "owner" : c.canEdit === true ? "writer" : c.canEdit === false ? "reader" : "unknown";
  return { source: "graph", accountId: o.accountId, remoteId: c.id, name: text(c.name) ?? c.id, color: null, zone: null, access, primary, visible: primary || mine, position: o.position };
}
