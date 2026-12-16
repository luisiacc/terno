// Plan 475: the calendar's domain, as the store, the backend and both clients hold it. Times keep what was written (a
// wall time in its zone, a floating time, a date); instants are derived. Descriptive values a provider may grow (a
// status, an answer, a role) are read as "unknown" when Terno doesn't know them (plan 267): a new value is a code change,
// never a refused event. Structure (ids, times, the shape of a series) is checked strictly: a value that isn't one is null.

import { parseDate, parseLocal } from "./wall";
import { isValidZone } from "./zones";

/** Where a calendar lives. Behaviour hangs on it, so an unknown source is refused, not read as unknown. */
export type CalendarSource = "local" | "google" | "graph";
export const CALENDAR_SOURCES: readonly CalendarSource[] = ["local", "google", "graph"];

export type CalendarAccess = "owner" | "writer" | "reader" | "freeBusy" | "unknown";

export interface Calendar {
  id: string;
  source: CalendarSource;
  /** the account it belongs to; the Terno calendar of an IMAP account is `local` with its account set */
  accountId: number | null;
  /** the provider's id, null for a local calendar */
  remoteId: string | null;
  name: string;
  /** a palette token's name, never a raw color */
  color: string | null;
  /** IANA zone new events default to */
  zone: string | null;
  access: CalendarAccess;
  primary: boolean;
  visible: boolean;
  position: number;
}

/**
 * When something happens, as written.
 * - `zoned`: a wall time in an IANA zone (`zone: "UTC"` for a UTC time)
 * - `floating`: the same clock time wherever the viewer is (RFC 5545 §3.3.5 form 1)
 * - `date`: a whole day; an event's end date is exclusive
 */
export type EventTime =
  | { kind: "zoned"; local: string; zone: string }
  | { kind: "floating"; local: string }
  | { kind: "date"; date: string };

export type EventStatus = "confirmed" | "tentative" | "cancelled" | "unknown";
export type AttendeeAnswer = "needs-action" | "accepted" | "tentative" | "declined" | "delegated" | "unknown";
export type AttendeeRole = "chair" | "required" | "optional" | "non-participant" | "unknown";
export type AlertAction = "display" | "audio" | "email" | "unknown";

export interface Person {
  /** lower case; null for an address that isn't an email (a `urn:`, a `sip:`) */
  email: string | null;
  name: string | null;
}

export interface Attendee extends Person {
  answer: AttendeeAnswer;
  role: AttendeeRole;
  rsvp: boolean;
}

export interface Alert {
  action: AlertAction;
  /** minutes before the start (negative: after it) */
  minutesBefore: number;
}

/** A series' rule, as RFC 5545 states it: the RRULE value (`FREQ=WEEKLY;BYDAY=MO`), added dates and excluded ones. */
export interface Recurrence {
  rrule: string | null;
  rdates: EventTime[];
  exdates: EventTime[];
}

/**
 * One event row: a single event, a series' master (with `recurrence`), or an override of one occurrence (with
 * `recurrenceId`, the occurrence's original start; `status: "cancelled"` for one taken out of the series).
 */
export interface CalendarEvent {
  id: string;
  calendarId: string;
  uid: string;
  recurrenceId: EventTime | null;
  start: EventTime;
  /** exclusive; same kind as `start` (a date ends on the day after its last) */
  end: EventTime;
  recurrence: Recurrence | null;
  status: EventStatus;
  /** shows as busy (TRANSP:OPAQUE) */
  busy: boolean;
  title: string;
  location: string | null;
  description: string | null;
  organizer: Person | null;
  attendees: Attendee[];
  alerts: Alert[];
  sequence: number;
  /** DTSTAMP, or the provider's last change */
  stampMs: number | null;
  remoteId: string | null;
  etag: string | null;
  /** provider fields Terno doesn't model, kept to send back on edit */
  extra: Readonly<Record<string, unknown>>;
}

export type EventShape = "single" | "master" | "override";

export function eventShape(e: Pick<CalendarEvent, "recurrenceId" | "recurrence">): EventShape {
  return e.recurrenceId ? "override" : e.recurrence ? "master" : "single";
}

/** One occurrence as the grid paints it: instants, half-open. */
export interface Instance {
  /** the event whose details it shows: the override's id for a changed occurrence, else the series' or single event's */
  eventId: string;
  /** which occurrence of its series (`occurrenceKey`); a single event's own start */
  occurrenceKey: string;
  startMs: number;
  endMs: number;
  allDay: boolean;
  /** spans more than 24 hours: the store keeps these apart so a range read stays bounded (plan 475, Codex #10) */
  long: boolean;
}

export const LONG_MS = 24 * 3_600_000;

export function isLong(startMs: number, endMs: number): boolean {
  return endMs - startMs > LONG_MS;
}

// ——— values read from storage or a provider ———

const pick = <T extends string>(known: readonly T[], v: unknown, fallback: T): T => (typeof v === "string" && (known as readonly string[]).includes(v) ? (v as T) : fallback);

export const eventStatusOf = (v: unknown): EventStatus => pick(["confirmed", "tentative", "cancelled"], v, "unknown");
export const attendeeAnswerOf = (v: unknown): AttendeeAnswer => pick(["needs-action", "accepted", "tentative", "declined", "delegated"], v, "unknown");
export const attendeeRoleOf = (v: unknown): AttendeeRole => pick(["chair", "required", "optional", "non-participant"], v, "unknown");
export const alertActionOf = (v: unknown): AlertAction => pick(["display", "audio", "email"], v, "unknown");
export const calendarAccessOf = (v: unknown): CalendarAccess => pick(["owner", "writer", "reader", "freeBusy"], v, "unknown");

export function calendarSourceOf(v: unknown): CalendarSource | null {
  return typeof v === "string" && (CALENDAR_SOURCES as readonly string[]).includes(v) ? (v as CalendarSource) : null;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === "string" ? v : null);
const strOrNull = (v: unknown): string | null | undefined => (v === null || v === undefined ? null : typeof v === "string" ? v : undefined);
const int = (v: unknown): number | null => (typeof v === "number" && Number.isSafeInteger(v) ? v : null);

/** An EventTime, checked: a real wall time or date, and a zone the runtime knows. */
export function readEventTime(v: unknown): EventTime | null {
  if (!isObject(v)) return null;
  if (v.kind === "date") return typeof v.date === "string" && parseDate(v.date) !== null ? { kind: "date", date: v.date } : null;
  if (typeof v.local !== "string" || parseLocal(v.local) === null) return null;
  if (v.kind === "floating") return { kind: "floating", local: v.local };
  if (v.kind === "zoned" && typeof v.zone === "string" && isValidZone(v.zone)) return { kind: "zoned", local: v.local, zone: v.zone };
  return null;
}

function readPerson(v: unknown): Person | null {
  if (!isObject(v)) return null;
  const email = strOrNull(v.email);
  const name = strOrNull(v.name);
  return email === undefined || name === undefined ? null : { email: email?.toLowerCase() ?? null, name };
}

function readAttendee(v: unknown): Attendee | null {
  const p = readPerson(v);
  if (!p || !isObject(v)) return null;
  return { ...p, answer: attendeeAnswerOf(v.answer), role: attendeeRoleOf(v.role), rsvp: v.rsvp === true };
}

function readAlert(v: unknown): Alert | null {
  if (!isObject(v)) return null;
  const minutes = int(v.minutesBefore);
  return minutes === null ? null : { action: alertActionOf(v.action), minutesBefore: minutes };
}

function readRecurrence(v: unknown): Recurrence | null | undefined {
  if (v === null || v === undefined) return null;
  if (!isObject(v)) return undefined;
  const rrule = strOrNull(v.rrule);
  if (rrule === undefined || !Array.isArray(v.rdates) || !Array.isArray(v.exdates)) return undefined;
  const rdates = v.rdates.map(readEventTime);
  const exdates = v.exdates.map(readEventTime);
  if (rdates.includes(null) || exdates.includes(null)) return undefined;
  return { rrule, rdates: rdates as EventTime[], exdates: exdates as EventTime[] };
}

/** Whether an end can follow a start: the same kind (a date with a date, a time with a time). */
export function sameKind(a: EventTime, b: EventTime): boolean {
  return (a.kind === "date") === (b.kind === "date");
}

/**
 * An event read back from storage or sync: null when its structure is broken (no id, an impossible time, an end of
 * another kind than its start); descriptive values it doesn't know are "unknown", attendees or alerts it can't read are
 * left out.
 */
export function readEvent(v: unknown): CalendarEvent | null {
  if (!isObject(v)) return null;
  const id = str(v.id);
  const calendarId = str(v.calendarId);
  const uid = str(v.uid);
  const title = str(v.title);
  const start = readEventTime(v.start);
  const end = readEventTime(v.end);
  const recurrenceId = v.recurrenceId === null || v.recurrenceId === undefined ? null : readEventTime(v.recurrenceId);
  const recurrence = readRecurrence(v.recurrence);
  const location = strOrNull(v.location);
  const description = strOrNull(v.description);
  const remoteId = strOrNull(v.remoteId);
  const etag = strOrNull(v.etag);
  const sequence = int(v.sequence ?? 0);
  const stampMs = v.stampMs === null || v.stampMs === undefined ? null : int(v.stampMs);
  if (!id || calendarId === null || !uid || title === null || !start || !end || !sameKind(start, end)) return null;
  if ((v.recurrenceId != null && !recurrenceId) || recurrence === undefined || (recurrence && recurrenceId)) return null;
  if (location === undefined || description === undefined || remoteId === undefined || etag === undefined || sequence === null) return null;
  if (v.stampMs != null && stampMs === null) return null;
  const organizer = v.organizer === null || v.organizer === undefined ? null : readPerson(v.organizer);
  const list = <T>(raw: unknown, read: (x: unknown) => T | null): T[] => (Array.isArray(raw) ? raw.map(read).filter((x): x is T => x !== null) : []);
  return {
    id,
    calendarId,
    uid,
    recurrenceId,
    start,
    end,
    recurrence,
    status: eventStatusOf(v.status),
    busy: v.busy !== false,
    title,
    location,
    description,
    organizer,
    attendees: list(v.attendees, readAttendee),
    alerts: list(v.alerts, readAlert),
    sequence,
    stampMs,
    remoteId,
    etag,
    extra: isObject(v.extra) ? v.extra : {},
  };
}

/** A calendar read back: null when its id, source or name is missing or wrong. */
export function readCalendar(v: unknown): Calendar | null {
  if (!isObject(v)) return null;
  const id = str(v.id);
  const source = calendarSourceOf(v.source);
  const name = str(v.name);
  const remoteId = strOrNull(v.remoteId);
  const color = strOrNull(v.color);
  const zone = strOrNull(v.zone);
  const accountId = v.accountId === null || v.accountId === undefined ? null : int(v.accountId);
  if (!id || !source || name === null || remoteId === undefined || color === undefined || zone === undefined) return null;
  if (v.accountId != null && accountId === null) return null;
  return {
    id,
    source,
    accountId,
    remoteId,
    name,
    color,
    zone: zone && isValidZone(zone) ? zone : null,
    access: calendarAccessOf(v.access),
    primary: v.primary === true,
    visible: v.visible !== false,
    position: int(v.position) ?? 0,
  };
}
