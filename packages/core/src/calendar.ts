// Plan 475: the calendar as the renderer, the phone and agents see it over RPC. The backend's own records are the
// store's (`@terno/store` calendar); these are what crosses the boundary.

/** A time as written: a wall time in a region, a floating wall time (the device's zone), or a date (all-day). */
export type CalendarTime = { kind: "zoned"; local: string; zone: string } | { kind: "floating"; local: string } | { kind: "date"; date: string };

export type CalendarSourceKind = "local" | "google" | "graph" | "feed" | "unknown";

/** Local minutes after midnight. The week starts at index 0 (Sunday), independent of display order. */
export interface WorkDay { enabled: boolean; start: number; end: number }
export interface CalendarWorkHours { enabled: boolean; days: WorkDay[] }

export interface CalendarProtection {
  before: number;
  after: number;
  departure: boolean;
  kind: "busy" | "focus" | "away";
}

export function calendarProtection(value: unknown): CalendarProtection | undefined {
  if (!value || typeof value !== "object") return;
  const { before, after, departure, kind } = value as CalendarProtection;
  if (![before, after].every((n) => Number.isInteger(n) && n >= 0 && n <= 240) || typeof departure !== "boolean" ||
    !(kind === "busy" || kind === "focus" || kind === "away")) return;
  return { before, after, departure, kind };
}

export type CalendarSchedules = { email: string; busy: { startMs: number; endMs: number }[] | null }[];

export interface CalendarHistory {
  matches: { eventId: number; calendarId: number; title: string; startMs: number; allDay: boolean }[];
  first: number | null;
  last: number | null;
  more: boolean;
  cursor?: string;
}

export interface CalendarInfo {
  id: number;
  /** the account it belongs to (null: the Terno calendar of no account) */
  accountId: number | null;
  source: CalendarSourceKind;
  simulated?: boolean;
  feedCheckedAt?: number;
  mirrorReady?: boolean;
  /** Exclusive end of an Outlook calendar’s last complete sync window. */
  mirrorEndMs?: number;
  /** A non-primary calendar the provider lists with non-owner access (shared writers may still edit), or a feed. */
  shared?: boolean;
  name: string;
  /** Stable target for adding under a primary or deleting an owned secondary. */
  createKey?: string;
  deleteKey?: string;
  /** Available only on connected calendars with explicit sharing rights. */
  sharing?: { provider: "google"; calendarId: string } | { provider: "outlook"; tenant: "consumers" | "organizations" };
  /** A named calendar color, null for the automatic color. */
  color: string | null;
  visible: boolean;
  primary: boolean;
  /** events can be made and changed here */
  writable: boolean;
}

export type CalendarEventStatus = "confirmed" | "tentative" | "cancelled" | "unknown";
export type CalendarAnswer = "accepted" | "tentative" | "declined" | "needsAction" | "unknown";

/** One occurrence in a range: what the grid and List paint. All-day instances are dates read at UTC midnight. */
export interface CalendarInstance {
  eventId: number;
  occurrenceKey: string;
  calendarId: number;
  startMs: number;
  endMs: number;
  allDay: boolean;
  title: string;
  location: string | null;
  status: CalendarEventStatus;
  myAnswer: CalendarAnswer | null;
  busy: boolean;
  protection?: CalendarProtection;
  recurring: boolean;
}

/** How an event repeats, as the editor offers it (anything else round-trips as `rrule` text and reads "Custom"). */
export interface CalendarRepeat {
  /** Monthly, on the nth (or last) weekday. */
  monthly?: { week: number; weekday: number };
  freq: "daily" | "weekly" | "monthly" | "yearly";
  interval: number;
  /** weekly: the weekdays, 0 Sunday … 6 Saturday */
  weekdays?: number[];
  /** ends after this many, or on this date (YYYY-MM-DD), or never */
  count?: number;
  until?: string;
}

export type CalendarVisibility = "default" | "private" | "public" | "confidential";

export interface CalendarAttendee {
  optional?: boolean;
  email: string;
  name: string | null;
  answer: CalendarAnswer;
}

/** Plan 475 stage 6: a guest the user invites (the editor's list). */
export interface CalendarGuest {
  optional?: boolean;
  email: string;
  name: string | null;
}

/**
 * Plan 475 stage 6: an event the user organizes, as its guests stand: never told (`unsent`), told but changed since
 * (`changed`: an update to send), or told as it is (`sent`).
 */
/**
 * Plan 475 stage 6: an organizer's guests, told or not. `sending`: the last send is still in the outbox; `failed`: it
 * didn't go (Send again); `uncertain`: Terno can't tell whether it went (the user checks Sent first); `partial`: the
 * server took it for some guests and refused others (the Outbox says who, and sends to the rest).
 */
export type CalendarInviteState = "unsent" | "changed" | "sent" | "sending" | "failed" | "uncertain" | "partial";

export interface CalendarInvites {
  state: CalendarInviteState;
  /** Recipients of the last invitation, before any unsent changes. */
  sentTo: string[];
  /** the address invitations go from (the calendar's account); null: no account sends them (nothing can be sent) */
  from: string | null;
  /** what the editor shows of the event and its guests: a send names it, and is refused when it changed since */
  revision: string;
  /** the last send's messages in the outbox: the editor reads the event again when one leaves it */
  ops: string[];
  /** a message of the last send never went, or may not have: Send again sends exactly those */
  again: boolean;
}

export interface CalendarEventView {
  id: number;
  calendarId: number;
  uid: string;
  /** "" a single event or a series; else this is one occurrence changed on its own */
  recurrenceId: string;
  /** a changed occurrence's series (its master's id); null for a single event or a series itself */
  seriesId: number | null;
  title: string;
  location: string | null;
  notes: string | null;
  meetingUrl?: string | null;
  start: CalendarTime;
  end: CalendarTime;
  allDay: boolean;
  /** the series' repeat as the editor shows it; null: doesn't repeat, or a rule it can't show (`rrule` set) */
  repeat: CalendarRepeat | null;
  rrule: string | null;
  status: CalendarEventStatus;
  myAnswer: CalendarAnswer | null;
  busy: boolean;
  protection?: CalendarProtection;
  organizer: string | null;
  attendees: CalendarAttendee[];
  /** plan 475 stage 6: the guests' state of an event the user organizes (null: no guests and nothing sent) */
  invites: CalendarInvites | null;
  /** plan 475 stage 6: guests can be invited here (an event of the user's own, in a calendar of an account that sends them) */
  canInvite: boolean;
  canSplit?: boolean;
  organizerRevision?: string;
  /** minutes before the start an alert shows */
  alerts: number[];
  emailAlerts?: number[];
  visibility?: CalendarVisibility;
  meetLink?: string;
  /** the email it was made from, when it still exists */
  sourceMessageId: number | null;
  sourceThreadId: number | null;
  writable: boolean;
  /** stage 3: an Outlook online meeting, changed only in Outlook (its join details are in its notes) */
  meeting?: boolean;
  /** stages 2–3: changed in its provider's calendar since this edit was made here: Keep mine or Use theirs */
  conflict: boolean;
  /** stage 5: a Terno event changed here and on another device while apart (both kept): Keep mine or Use the other device's */
  deviceConflict: CalendarDeviceConflict | null;
}

/**
 * Plan 475 stage 5: how an event's two versions differ: `changed` on both, `deleted` on the other device (changed here), or
 * `deletedHere` (changed on the other device: that version shows)
 */
export type CalendarDeviceConflict = "changed" | "deleted" | "deletedHere";

/** Plan 475 stage 5: the Terno calendar's syncing, when there's something to say */
export interface CalendarSyncInfo {
  /** changes the server hasn't taken: kept here and tried again */
  held: number;
  /** some because Terno's room for the calendar is full (else too large to send) */
  full: boolean;
}

/** What the editor saves. */
export interface CalendarEventDraft {
  calendarId: number;
  title: string;
  location?: string | null;
  notes?: string | null;
  meetingUrl?: string | null;
  start: CalendarTime;
  end: CalendarTime;
  allDay: boolean;
  repeat?: CalendarRepeat | null;
  alerts?: number[];
  emailAlerts?: number[];
  visibility?: CalendarVisibility;
  busy?: boolean;
  protection?: CalendarProtection | null;
  sourceMessageId?: number | null;
  /** plan 475 stage 6: the guests (undefined: as they are); saving never tells them */
  guests?: CalendarGuest[];
}

/** Which occurrences a change to a repeating event reaches. */
export type CalendarScope = "this" | "future" | "all";

/** Plan 475 stages 2–3: the providers whose calendars an account can show (an IMAP account has the Terno calendar). */
export type CalendarProviderKind = "google" | "outlook";

/** A Google or Outlook account's calendar connection on this device. */
export interface CalendarConnection {
  accountId: number;
  provider: CalendarProviderKind;
  /** none: never connected (or disconnected); refused: the permission wasn't given, or was withdrawn (mail is unaffected) */
  grant: "none" | "granted" | "refused";
  /** the last check's trouble: quota (the provider asked to wait), failed (anything else); null: none */
  trouble: "quota" | "failed" | null;
  /** when its calendars were last brought up to date; null: not yet */
  checkedAt: number | null;
}

export interface CalendarState {
  enabled: boolean;
  calendars: CalendarInfo[];
  /** each Google and Outlook account's connection (empty while Calendar is off) */
  connections: CalendarConnection[];
  /** bumps on every change: a view reads its range again */
  revision: number;
  /** stage 5: what Settings → Calendar says of syncing between devices (absent: nothing) */
  sync?: CalendarSyncInfo;
}

/** Limits the editor and the backend share. */
export const CALENDAR_TITLE_MAX = 1000;
export const CALENDAR_NOTES_MAX = 20_000;
export const CALENDAR_ALERTS_MAX = 5;
/** plan 475 stage 6: the most guests one event invites */
export const CALENDAR_GUESTS_MAX = 100;
/** the widest range one read takes (a month view with its edges is ~6 weeks; List reads ahead in pages) */
export const CALENDAR_RANGE_MAX_MS = 400 * 86_400_000;
