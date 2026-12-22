// Plan 475: the Calendar surface's view maths, the same on both clients: the days a view shows, stepping through them,
// and where each instance lands. Days are this device's local midnights (a Date's); an all-day instance is a date read at
// UTC midnight (the backend's form), so it lands on the same day number wherever the device is.

import type { CalendarInstance } from "@terno/core";

export type CalendarView = "day" | "week" | "month" | "list";
export const CALENDAR_VIEWS: readonly CalendarView[] = ["day", "week", "month", "list"];

const MINUTE = 60_000;
const DAY_MINUTES = 24 * 60;
/** how far List reads ahead of its first day */
export const LIST_DAYS = 42;

/** The local midnight of the day an instant falls on. */
export function dayStart(ms: number): number {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/** A local day moved by whole days (a calendar day, whatever its length across a clock change). */
export function addDays(dayMs: number, n: number): number {
  const d = new Date(dayMs);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n).getTime();
}

export function addMonths(dayMs: number, n: number): number {
  const d = new Date(dayMs);
  const target = new Date(d.getFullYear(), d.getMonth() + n, 1);
  const last = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  return new Date(target.getFullYear(), target.getMonth(), Math.min(d.getDate(), last)).getTime();
}

/** The local day an all-day instance's date names (it's carried at that date's UTC midnight). */
export function dateDay(utcMidnight: number): number {
  const d = new Date(utcMidnight);
  return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()).getTime();
}

/** A local day as the backend's date form (`YYYY-MM-DD`). */
export function dayDate(dayMs: number): string {
  const d = new Date(dayMs);
  return `${String(d.getFullYear()).padStart(4, "0")}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** An instant in a zone as the editor stores it; the hour the clocks go back keeps the instant (in UTC). */
export { zonedAt } from "@terno/calendar/zoned";

/** A local instant as a wall time (`YYYY-MM-DDTHH:mm`), the editor's form. */
export function wallOf(ms: number): string {
  const d = new Date(ms);
  return `${dayDate(ms)}T${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/** The first day of the week holding a day (`weekStart`: 0 Sunday … 6 Saturday). */
export function weekOf(dayMs: number, weekStart: number): number {
  const shift = (new Date(dayMs).getDay() - weekStart + 7) % 7;
  return addDays(dayMs, -shift);
}

export interface ViewRange {
  /** the days shown, in order (local midnights) */
  days: number[];
  fromMs: number;
  toMs: number;
}

/** The days a view shows around a day: one, its week, the whole weeks of its month, or List's stretch ahead. */
export function viewRange(view: CalendarView, anchor: number, weekStart: number, fixedMonth = false): ViewRange {
  const day = dayStart(anchor);
  let first: number, count: number;
  if (view === "day") { first = day; count = 1; }
  else if (view === "week") { first = weekOf(day, weekStart); count = 7; }
  else if (view === "month") {
    const d = new Date(day);
    const start = new Date(d.getFullYear(), d.getMonth(), 1);
    first = weekOf(start.getTime(), weekStart);
    const days = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    const leading = (start.getDay() - weekStart + 7) % 7;
    count = fixedMonth ? 42 : Math.ceil((leading + days) / 7) * 7;
  }
  else { first = day; count = LIST_DAYS; }
  const days = Array.from({ length: count }, (_, i) => addDays(first, i));
  return { days, fromMs: days[0]!, toMs: addDays(days.at(-1)!, 1) };
}

/** The next or previous stretch: a day, a week, a month, or List's stretch. */
export function stepAnchor(view: CalendarView, anchor: number, direction: 1 | -1): number {
  const day = dayStart(anchor);
  if (view === "day") return addDays(day, direction);
  if (view === "week") return addDays(day, 7 * direction);
  if (view === "month") return addMonths(day, direction);
  return addDays(day, LIST_DAYS * direction);
}

/** Regions whose weeks start on Sunday (CLDR's), for a runtime without `Intl.Locale` week info. */
const SUNDAY_REGIONS = new Set(["US", "CA", "MX", "BR", "JP", "KR", "TW", "HK", "IL", "PH", "IN", "ZA", "AU"]);

/** The week's first day for a locale (0 Sunday … 6 Saturday): what the runtime says, else by region, else Monday. */
export function weekStartFor(locale: string): number {
  try {
    const info = new Intl.Locale(locale) as Intl.Locale & { weekInfo?: { firstDay: number }; getWeekInfo?: () => { firstDay: number } };
    const first = info.getWeekInfo?.().firstDay ?? info.weekInfo?.firstDay;
    if (first) return first % 7;
  } catch { /* fall through */ }
  const region = /[-_]([A-Z]{2})\b/.exec(locale)?.[1];
  return region ? (SUNDAY_REGIONS.has(region) ? 0 : 1) : locale.startsWith("en") ? 0 : 1;
}

// ———————————————————— where instances land ————————————————————

/** In the all-day band rather than the hours: an all-day instance, or one a day long or more. */
export const inBand = (i: Pick<CalendarInstance, "allDay" | "startMs" | "endMs">) => i.allDay || i.endMs - i.startMs >= 24 * 60 * MINUTE;

/** The days a band instance covers (first and last index among those shown), or null when it's off them. */
export function bandSpan(i: CalendarInstance, days: readonly number[]): { first: number; last: number } | null {
  // an end is exclusive: an all-day end date, or a timed end at midnight, belongs to the day before
  const firstDay = i.allDay ? dateDay(i.startMs) : dayStart(i.startMs);
  const lastDay = Math.max(firstDay, i.allDay ? addDays(dateDay(i.endMs), -1) : dayStart(Math.max(i.startMs, i.endMs - 1)));
  let first = -1, last = -1;
  for (let d = 0; d < days.length; d++) {
    if (days[d]! < firstDay || days[d]! > lastDay) continue;
    if (first < 0) first = d;
    last = d;
  }
  return first < 0 ? null : { first, last };
}

export interface BandItem {
  instance: CalendarInstance;
  first: number;
  last: number;
  /** its row in the band (0 the top) */
  row: number;
}

/** The band's rows: each instance in the first row free across its days, longer ones first (Apple's order). */
export function bandLayout(instances: readonly CalendarInstance[], days: readonly number[]): BandItem[] {
  const spans = instances.filter(inBand).flatMap((instance) => {
    const s = bandSpan(instance, days);
    return s ? [{ instance, ...s }] : [];
  });
  spans.sort((a, b) => a.first - b.first || b.last - b.first - (a.last - a.first) || a.instance.startMs - b.instance.startMs || a.instance.title.localeCompare(b.instance.title));
  const rows: number[][] = [];
  return spans.map((s) => {
    let row = 0;
    for (; ; row++) {
      const taken = (rows[row] ??= []);
      if (!taken.some((d) => d >= s.first && d <= s.last)) break;
    }
    for (let d = s.first; d <= s.last; d++) rows[row]!.push(d);
    return { ...s, row };
  });
}

export interface HourItem {
  instance: CalendarInstance;
  /** minutes from the day's midnight to the top, and its height in minutes (at least `minMinutes`) */
  top: number;
  height: number;
  /** its column among those it overlaps, and how many share the width */
  column: number;
  columns: number;
  /** the part shown starts before this day, or goes on after it */
  continuedBefore: boolean;
  continuedAfter: boolean;
}

/**
 * The timed instances of one day, side by side where they overlap: each cluster of overlapping instances shares the
 * width in as few columns as fit. An instance over midnight shows its part on each day.
 */
export function dayLayout(instances: readonly CalendarInstance[], day: number, minMinutes = 15): HourItem[] {
  const next = addDays(day, 1);
  // a day's length in minutes (23 or 25 across a clock change) maps onto the grid's 24 hours
  const scale = DAY_MINUTES / ((next - day) / MINUTE);
  const parts = instances
    .filter((i) => !inBand(i) && i.startMs < next && (i.endMs > day || (i.endMs === i.startMs && i.startMs >= day)))
    .map((instance) => {
      const from = Math.max(instance.startMs, day), to = Math.min(Math.max(instance.endMs, instance.startMs), next);
      const top = ((from - day) / MINUTE) * scale;
      const height = Math.max(minMinutes, ((to - from) / MINUTE) * scale);
      return { instance, top: Math.min(top, DAY_MINUTES - minMinutes), height: Math.min(height, DAY_MINUTES - Math.min(top, DAY_MINUTES - minMinutes)), continuedBefore: instance.startMs < day, continuedAfter: instance.endMs > next };
    })
    .sort((a, b) => a.top - b.top || b.height - a.height || a.instance.eventId - b.instance.eventId);
  const out: HourItem[] = [];
  let cluster: (typeof parts[number] & { column: number })[] = [];
  let clusterEnd = -1;
  const flush = () => {
    const columns = Math.max(1, ...cluster.map((c) => c.column + 1));
    for (const c of cluster) out.push({ ...c, columns });
    cluster = [];
  };
  for (const p of parts) {
    if (cluster.length && p.top >= clusterEnd) flush();
    // the first column whose last item ended by this one's top
    const ends: number[] = [];
    for (const c of cluster) ends[c.column] = Math.max(ends[c.column] ?? -1, c.top + c.height);
    let column = ends.findIndex((end) => end <= p.top);
    if (column < 0) column = ends.length;
    cluster.push({ ...p, column });
    clusterEnd = Math.max(clusterEnd, p.top + p.height);
  }
  if (cluster.length) flush();
  return out;
}

/** The instances on a day, for Month's cells and List: band ones first, then by start. */
export function onDay(instances: readonly CalendarInstance[], day: number): CalendarInstance[] {
  const next = addDays(day, 1);
  return instances
    .filter((i) => {
      if (i.allDay) {
        const s = dateDay(i.startMs), e = dateDay(i.endMs);
        return s <= day && (e > day || (e === s && s === day));
      }
      return i.startMs < next && (i.endMs > day || (i.endMs === i.startMs && i.startMs >= day));
    })
    .sort((a, b) => Number(inBand(b)) - Number(inBand(a)) || a.startMs - b.startMs || a.title.localeCompare(b.title));
}

/** A moment snapped to the grid's step (15 minutes) from a day's midnight and a minute offset. */
export function snapped(day: number, minutes: number, step = 15): number {
  const m = Math.max(0, Math.min(DAY_MINUTES, Math.round(minutes / step) * step));
  const d = new Date(day);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, m).getTime();
}
