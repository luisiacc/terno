// Plan 475: the Calendar's words for times and days, on both clients, in the app's language (12-hour in English, 24 in Spanish,
// as the rest of the app). Formatters are made once per language.

import { categoryColor, type CalendarEventDraft, type CalendarInfo, type CalendarInstance, type Account } from "@terno/core";
import { calendarColorName, type CalendarColor } from "./colors";
import { instantOfTime } from "@terno/calendar/zoned";
import { dayOf, lastDayOf, partsOf } from "./draft";
import { dateDay, dayDate, wallOf, type CalendarView } from "./view";
import { getLocale, t } from "@terno/i18n";
import { formatSpan } from "@terno/calendar/span";

export function importFeedback({ added, skipped }: { added: number; skipped: number }, name: string) {
  if (skipped) return t("settings.calendar.importedSome", { added, skipped });
  return added ? t("settings.calendar.imported", { count: added, name }) : t("settings.calendar.unchanged", { name });
}

const tag = () => (getLocale() === "en" ? "en-US" : getLocale());
const cache = new Map<string, Intl.DateTimeFormat>();
const fmt = (key: string, options: Intl.DateTimeFormatOptions) => {
  const k = `${tag()}|${key}`;
  let f = cache.get(k);
  if (!f) cache.set(k, (f = new Intl.DateTimeFormat(tag(), options)));
  return f;
};
export const hour12 = () => getLocale() === "en";


/** "9:30 AM" / "9:30" */
export const timeText = (ms: number) => fmt("time", { hour: "numeric", minute: "2-digit", hour12: hour12() }).format(ms);
/** In a narrow column the hour gutter already supplies the day period. */
export const gridTime = (ms: number) => hour12() ? timeText(ms).replace(/\s[AP]M$/, "") : timeText(ms);
/** Month keeps the period, even in the smallest cells. */
export const monthTime = (ms: number) => hour12() ? timeText(ms).replace(/(:00)?\s([AP]M)$/, "$2").toLowerCase() : timeText(ms);
/** the grid's hour labels: "9 AM" / "9:00" */
export const hourText = (hour: number) => fmt("hour", hour12() ? { hour: "numeric", hour12: true } : { hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(2027, 0, 1, hour));
export const weekdayShort = (day: number) => fmt("wd", { weekday: "short" }).format(day).replace(/\.$/, "");
/** a week strip's letter: "M" / "L" */
export const weekdayNarrow = (day: number) => fmt("wdn", { weekday: "narrow" }).format(day);
export const weekdayLong = (day: number) => fmt("wdl", { weekday: "long" }).format(day);
export const dayNumber = (day: number) => fmt("dn", { day: "numeric" }).format(day);
/** "Thu, Oct 29" (another year: with it) */
export const dayShort = (day: number) => fmt(new Date(day).getFullYear() === new Date().getFullYear() ? "ds" : "dsy", { weekday: "short", month: "short", day: "numeric", ...(new Date(day).getFullYear() !== new Date().getFullYear() && { year: "numeric" }) }).format(day);
/** "Tuesday, January 5" (another year: with it) */
export const dayLong = (day: number) => fmt(new Date(day).getFullYear() === new Date().getFullYear() ? "dl" : "dly", { weekday: "long", month: "long", day: "numeric", ...(new Date(day).getFullYear() !== new Date().getFullYear() && { year: "numeric" }) }).format(day);

/** The toolbar's title for what's shown: "January 2027", "Jan 4 – 10, 2027", "Tuesday, January 5, 2027". */
export function rangeTitle(view: CalendarView, days: readonly number[], anchor: number): string {
  if (view === "day") return fmt("full", { weekday: "long", month: "long", day: "numeric", year: "numeric" }).format(anchor);
  if (view === "month") return fmt("my", { month: "long", year: "numeric" }).format(anchor);
  const first = days[0]!, last = days.at(-1)!;
  return formatSpan(fmt("range", { month: "short", day: "numeric", year: "numeric" }), first, last);
}

/** "9:00 – 10:00 AM", "All day", "Jan 5 – 7" (all-day over several days). */
export function spanText(i: Pick<CalendarInstance, "startMs" | "endMs" | "allDay">): string {
  if (i.allDay) {
    const days = Math.round((i.endMs - i.startMs) / 86_400_000);
    if (days <= 1) return t("calendar.allDay");
    const utc = (ms: number) => new Date(new Date(ms).getUTCFullYear(), new Date(ms).getUTCMonth(), new Date(ms).getUTCDate());
    return formatSpan(fmt("md", { month: "short", day: "numeric" }), utc(i.startMs), utc(i.endMs - 86_400_000));
  }
  // Intl writes both dates in full once it runs past midnight: the next morning needs none, a later day its name
  if (dayDate(i.endMs) !== dayDate(i.startMs) && i.endMs > i.startMs) return `${timeText(i.startMs)} – ${i.endMs - i.startMs < 86_400_000 ? "" : `${dayShort(i.endMs)}, `}${timeText(i.endMs)}`;
  return formatSpan(fmt("span", { hour: "numeric", minute: "2-digit", hour12: hour12() }), i.startMs, Math.max(i.startMs, i.endMs));
}

/** Lead with the grid's clock. Keep the dates and times as scheduled too, including trips across zones. */
export function eventWhen({ start, end, allDay }: Pick<CalendarEventDraft, "start" | "end" | "allDay">) {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const first = partsOf(start);
  const last = partsOf(allDay ? lastDayOf(end) : end);
  if (allDay) {
    const date = dayLong(+dayOf(first.date));
    return { date: first.date === last.date ? date : date + " – " + dayLong(+dayOf(last.date)), time: t("calendar.allDay") };
  }
  const from = instantOfTime(start, zone), to = instantOfTime(end, zone);
  const date = dayLong(from);
  const time = dayDate(from) === dayDate(to) ? spanText({ startMs: from, endMs: to, allDay }) : timeText(from) + " – " + dayLong(to) + ", " + timeText(to);
  const a = start.kind === "zoned" ? start.zone : zone;
  const b = end.kind === "zoned" ? end.zone : zone;
  if (a === zone && b === zone) return { date, time };
  // Different zones can share the same clock on the event date.
  if (start.kind === "zoned" && end.kind === "zoned" && start.local.slice(0, 16) === wallOf(from) && end.local.slice(0, 16) === wallOf(to)) return { date, time };
  const original = (at: number, tz: string, showDate: boolean) => new Intl.DateTimeFormat(tag(), {
    timeZone: tz, hour: "numeric", minute: "2-digit", hour12: hour12(), timeZoneName: "short",
    ...(showDate && { month: "short", day: "numeric" }),
  }).format(at);
  return { date, time, scheduled: original(from, a, first.date !== dayDate(from)) + " – " + original(to, b, last.date !== first.date) };
}

/** A calendar's color: its own, else its account's, else slate. */
export function calendarColor(c: CalendarInfo | undefined, accounts: readonly Account[]): CalendarColor {
  if (!c) return "slate";
  if (c.color) return calendarColorName(c.color);
  const account = accounts.find((a) => a.id === c.accountId);
  return account ? categoryColor(account.color) : "cyan";
}

/** What a screen reader hears for an instance: its title, when, and where. */
export function instanceLabel(i: CalendarInstance): string {
  const when = i.allDay ? spanText(i) : `${dayLong(i.startMs)}, ${spanText(i)}`;
  return [i.title || t("calendar.untitled"), when, i.location].filter(Boolean).join(", ");
}

/** Clipboard text includes both dates for an overnight event. All-day dates have an exclusive end. */
export function eventDetails(i: Pick<CalendarInstance, "title" | "startMs" | "endMs" | "allDay" | "location">): string {
  const when = i.allDay
    ? [formatSpan(fmt("full", { weekday: "long", month: "long", day: "numeric", year: "numeric" }),
      dateDay(i.startMs), dateDay(Math.max(i.startMs, i.endMs - 86_400_000))), t("calendar.allDay")].join(", ")
    : formatSpan(fmt("details", { weekday: "short", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", hour12: hour12() }),
      i.startMs, Math.max(i.startMs, i.endMs));
  return [i.title || t("calendar.untitled"), when, i.location].filter(Boolean).join("\n");
}

// A repeated clock reading represents two distinct openings. Keep the offset with it, including in Mail.
function repeatedTime(ms: number) {
  const offset = (instant: number) => new Date(instant).getTimezoneOffset();
  const before = offset(ms - 86_400_000), after = offset(ms + 86_400_000);
  if (after <= before) return false;
  const distance = (after - before) * 60_000;
  return offset(ms) === before ? offset(ms + distance) === after : offset(ms - distance) === before;
}

const withOffset = (ms: number) => fmt("openingOffset", { hour: "numeric", minute: "2-digit", hour12: hour12(), timeZoneName: "shortOffset" }).format(ms);
export const openingTime = (ms: number) => repeatedTime(ms) ? withOffset(ms) : timeText(ms);

/** A free stretch as the composer inserts it: "Tue, Mar 2, 11:00 AM – 6:00 PM" / "mar, 2 mar, 11:00–18:00". */
export const freeTimeText = (s: { startMs: number; endMs: number }): string => {
  if (repeatedTime(s.startMs) || repeatedTime(s.endMs)) {
    return dayShort(s.startMs) + ", " + withOffset(s.startMs) + " – " +
      (dayDate(s.endMs) === dayDate(s.startMs) ? "" : dayShort(s.endMs) + ", ") + withOffset(s.endMs);
  }
  const year = new Date(s.startMs).getFullYear() !== new Date().getFullYear();
  return formatSpan(fmt(year ? "freeYear" : "free", { weekday: "short", month: "short", day: "numeric", year: year ? "numeric" : undefined,
    hour: "numeric", minute: "2-digit", hour12: hour12() }), s.startMs, Math.max(s.startMs, s.endMs));
};
