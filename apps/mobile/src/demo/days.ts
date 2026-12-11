/**
 * Plan 375 (Neon's review, 7; Astra's review, 6), plan 376 §5: the demo corpus was written for a fixed morning in London;
 * the phone seeds it as if that morning were today, wherever it is. A moment keeps its London wall clock on the device
 * ("12:00" stays 12:00 PM, never 5:00 AM in Chicago), moved by the whole days from the corpus's London day to the
 * device's today, so a day's key still names the day its moments fall on.
 */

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

/** Whole days from the corpus's London day to the device's day at `now` (a DST change between them is still a day). */
export function daysFromCorpus(taken: number, now: number): number {
  const [y, m, d] = londonDay(taken).split("-").map(Number);
  const b = new Date(now);
  return Math.round((Date.UTC(b.getFullYear(), b.getMonth(), b.getDate()) - Date.UTC(y!, m! - 1, d!)) / 86_400_000);
}

/** A London moment as the same wall clock on the device, `days` later. */
export function moveMs(ms: number, days: number): number {
  const w = inLondon(ms);
  return new Date(w.getUTCFullYear(), w.getUTCMonth(), w.getUTCDate() + days, w.getUTCHours(), w.getUTCMinutes(), w.getUTCSeconds(), w.getUTCMilliseconds()).getTime();
}
