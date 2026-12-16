// Plan 475: wall-clock arithmetic. A wall time is a clock reading with no zone, held as the ms `Date.UTC` gives for it
// (the convention of core's zone-clock); a day is a day number (days since 1970-01-01). Pure integer maths: the expander
// walks thousands of days per series, so nothing here makes a Date.

export const DAY_MS = 86_400_000;
export const HOUR_MS = 3_600_000;
export const MINUTE_MS = 60_000;

/** 0 = Sunday … 6 = Saturday (Date's numbering, and RFC 5545's SU…SA order). */
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export interface Civil {
  year: number;
  /** 1–12 */
  month: number;
  /** 1–31 */
  day: number;
}

/** Days since 1970-01-01 of a civil date (proleptic Gregorian; H. Hinnant's days_from_civil). */
export function dayNumber(year: number, month: number, day: number): number {
  const y = month <= 2 ? year - 1 : year;
  const era = Math.floor(y / 400);
  const yoe = y - era * 400;
  const doy = Math.floor((153 * (month + (month > 2 ? -3 : 9)) + 2) / 5) + day - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146_097 + doe - 719_468;
}

/** The civil date of a day number (civil_from_days). */
export function civilOf(days: number): Civil {
  const z = days + 719_468;
  const era = Math.floor(z / 146_097);
  const doe = z - era * 146_097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36_524) - Math.floor(doe / 146_096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const day = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const month = mp < 10 ? mp + 3 : mp - 9;
  return { year: yoe + era * 400 + (month <= 2 ? 1 : 0), month, day };
}

export function weekdayOf(days: number): Weekday {
  // 1970-01-01 was a Thursday
  return (((days % 7) + 7 + 4) % 7) as Weekday;
}

export function isLeap(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function monthLength(year: number, month: number): number {
  return month === 2 ? (isLeap(year) ? 29 : 28) : [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]!;
}

export function yearLength(year: number): number {
  return isLeap(year) ? 366 : 365;
}

/** A wall time's day number and its ms into that day. */
export function splitWall(wall: number): { days: number; ms: number } {
  const days = Math.floor(wall / DAY_MS);
  return { days, ms: wall - days * DAY_MS };
}

const pad = (n: number, w = 2) => String(n).padStart(w, "0");

const LOCAL = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})$/;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

function validDate(y: number, mo: number, d: number): boolean {
  return mo >= 1 && mo <= 12 && d >= 1 && d <= monthLength(y, mo);
}

/** `YYYY-MM-DDTHH:mm:ss` as a wall time; null when it isn't one (February 30, 24:00, a leap second). */
export function parseLocal(local: string): number | null {
  const m = LOCAL.exec(local);
  if (!m) return null;
  const [y, mo, d, h, mi, s] = [1, 2, 3, 4, 5, 6].map((i) => Number(m[i])) as [number, number, number, number, number, number];
  if (!validDate(y, mo, d) || h > 23 || mi > 59 || s > 59) return null;
  return dayNumber(y, mo, d) * DAY_MS + ((h * 60 + mi) * 60 + s) * 1000;
}

/** `YYYY-MM-DD` as a day number; null when it isn't one. */
export function parseDate(date: string): number | null {
  const m = DATE.exec(date);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return validDate(y, mo, d) ? dayNumber(y, mo, d) : null;
}

/** A wall time as `YYYY-MM-DDTHH:mm:ss` (to the second; years 0–9999). */
export function formatLocal(wall: number): string {
  const { days, ms } = splitWall(wall);
  const s = Math.floor(ms / 1000);
  return `${formatDate(days)}T${pad(Math.floor(s / 3600))}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`;
}

/** A day number as `YYYY-MM-DD`. */
export function formatDate(days: number): string {
  const c = civilOf(days);
  return `${pad(c.year, 4)}-${pad(c.month)}-${pad(c.day)}`;
}
