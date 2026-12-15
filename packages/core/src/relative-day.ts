/**
 * Plan 469: a day said from today, “in 2 weeks”, for the date picker's count and unit. Days are local midnights; built
 * with the Date constructor's fields, so a day across a DST change stays on its midnight.
 */
export type DayUnit = "day" | "week" | "month" | "year";

export const DAY_UNITS: readonly DayUnit[] = ["day", "week", "month", "year"];

/** the longest count each unit offers */
const LONGEST: Record<DayUnit, number> = { day: 31, week: 12, month: 12, year: 5 };

export interface RelativeDay {
  count: number;
  unit: DayUnit;
}

/**
 * `today` (any moment of it) plus `count` units, at local midnight. Months and years keep the day of the month; in a
 * shorter month, its last day (Jan 31 + 1 month = Feb 28).
 */
export function addUnits(today: Date, count: number, unit: DayUnit): Date {
  const y = today.getFullYear();
  const m = today.getMonth();
  const d = today.getDate();
  if (unit === "day" || unit === "week") return new Date(y, m, d + count * (unit === "week" ? 7 : 1));
  const month = m + (unit === "month" ? count : count * 12);
  // day 0 of the next month is this one's last day
  const last = new Date(y, month + 1, 0).getDate();
  return new Date(y, month, Math.min(d, last));
}

const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

/**
 * How `day` reads from `today`: in `preferred` when it's a whole number of them within its list, otherwise in days
 * (any count, so every later day can be said exactly). Today and before read as null.
 */
export function relativeDay(today: Date, day: Date, preferred: DayUnit): RelativeDay | null {
  // whole days between the two midnights; rounded, since a DST change makes one of them 23 or 25 hours
  const days = Math.round((Date.UTC(day.getFullYear(), day.getMonth(), day.getDate()) - Date.UTC(today.getFullYear(), today.getMonth(), today.getDate())) / 86_400_000);
  if (days < 1) return null;
  if (preferred !== "day") {
    for (let count = 1; count <= LONGEST[preferred]; count++) {
      const at = addUnits(today, count, preferred);
      if (sameDay(at, day)) return { count, unit: preferred };
      if (at > day) break;
    }
  }
  return { count: days, unit: "day" };
}

/** The counts `unit` offers: 1 to its longest, and `shown` too when it's past that (a far day read in days). */
export function countsFor(unit: DayUnit, shown: number | null = null): number[] {
  const out = Array.from({ length: LONGEST[unit] }, (_, i) => i + 1);
  if (shown !== null && shown > LONGEST[unit]) out.push(shown);
  return out;
}

/**
 * What choosing `unit` leads to from what's shown: the unit shown again changes nothing (a far day read in days stays
 * where it is); another keeps the count, capped at that unit's longest; from today (nothing shown), one of it.
 */
export function withUnit(shown: RelativeDay | null, unit: DayUnit): RelativeDay | null {
  if (shown?.unit === unit) return null;
  return { count: Math.min(shown?.count ?? 1, LONGEST[unit]), unit };
}
