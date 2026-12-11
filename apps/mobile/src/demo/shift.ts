import { dayKeyOf, displayBucket } from "@terno/core";

/**
 * Plan 375 (Neon's review, 7): the demo snapshot was taken on a fixed day; the phone shows it as if taken today, moved by
 * whole local days so every time keeps its hour ("1:00 PM" stays 1:00 PM) and a day's key still names the day its moments
 * fall on. Every moment and day in it moves: an epoch-ms number in the mail's range, and a "YYYY-MM-DD" string. A week's
 * bucket ("week:YYYY-MM-DD", a Monday) is the projection's, worked out again from its section's moved day.
 */

const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** epoch ms between 2020 and 2040: ids, revisions, counts and sizes are far below it */
const MIN_MS = 1_577_836_800_000;
const MAX_MS = 2_208_988_800_000;

const moveMs = (ms: number, days: number): number => {
  const d = new Date(ms);
  d.setDate(d.getDate() + days);
  return d.getTime();
};

const moveDay = (day: string, days: number): string => {
  const [y, m, d] = day.split("-").map(Number);
  return dayKeyOf(new Date(y!, m! - 1, d! + days, 12).getTime());
};

/** Whole local days from `from`'s day to `to`'s (a DST change between them is still a day). */
export function daysBetween(from: number, to: number): number {
  const a = new Date(from);
  const b = new Date(to);
  return Math.round((Date.UTC(b.getFullYear(), b.getMonth(), b.getDate()) - Date.UTC(a.getFullYear(), a.getMonth(), a.getDate())) / 86_400_000);
}

/** A copy of `value` with every moment and day moved by `days`; a section's bucket worked out again for `today`. */
export function shiftDays<T>(value: T, days: number, today: string): T {
  const walk = (v: unknown): unknown => {
    if (typeof v === "number") return days && Number.isInteger(v) && v >= MIN_MS && v <= MAX_MS ? moveMs(v, days) : v;
    if (typeof v === "string") return days && DAY.test(v) ? moveDay(v, days) : v;
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") {
      const out: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(v)) out[k] = walk(x);
      // a section ahead: its bucket is its day, or its week's Monday, from today (`displayBucket`)
      if (typeof out.bucket === "string" && typeof out.day === "string") out.bucket = displayBucket(out.day, today);
      return out;
    }
    return v;
  };
  return walk(value) as T;
}
