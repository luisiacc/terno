// Plan 475: an event's fields as both editors change them (the desktop's inspector, the phone's event sheet): its times as
// a day and minutes, a start moved keeping the length, All day turned on or off, and the choices Repeat and Alert offer.
// Times are edited as written: on the event's own zone's clock.

import { firstRepeatDay } from "@terno/calendar/recurrence";
import { formatDate, parseDate } from "@terno/calendar/wall";
import { instantOfTime, zonedAt } from "@terno/calendar/zoned";
import type { CalendarEventDraft, CalendarRepeat, CalendarTime } from "@terno/core";
import { t } from "@terno/i18n";
import { addDays, dayDate } from "./view";

/** A time's day (`YYYY-MM-DD`) and minutes into it (null for a date). */
export function partsOf(time: CalendarTime): { date: string; minutes: number | null } {
  if (time.kind === "date") return { date: time.date, minutes: null };
  const [date, clock] = time.local.split("T") as [string, string];
  const [h, m] = clock.split(":").map(Number) as [number, number];
  return { date, minutes: h * 60 + m };
}

const pad = (n: number) => String(n).padStart(2, "0");

/** A date-only edit keeps the full clock value, including seconds on imported events. */
export const withDate = (time: CalendarTime, date: string): CalendarTime =>
  time.kind === "date" ? { kind: "date", date } : { ...time, local: date + time.local.slice(10) };

/** A time with another day and minutes, of the same kind (a date stays a date). */
export const withParts = (time: CalendarTime, date: string, minutes: number | null): CalendarTime => {
  if (time.kind === "date" || minutes === null) return { kind: "date", date };
  const local = `${date}T${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
  return time.kind === "zoned" ? { kind: "zoned", local, zone: time.zone } : { kind: "floating", local };
};

/** A wall time as a number to compare and shift (its zone's clock read as local; only differences are used). */
export const wallMs = (time: CalendarTime): number => {
  const { date, minutes } = partsOf(time);
  const [y, mo, d] = date.split("-").map(Number) as [number, number, number];
  return new Date(y, mo - 1, d, 0, minutes ?? 0).getTime();
};

/** A wall time like `like` (its kind and zone) at a `wallMs` number. */
export const timeAtWall = (like: CalendarTime, ms: number): CalendarTime => {
  const d = new Date(ms);
  return withParts(like, dayDate(ms), like.kind === "date" ? null : d.getHours() * 60 + d.getMinutes());
};

/** A `YYYY-MM-DD` as the local day it names. */
export const dayOf = (date: string): Date => {
  const [y, mo, d] = date.split("-").map(Number) as [number, number, number];
  return new Date(y, mo - 1, d);
};

/**
 * A wall time as a number with no clock changes in it (read at UTC): days and minutes counted as written, so a length or a
 * shift across a change of this device's clock stays whole (`wallMs` is for the pickers, on this device's clock).
 */
const civilMs = (time: CalendarTime): number => {
  const { date, minutes } = partsOf(time);
  const [y, mo, d] = date.split("-").map(Number) as [number, number, number];
  const seconds = time.kind === "date" ? 0 : Number(time.local.slice(17));
  return Date.UTC(y, mo - 1, d, 0, minutes ?? 0, seconds);
};

/** A wall time like `like` (its kind and zone) at a `civilMs` number. */
const timeAtCivil = (like: CalendarTime, ms: number): CalendarTime => {
  const d = new Date(ms);
  return withParts(like, `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`, like.kind === "date" ? null : d.getUTCHours() * 60 + d.getUTCMinutes());
};

/**
 * A start moved keeps the event's length, in days and minutes as written: an all-day event moved over a change of the
 * clocks covers as many days (Astra's review of stage 5's phone tab, #11).
 */
export function movedStart(draft: Pick<CalendarEventDraft, "start" | "end">, next: CalendarTime): Pick<CalendarEventDraft, "start" | "end"> {
  const { start, end } = draft;
  const zones = start.kind === "zoned" && end.kind === "zoned" && start.zone !== end.zone;
  const ms = zones
    ? instantOfTime(next, "UTC") + instantOfTime(end, "UTC") - instantOfTime(start, "UTC")
    : civilMs(end) + (civilMs(next) - civilMs(start));
  const shifted = zones ? zonedAt(ms, end.zone) : timeAtCivil(end, ms);
  // Both converters produce the minute shown in the editor.
  const seconds = new Date(ms).getUTCSeconds();
  if (shifted.kind !== "date" && seconds) shifted.local += `:${pad(seconds)}`;
  return { start: next, end: shifted };
}

/** The end is before the start (an all-day event's end date, exclusive, must be after it): it isn't saved, and says so. */
export const endBeforeStart = (draft: Pick<CalendarEventDraft, "start" | "end" | "allDay">): boolean =>
  draft.start.kind === "zoned" && draft.end.kind === "zoned"
    ? instantOfTime(draft.end, "UTC") < instantOfTime(draft.start, "UTC")
    : civilMs(draft.end) < civilMs(draft.start) || (draft.allDay && civilMs(draft.end) <= civilMs(draft.start));

/** The last day an all-day event covers (its stored end date is the day after). */
export const lastDayOf = (end: CalendarTime): CalendarTime => (end.kind === "date" ? { kind: "date", date: dayDate(addDays(dayOf(end.date).getTime(), -1)) } : end);

/** An all-day end as stored, from the last day it covers. */
export const endAfterDay = (last: CalendarTime): CalendarTime => (last.kind === "date" ? { kind: "date", date: dayDate(addDays(dayOf(last.date).getTime(), 1)) } : last);

const daysOf = ({ start, end }: Pick<CalendarEventDraft, "start" | "end">) => Math.round((civilMs(end) - civilMs(start)) / 86_400_000);

/** Where a draft is, as an event read back is placed (an all-day one's dates are UTC's). Null: its end is before its start. */
export function spanOfDraft(draft: Pick<CalendarEventDraft, "start" | "end" | "allDay">, device: string): { startMs: number; endMs: number; allDay: boolean } | null {
  const allDay = draft.allDay === true;
  const [startMs, endMs] = [draft.start, draft.end].map((at) => instantOfTime(at, allDay ? "UTC" : device)) as [number, number];
  return Number.isNaN(startMs) || Number.isNaN(endMs) || endMs < startMs ? null : { startMs, endMs, allDay };
}

/**
 * All day turned on (the days the event covered, its end exclusive) or off: back to the times it had (`was`), on its first
 * day now and over the days added to it or taken since; with none, nine to ten on this device's clock.
 */
export function allDayToggled(draft: Pick<CalendarEventDraft, "start" | "end">, on: boolean, zone: string, was?: Pick<CalendarEventDraft, "start" | "end">): Pick<CalendarEventDraft, "allDay" | "start" | "end"> {
  const start = partsOf(draft.start), end = partsOf(draft.end);
  if (on) {
    const last = end.minutes === 0 && end.date > start.date ? dayDate(addDays(dayOf(end.date).getTime(), -1)) : end.date;
    return { allDay: true, start: { kind: "date", date: start.date }, end: { kind: "date", date: dayDate(addDays(dayOf(last < start.date ? start.date : last).getTime(), 1)) } };
  }
  if (was && was.start.kind !== "date") {
    const back = { allDay: false, ...movedStart(was, { ...was.start, local: `${start.date}T${was.start.local.split("T")[1]}` }) };
    const more = daysOf(draft) - daysOf(allDayToggled(was, true, zone));
    if (!more || back.end.kind === "date") return back;
    const [day, clock] = back.end.local.split("T") as [string, string];
    const over = { ...back, end: { ...back.end, local: `${dayDate(addDays(dayOf(day).getTime(), more))}T${clock}` } };
    return endBeforeStart(over) ? back : over;
  }
  return { allDay: false, start: { kind: "zoned", local: `${start.date}T09:00`, zone }, end: { kind: "zoned", local: `${start.date}T10:00`, zone } };
}

/** The zone an event's times are written in, when it isn't this device's (named under them). */
export const otherZone = (draft: Pick<CalendarEventDraft, "start">, deviceZone: string): string | null => (draft.start.kind === "zoned" && draft.start.zone !== deviceZone ? draft.start.zone : null);

export const firstRepeatDate = (date: string, rule: CalendarRepeat) => formatDate(firstRepeatDay(parseDate(date)!, rule));

export type RepeatChoice = "never" | CalendarRepeat["freq"] | "custom";

/** What Repeat shows: never, a plain frequency, or Custom (a rule the editor can't show, kept as it is). */
export const repeatChoiceOf = (draft: Pick<CalendarEventDraft, "repeat">, rrule: string | null): RepeatChoice =>
  draft.repeat ? draft.repeat.freq : rrule && draft.repeat === undefined ? "custom" : "never";

/** The draft's repeat for a choice (Custom keeps the rule as it is). */
export const repeatOfChoice = (choice: RepeatChoice): CalendarRepeat | null | undefined =>
  choice === "never" ? null : choice === "custom" ? undefined : { freq: choice, interval: 1 };

export function repeatChoices(custom: boolean): { value: RepeatChoice; label: string }[] {
  const list: { value: RepeatChoice; label: string }[] = [
    { value: "never", label: t("calendar.repeat.never") },
    { value: "daily", label: t("calendar.repeat.daily") },
    { value: "weekly", label: t("calendar.repeat.weekly") },
    { value: "monthly", label: t("calendar.repeat.monthly") },
    { value: "yearly", label: t("calendar.repeat.yearly") },
  ];
  return custom ? [...list, { value: "custom", label: t("calendar.repeat.custom") }] : list;
}

/** Alert's choices, in minutes before the start (-1: none). */
export const ALERTS = [-1, 0, 5, 10, 15, 30, 60, 1440] as const;

export const alertLabel = (m: number): string =>
  m < 0 ? t("calendar.alert.none") : m === 0 ? t("calendar.alert.atTime") : m % 60 ? t("calendar.alert.minutes", { count: m }) : m % 1440 ? t("calendar.alert.hours", { count: m / 60 }) : t("calendar.alert.days", { count: m / 1440 });

export const alertChoices = (): { value: number; label: string }[] => ALERTS.map((m) => ({ value: m, label: alertLabel(m) }));

/** The draft's alerts for a choice. */
export const alertsOfChoice = (m: number): number[] => (m < 0 ? [] : [m]);

/** Elapsed minutes, including any clock change between the two endpoints. */
export const elapsed = (start: CalendarTime, end: CalendarTime, device: string) =>
  (instantOfTime(end, device) - instantOfTime(start, device)) / 60_000;

export const afterMinutes = (start: CalendarTime, end: CalendarTime, minutes: number, device: string): CalendarTime => {
  const result = zonedAt(instantOfTime(start, device) + minutes * 60_000, end.kind === "zoned" ? end.zone : device);
  return end.kind === "floating" && result.kind === "zoned" ? { kind: "floating", local: result.local } : result;
};

export { instantOfTime, zonedAt };
