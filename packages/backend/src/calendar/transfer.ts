// Plan 475: `.ics` files in and out of a Terno calendar. An import adds or updates each series by its UID (a file read
// twice changes nothing the second time); a floating time is pinned to the calendar's zone, as the editor does. An export
// is one event (its series and changed occurrences) as a PUBLISH file.

import { descriptionFields } from "./meeting";
import { visibilityOf } from "./event-options";
import type { CalendarEvent, EventTime } from "@terno/calendar/model";
import { readIcal } from "@terno/calendar/ical-read";
import { writeIcal } from "@terno/calendar/ical-write";
import { occurrenceKey } from "@terno/calendar/recurrence";
import type { EventInput, EventTimeValue } from "@terno/store";
import { CALENDAR_ALERTS_MAX } from "@terno/core";
import { instantOf, untilOf } from "./times";

/** The engine's time as the store keeps it: a floating time pinned to `zone`. */
export function pinned(t: EventTime, zone: string): EventTimeValue {
  return t.kind === "floating" ? { kind: "zoned", local: t.local, zone } : t;
}

/** An event read from a file, as a save's input (no id: matched by calendar, UID and RECURRENCE-ID). */
export function importInput(e: CalendarEvent, calendarId: number, zone: string, syncId: string, now: number): EventInput | null {
  const start = pinned(e.start, zone), end = pinned(e.end, zone);
  const startMs = instantOf(start);
  if (startMs === null || instantOf(end) === null) return null;
  const recurrenceTime = e.recurrenceId ? pinned(e.recurrenceId, zone) : null;
  const recurrenceId = recurrenceTime ? occurrenceKey(recurrenceTime) : "";
  if (recurrenceId === null) return null;
  const rrule = e.recurrence?.rrule ?? null;
  const alerts = [...new Set(e.alerts.filter((a) => a.action !== "email" && a.minutesBefore >= 0).map((a) => a.minutesBefore))].slice(0, CALENDAR_ALERTS_MAX);
  return {
    syncId,
    calendarId,
    uid: e.uid,
    recurrenceId,
    start,
    end,
    allDay: start.kind === "date",
    firstMs: startMs,
    rrule,
    untilMs: rrule ? untilOf(rrule, start) : null,
    status: e.status === "unknown" ? "confirmed" : e.status,
    busy: e.busy,
    title: e.title,
    location: e.location,
    organizer: e.organizer?.email ?? null,
    sequence: e.sequence,
    detail: {
      ...(!!e.extra.visibility && { visibility: visibilityOf(e.extra.visibility) }),
      ...descriptionFields(e.description),
      ...(alerts.length && { alerts }),
      ...(e.recurrence?.rdates.length && { rdates: e.recurrence.rdates.map((t) => pinned(t, zone)) }),
      ...(e.recurrence?.exdates.length && { exdates: e.recurrence.exdates.map((t) => pinned(t, zone)) }),
      ...(recurrenceTime && { recurrenceTime }),
    },
    now,
  };
}

export { readIcal };

/** A file name for an event's title (what a file system takes, never empty). */
export function icsFilename(title: string): string {
  // control characters by code (a regex range of them is a lint error), then what file systems refuse
  const printable = [...title].map((ch) => (ch.charCodeAt(0) < 32 ? " " : ch)).join("");
  const base = printable.replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
  return `${base || "event"}.ics`;
}

export function exportIcs(events: readonly CalendarEvent[], name: string, nowMs: number): string {
  return writeIcal(events, { method: "PUBLISH", nowMs, name });
}
