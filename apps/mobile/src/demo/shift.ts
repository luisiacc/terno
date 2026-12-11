import { dayKeyOf, displayBucket } from "@terno/core";

/**
 * Plan 375 (Neon's review, 7; Astra's review, 6): the demo snapshot was taken on a fixed day in London; the phone shows it
 * as if taken today, wherever it is. A moment keeps its London wall clock on the device ("12:00" stays 12:00 PM, never
 * 5:00 AM in Chicago), moved by the whole days from the snapshot's London day to the device's today, so a day's key still
 * names the day its moments fall on. Every moment and day moves: an epoch-ms number in the mail's range, and a
 * "YYYY-MM-DD" string. A week's bucket ("week:YYYY-MM-DD", a Monday) is the projection's, worked out again from its
 * section's moved day.
 */

/** The zone `scripts/demo-snapshot.ts` takes the snapshot in. */
export const SNAPSHOT_ZONE = "Europe/London";

const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** epoch ms between 2020 and 2040: ids, revisions, counts and sizes are far below it */
const MIN_MS = 1_577_836_800_000;
const MAX_MS = 2_208_988_800_000;
const HOUR = 3_600_000;

/** 01:00 UTC on the month's last Sunday: when the UK's clocks change */
const lastSunday = (year: number, month: number): number => {
  const last = new Date(Date.UTC(year, month + 1, 0));
  return Date.UTC(year, month, last.getUTCDate() - last.getUTCDay(), 1);
};

/**
 * London's offset from UTC at `ms`: British Summer Time from March's last Sunday to October's, at 01:00 UTC. The rule, not
 * `Intl`: Hermes' time zone support differs by platform, and the demo only needs this zone.
 */
export function londonOffset(ms: number): number {
  const year = new Date(ms).getUTCFullYear();
  return ms >= lastSunday(year, 2) && ms < lastSunday(year, 9) ? HOUR : 0;
}

/** `ms` read on a London clock, as a Date whose UTC fields are London's */
const inLondon = (ms: number): Date => new Date(ms + londonOffset(ms));

const pad = (n: number) => String(n).padStart(2, "0");

/** The day `ms` falls on in London. */
export function londonDay(ms: number): string {
  const d = inLondon(ms);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** Whole days from the snapshot's London day to the device's day at `now` (a DST change between them is still a day). */
export function daysFromSnapshot(taken: number, now: number): number {
  const [y, m, d] = londonDay(taken).split("-").map(Number);
  const b = new Date(now);
  return Math.round((Date.UTC(b.getFullYear(), b.getMonth(), b.getDate()) - Date.UTC(y!, m! - 1, d!)) / 86_400_000);
}

/** A London moment as the same wall clock on the device, `days` later. */
export function moveMs(ms: number, days: number): number {
  const w = inLondon(ms);
  return new Date(w.getUTCFullYear(), w.getUTCMonth(), w.getUTCDate() + days, w.getUTCHours(), w.getUTCMinutes(), w.getUTCSeconds(), w.getUTCMilliseconds()).getTime();
}

const moveDay = (day: string, days: number): string => {
  const [y, m, d] = day.split("-").map(Number);
  return dayKeyOf(new Date(y!, m! - 1, d! + days, 12).getTime());
};

/** A copy of `value` with every moment and day moved by `days` onto the device's clock; a section's bucket worked out again for `today`. */
export function shiftDays<T>(value: T, days: number, today: string): T {
  const walk = (v: unknown): unknown => {
    if (typeof v === "number") return Number.isInteger(v) && v >= MIN_MS && v <= MAX_MS ? moveMs(v, days) : v;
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
