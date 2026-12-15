import { dateStyle, type IcsTime } from "@terno/core";
import { getLocale, t } from "@terno/i18n";

/**
 * Plan 463: when an invitation's event is, as its card says it. The time is the reader's (where the Mac is), and a
 * second line gives the event's own clock when its zone keeps another time; a date is the same day everywhere, and a
 * floating time the same clock time (RFC 5545 §3.3.5), so neither gets one. A zone Terno can't resolve is said as
 * written, with its name, rather than guessed.
 */
export interface EventWhen {
  /** "Wed, Dec 16, 9:00 – 10:00 AM", or the days of an all-day event */
  main: string;
  allDay: boolean;
  /** "3:00 – 4:00 PM (Central European Time)": the event's own clock, when it differs from the reader's */
  other: string | null;
}

const DAY = 86_400_000;

const dayOf = (date: string) => Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)));

function format(opts: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat(dateStyle(getLocale()).tag, opts);
}

const range = (f: Intl.DateTimeFormat, a: number, b: number | null) => (b === null || b <= a ? f.format(a) : f.formatRange(a, b));

/** the year only when it isn't this one (as the list's dates) */
const yearOf = (ms: number, now: number, utc: boolean) => (utc ? new Date(ms).getUTCFullYear() : new Date(ms).getFullYear()) !== new Date(now).getFullYear();

/** A zone's name, as the reader's language says it ("Eastern Time", "hora oriental"); a name Intl doesn't know, as written. */
export function zoneName(zone: string): string {
  if (zone === "UTC") return "UTC";
  try {
    return format({ timeZone: zone, timeZoneName: "longGeneric" }).formatToParts(0).find((p) => p.type === "timeZoneName")?.value ?? zone;
  } catch {
    return zone;
  }
}

export function eventWhen(start: IcsTime | null, end: IcsTime | null, now = Date.now()): EventWhen | null {
  if (!start) return null;
  if (start.kind === "date") {
    const first = dayOf(start.date);
    // DTEND is exclusive: a one-day event ends the next day
    const last = end?.kind === "date" ? dayOf(end.date) - DAY : first;
    const f = format({ timeZone: "UTC", weekday: "short", day: "numeric", month: "short", ...(yearOf(first, now, true) && { year: "numeric" }) });
    return { main: range(f, first, last > first ? last : null), allDay: true, other: null };
  }
  const time = dateStyle(getLocale()).time;
  const stop = end && end.kind === start.kind ? (end.kind === "instant" ? end.ms : end.wall) : null;
  if (start.kind === "instant") {
    const f = format({ weekday: "short", day: "numeric", month: "short", ...(yearOf(start.ms, now, false) && { year: "numeric" }), ...time });
    const main = range(f, start.ms, stop);
    // the event's clock is the reader's: nothing more to say
    const offset = start.wall - start.ms;
    if (offset === -new Date(start.ms).getTimezoneOffset() * 60_000) return { main, allDay: false, other: null };
    const wallEnd = end?.kind === "instant" ? end.wall : null;
    // its own day as well when that isn't the reader's
    const sameDay = new Date(start.wall).getUTCDate() === new Date(start.ms).getDate();
    const g = format({ timeZone: "UTC", ...(!sameDay && { weekday: "short", day: "numeric", month: "short" }), ...time });
    const zone = start.zone ? zoneName(start.zone) : (start.label ?? "UTC");
    return { main, allDay: false, other: t("invitation.otherZone", { time: range(g, start.wall, wallEnd), zone }) };
  }
  // floating or unresolved: the clock as written (read as UTC so the Mac's zone never moves it)
  const f = format({ timeZone: "UTC", weekday: "short", day: "numeric", month: "short", ...(yearOf(start.wall, now, true) && { year: "numeric" }), ...time });
  const main = range(f, start.wall, stop);
  return start.kind === "unresolved" ? { main: t("invitation.otherZone", { time: main, zone: start.label }), allDay: false, other: null } : { main, allDay: false, other: null };
}
