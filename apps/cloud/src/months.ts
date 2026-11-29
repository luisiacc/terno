/**
 * Plan 307: a yearly subscription's year in months, for the $50 guard. Plain TypeScript with no imports, so the tests
 * check it directly.
 */

/** `anchor` moved `k` months on, at the same day and time (the month's last day where it has no such day), in UTC */
export function monthsOn(anchor: number, k: number): number {
  const d = new Date(anchor);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth() + k;
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return Date.UTC(y, m, Math.min(d.getUTCDate(), last), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds(), d.getUTCMilliseconds());
}

/**
 * The month of a long period that `now` falls in, [from, to): each boundary counted from the start (never from the month
 * before, so a Jan 31 start runs to Feb 28 or 29, then to Mar 31); past the period's end, its last month.
 */
export function monthOf(start: number, end: number, now: number): [number, number] {
  let k = 0;
  // at most a few years of months: a period is a year
  while (k < 60 && monthsOn(start, k + 1) <= now && monthsOn(start, k + 1) < end) k++;
  return [monthsOn(start, k), Math.min(monthsOn(start, k + 1), end)];
}
