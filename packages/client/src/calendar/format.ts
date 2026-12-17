// Plan 475: the Calendar's words for times and days, on both clients, in the app's language (12-hour in English, 24 in Spanish,
// as the rest of the app). Formatters are made once per language.

import { categoryColor, type CalendarInfo, type CalendarInstance, type CategoryColor, type Account } from "@terno/core";
import { dateDay, type CalendarView } from "./view";
import { getLocale, t } from "@terno/i18n";
import { formatSpan } from "@terno/calendar/span";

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
/** the grid's hour labels: "9 AM" / "9:00" */
export const hourText = (hour: number) => fmt("hour", hour12() ? { hour: "numeric", hour12: true } : { hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(2027, 0, 1, hour));
export const weekdayShort = (day: number) => fmt("wd", { weekday: "short" }).format(day).replace(/\.$/, "");
/** a week strip's letter: "M" / "L" */
export const weekdayNarrow = (day: number) => fmt("wdn", { weekday: "narrow" }).format(day);
export const weekdayLong = (day: number) => fmt("wdl", { weekday: "long" }).format(day);
export const dayNumber = (day: number) => fmt("dn", { day: "numeric" }).format(day);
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
  return formatSpan(fmt("span", { hour: "numeric", minute: "2-digit", hour12: hour12() }), i.startMs, Math.max(i.startMs, i.endMs));
}

/** A calendar's color: its own, else its account's, else slate. */
export function calendarColor(c: CalendarInfo | undefined, accounts: readonly Account[]): CategoryColor {
  if (!c) return "slate";
  if (c.color) return categoryColor(c.color);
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

/** A free stretch as the composer inserts it: "Tue, Mar 2, 11:00 AM – 6:00 PM" / "mar, 2 mar, 11:00–18:00". */
export const freeTimeText = (s: { startMs: number; endMs: number }): string =>
  formatSpan(fmt("free", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", hour12: hour12() }), s.startMs, Math.max(s.startMs, s.endMs));
