import { dateStyle, type IcsTime } from "@terno/core";
import { getLocale, t } from "@terno/i18n";

/**
 * Plans 464 and 467: when an invitation's event is, as its line says it, on every host. The time is the reader's (where
 * the device is); `elsewhere` says the event's own zone keeps another clock then, so the line can say "your time" (the
 * email's body may give the other). A date is the same day everywhere, and a floating time the same clock time
 * (RFC 5545 §3.3.5), so neither is elsewhere. A zone Terno can't resolve is said as written, with its name, rather than
 * guessed.
 */
export interface EventWhen {
  /** "Wed, Dec 16, 9:00 – 10:00 AM", or the days of an all-day event */
  main: string;
  allDay: boolean;
  /** the event's own zone keeps another clock at that time */
  elsewhere: boolean;
}

const DAY = 86_400_000;

/** Hermes (the phone) has no `formatRange`: the range is then put together by hand */
const RANGES = typeof Intl.DateTimeFormat.prototype.formatRange === "function";

const dayOf = (date: string) => Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)));

const format = (opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(dateStyle(getLocale()).tag, opts);

/**
 * From `a` to `b` in `opts` (null or not after `a`: `a` alone). By hand: the end's time alone when it's the same day,
 * else its date and time (or its date, for days).
 */
function range(opts: Intl.DateTimeFormatOptions, a: number, b: number | null, ranges: boolean, time: Intl.DateTimeFormatOptions | null): string {
  const f = format(opts);
  if (b === null || b <= a) return f.format(a);
  if (ranges) return f.formatRange(a, b);
  const day = format({ timeZone: opts.timeZone, year: "numeric", month: "numeric", day: "numeric" });
  const tail = time && day.format(a) === day.format(b) ? format({ timeZone: opts.timeZone, ...time }).format(b) : f.format(b);
  return `${f.format(a)} – ${tail}`;
}

/** the year only when it isn't this one (as the list's dates) */
const yearOf = (ms: number, now: number, utc: boolean) => (utc ? new Date(ms).getUTCFullYear() : new Date(ms).getFullYear()) !== new Date(now).getFullYear();

/** `ranges`: whether the engine's Intl can format a range (tests try both) */
export function eventWhen(start: IcsTime | null, end: IcsTime | null, now = Date.now(), ranges = RANGES): EventWhen | null {
  if (!start) return null;
  if (start.kind === "date") {
    const first = dayOf(start.date);
    // DTEND is exclusive: a one-day event ends the next day
    const last = end?.kind === "date" ? dayOf(end.date) - DAY : first;
    const opts: Intl.DateTimeFormatOptions = { timeZone: "UTC", weekday: "short", day: "numeric", month: "short", ...(yearOf(first, now, true) && { year: "numeric" }) };
    return { main: range(opts, first, last > first ? last : null, ranges, null), allDay: true, elsewhere: false };
  }
  const time = dateStyle(getLocale()).time;
  const stop = end && end.kind === start.kind ? (end.kind === "instant" ? end.ms : end.wall) : null;
  if (start.kind === "instant") {
    const main = range({ weekday: "short", day: "numeric", month: "short", ...(yearOf(start.ms, now, false) && { year: "numeric" }), ...time }, start.ms, stop, ranges, time);
    // the event's clock against the reader's at that instant
    const elsewhere = start.wall - start.ms !== -new Date(start.ms).getTimezoneOffset() * 60_000;
    return { main, allDay: false, elsewhere };
  }
  // floating or unresolved: the clock as written (read as UTC so the device's zone never moves it)
  const opts: Intl.DateTimeFormatOptions = { timeZone: "UTC", weekday: "short", day: "numeric", month: "short", ...(yearOf(start.wall, now, true) && { year: "numeric" }), ...time };
  const main = range(opts, start.wall, stop, ranges, time);
  return { main: start.kind === "unresolved" ? t("invitation.otherZone", { time: main, zone: start.label }) : main, allDay: false, elsewhere: false };
}
