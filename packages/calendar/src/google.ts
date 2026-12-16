// Plan 475 stage 2: Google Calendar's resources (API v3) as the model holds them, and back. Pure: no fetch, no store.
// What Google documents is all this reads (https://developers.google.com/workspace/calendar/api/v3/reference/events and
// .../calendarList): a field it doesn't know is kept in `extra`, so an edit sends it back untouched. Times keep the zone
// Google names (`timeZone`); one without a zone is read in the calendar's. An override is an event with
// `recurringEventId` and `originalStartTime` (its occurrence's original start), a cancelled one an occurrence taken out.

import { recurrenceOf } from "./ical-read";
import type { Alert, Attendee, AttendeeAnswer, Calendar, CalendarAccess, CalendarEvent, EventStatus, EventTime, Person, Recurrence } from "./model";
import { occurrenceKey } from "./recurrence";
import { formatLocal, parseDate, parseLocal } from "./wall";
import { zoneTimeline } from "./zone-time";
import { resolveZone } from "./zones";

/** `start`, `end` and `originalStartTime`: a whole day, or a time (RFC 3339) with the zone it's written in. */
export interface GoogleTime {
  date?: string;
  dateTime?: string;
  timeZone?: string;
}

interface GooglePerson {
  email?: string;
  displayName?: string;
  self?: boolean;
}

interface GoogleAttendee extends GooglePerson {
  organizer?: boolean;
  resource?: boolean;
  optional?: boolean;
  responseStatus?: string;
}

interface GoogleReminder {
  method?: string;
  minutes?: number;
}

/** The Events resource, as far as Terno reads it; everything else rides in `extra`. */
export interface GoogleEvent {
  id?: string;
  iCalUID?: string;
  etag?: string;
  status?: string;
  summary?: string;
  description?: string;
  location?: string;
  start?: GoogleTime;
  end?: GoogleTime;
  endTimeUnspecified?: boolean;
  recurrence?: string[];
  recurringEventId?: string;
  originalStartTime?: GoogleTime;
  transparency?: string;
  organizer?: GooglePerson;
  attendees?: GoogleAttendee[];
  reminders?: { useDefault?: boolean; overrides?: GoogleReminder[] };
  sequence?: number;
  updated?: string;
  [field: string]: unknown;
}

/** The fields this module reads or writes: the rest of an event is Google's, kept as it was. */
const MODELLED = new Set(["id", "iCalUID", "etag", "status", "summary", "description", "location", "start", "end", "recurrence", "recurringEventId", "originalStartTime", "transparency", "organizer", "attendees", "reminders", "sequence", "updated", "kind", "created", "htmlLink", "creator"]);

const STATUS: Readonly<Record<string, EventStatus>> = { confirmed: "confirmed", tentative: "tentative", cancelled: "cancelled" };
const ANSWER_IN: Readonly<Record<string, AttendeeAnswer>> = { needsAction: "needs-action", accepted: "accepted", tentative: "tentative", declined: "declined" };
const ANSWER_OUT: Readonly<Partial<Record<AttendeeAnswer, string>>> = { "needs-action": "needsAction", accepted: "accepted", tentative: "tentative", declined: "declined" };
/** Google allows at most five reminder overrides on an event. */
export const GOOGLE_REMINDERS_MAX = 5;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);

/** A time as Google writes it, as the model keeps it: a date, or the wall clock in its zone (else the calendar's, else UTC). */
export function timeFromGoogle(t: unknown, calendarZone: string | null): EventTime | null {
  if (!isObject(t)) return null;
  if (typeof t.date === "string") return parseDate(t.date) !== null ? { kind: "date", date: t.date } : null;
  if (typeof t.dateTime !== "string") return null;
  const ms = Date.parse(t.dateTime);
  if (!Number.isFinite(ms) || !/(Z|[+-]\d{2}:\d{2})$/i.test(t.dateTime)) {
    // a time without an offset is valid only beside its zone (the API's rule): read it on that zone's clock
    const zone = (typeof t.timeZone === "string" && resolveZone(t.timeZone)) || null;
    const local = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(t.dateTime) ? t.dateTime : null;
    return zone && local && parseLocal(local) !== null ? { kind: "zoned", local, zone } : null;
  }
  const zone = (typeof t.timeZone === "string" && resolveZone(t.timeZone)) || (calendarZone && resolveZone(calendarZone)) || "UTC";
  const tl = zoneTimeline(zone);
  if (!tl) return null;
  return { kind: "zoned", local: formatLocal(tl.wallAt(ms)), zone };
}

/** A model time as Google takes it: a date, or the wall clock with its zone named (a floating time in the calendar's). */
export function timeToGoogle(t: EventTime, calendarZone: string | null): GoogleTime {
  if (t.kind === "date") return { date: t.date };
  const zone = t.kind === "zoned" ? t.zone : (calendarZone ?? "UTC");
  return { dateTime: t.local.length === 16 ? `${t.local}:00` : t.local, timeZone: zone };
}

function personOf(p: unknown): Person | null {
  if (!isObject(p)) return null;
  const email = text(p.email)?.toLowerCase() ?? null;
  return email || text(p.displayName) ? { email, name: text(p.displayName) } : null;
}

function attendeeOf(a: GoogleAttendee): Attendee | null {
  const p = personOf(a);
  if (!p) return null;
  return {
    ...p,
    answer: ANSWER_IN[a.responseStatus ?? "needsAction"] ?? "unknown",
    role: a.resource ? "non-participant" : a.organizer ? "chair" : a.optional ? "optional" : "required",
    rsvp: false,
  };
}

function alertsOf(r: GoogleEvent["reminders"], defaults: readonly GoogleReminder[]): Alert[] {
  const list = r?.useDefault === false ? (r.overrides ?? []) : r?.useDefault === true || !r ? defaults : (r.overrides ?? []);
  return list.flatMap((x): Alert[] => (typeof x.minutes === "number" && Number.isSafeInteger(x.minutes) ? [{ action: x.method === "email" ? "email" : x.method === "popup" ? "display" : "unknown", minutesBefore: x.minutes }] : []));
}

/** The user's own answer on an event Google shows them as a guest of (`self`), or null when they aren't one. */
export function selfAnswer(g: GoogleEvent): AttendeeAnswer | null {
  const me = Array.isArray(g.attendees) ? g.attendees.find((a) => isObject(a) && a.self === true) : undefined;
  return me ? (ANSWER_IN[me.responseStatus ?? "needsAction"] ?? "unknown") : null;
}

/**
 * One Events resource as the model's event; null when it isn't one Terno can hold (no id, no start). A cancelled one
 * read from a sync is a deletion (a single event or series gone, or an occurrence taken out): its times may be missing,
 * so it's read as far as it goes, with `status: "cancelled"`.
 */
export function eventFromGoogle(g: GoogleEvent, o: { calendarId: string; calendarZone: string | null; defaultReminders?: readonly GoogleReminder[] }): CalendarEvent | null {
  if (!isObject(g) || typeof g.id !== "string" || !g.id) return null;
  const uid = text(g.iCalUID) ?? g.id;
  const recurrenceId = g.recurringEventId ? timeFromGoogle(g.originalStartTime, o.calendarZone) : null;
  if (g.recurringEventId && !recurrenceId) return null;
  const start = timeFromGoogle(g.start, o.calendarZone) ?? recurrenceId;
  if (!start) return null;
  // (an end left out is the start: Google's `endTimeUnspecified` events)
  const end = timeFromGoogle(g.end, o.calendarZone) ?? start;
  const recurrence: Recurrence | null = !recurrenceId && Array.isArray(g.recurrence) ? recurrenceOf(g.recurrence) : null;
  const extra = Object.fromEntries(Object.entries(g).filter(([k]) => !MODELLED.has(k)));
  const updated = typeof g.updated === "string" ? Date.parse(g.updated) : NaN;
  return {
    id: recurrenceId ? `${uid}#${occurrenceKey(recurrenceId)}` : uid,
    calendarId: o.calendarId,
    uid,
    recurrenceId,
    start,
    end,
    recurrence,
    status: STATUS[g.status ?? "confirmed"] ?? "unknown",
    busy: g.transparency !== "transparent",
    title: g.summary ?? "",
    location: text(g.location),
    description: text(g.description),
    organizer: personOf(g.organizer),
    attendees: (Array.isArray(g.attendees) ? g.attendees : []).flatMap((a) => (isObject(a) ? [attendeeOf(a)].filter((x): x is Attendee => x !== null) : [])),
    alerts: alertsOf(g.reminders, o.defaultReminders ?? []),
    sequence: typeof g.sequence === "number" && Number.isSafeInteger(g.sequence) ? g.sequence : 0,
    stampMs: Number.isFinite(updated) ? updated : null,
    remoteId: g.id,
    etag: text(g.etag),
    extra,
  };
}

const compact = (local: string) => local.replace(/[-:]/g, "").slice(0, 15);

/** One RDATE or EXDATE value as its own iCalendar line. */
function dateLine(name: "RDATE" | "EXDATE", t: EventTime): string {
  if (t.kind === "date") return `${name};VALUE=DATE:${t.date.replace(/-/g, "")}`;
  if (t.kind === "floating") return `${name}:${compact(t.local)}`;
  return t.zone === "UTC" ? `${name}:${compact(t.local)}Z` : `${name};TZID=${t.zone}:${compact(t.local)}`;
}

/** A model rule as Google's `recurrence` lines. */
export function recurrenceToGoogle(r: Recurrence): string[] {
  return [...(r.rrule ? [`RRULE:${r.rrule}`] : []), ...r.rdates.map((t) => dateLine("RDATE", t)), ...r.exdates.map((t) => dateLine("EXDATE", t))];
}

/**
 * A model event as the body of an insert, update or patch: what Terno models, over the Google fields it kept (`extra`)
 * so nothing Terno doesn't show is lost. Attendees are sent whole (a patch replaces arrays); the organizer is Google's to
 * set. An override's body is the occurrence's own (its series and original start are named by the instance's id).
 */
export function eventToGoogle(e: CalendarEvent, calendarZone: string | null): GoogleEvent {
  const reminders = e.alerts.filter((a) => a.action === "display" || a.action === "email").slice(0, GOOGLE_REMINDERS_MAX);
  return {
    ...e.extra,
    ...(e.remoteId ? {} : { iCalUID: e.uid }),
    summary: e.title,
    description: e.description ?? "",
    location: e.location ?? "",
    start: timeToGoogle(e.start, calendarZone),
    end: timeToGoogle(e.end, calendarZone),
    ...(e.recurrence && !e.recurrenceId ? { recurrence: recurrenceToGoogle(e.recurrence) } : {}),
    ...(e.status !== "unknown" ? { status: e.status } : {}),
    transparency: e.busy ? "opaque" : "transparent",
    attendees: e.attendees.flatMap((a) => (a.email ? [{ email: a.email, ...(a.name ? { displayName: a.name } : {}), ...(a.role === "optional" ? { optional: true } : {}), ...(ANSWER_OUT[a.answer] ? { responseStatus: ANSWER_OUT[a.answer] } : {}) }] : [])),
    reminders: { useDefault: false, overrides: reminders.map((a) => ({ method: a.action === "email" ? "email" : "popup", minutes: a.minutesBefore })) },
    sequence: e.sequence,
  };
}

/**
 * An event id Terno chooses for an insert, so a retry never makes it twice (the API takes a client id: 5–1024 characters
 * of base32hex, a–v and 0–9). A UUID's hex digits are base32hex already.
 */
export function googleEventId(uuid: string): string | null {
  const id = uuid.toLowerCase().replace(/-/g, "");
  return /^[0-9a-v]{5,1024}$/.test(id) ? id : null;
}

/** A CalendarList entry, as the model's calendar (with its default reminders, which `useDefault` events use). */
export interface GoogleCalendarEntry {
  id?: string;
  summary?: string;
  summaryOverride?: string;
  timeZone?: string;
  accessRole?: string;
  primary?: boolean;
  hidden?: boolean;
  selected?: boolean;
  deleted?: boolean;
  defaultReminders?: GoogleReminder[];
  [field: string]: unknown;
}

const ACCESS: Readonly<Record<string, CalendarAccess>> = { owner: "owner", writer: "writer", reader: "reader", freeBusyReader: "freeBusy" };

export function calendarFromGoogle(c: GoogleCalendarEntry, o: { accountId: number; position: number }): (Omit<Calendar, "id"> & { defaultReminders: GoogleReminder[] }) | null {
  if (!isObject(c) || typeof c.id !== "string" || !c.id || c.deleted === true) return null;
  const zone = typeof c.timeZone === "string" ? resolveZone(c.timeZone) : null;
  return {
    source: "google",
    accountId: o.accountId,
    remoteId: c.id,
    name: text(c.summaryOverride) ?? text(c.summary) ?? c.id,
    color: null,
    zone,
    access: ACCESS[c.accessRole ?? ""] ?? "unknown",
    primary: c.primary === true,
    // shown as Google shows it: only one checked (`selected`, false when left out) and not hidden from the list
    visible: c.hidden !== true && c.selected === true,
    position: o.position,
    defaultReminders: Array.isArray(c.defaultReminders) ? c.defaultReminders.filter(isObject) : [],
  };
}
