// Plan 475: the calendar's domain types, as the store, the backend and both clients hold them. Times keep what was
// written (a wall time in its zone, a floating time, a date); instants are derived. Descriptive values a provider may
// grow (a status, an answer, a role) include "unknown" (plan 267) so a new value is a code change, never a migration.

/** Where a calendar lives. Behaviour hangs on it, so an unknown source is refused, not read as unknown. */
export type CalendarSource = "local" | "google" | "graph";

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

