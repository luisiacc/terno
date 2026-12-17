// Plan 475: an event's times as written, turned into instants and back, and the editor's repeat as an RRULE. A zoned
// time is read on its own zone's clock; a date is its UTC midnight (all-day instances are dates, placed by the client).
// A floating time doesn't reach the store: the editor and imports pin it to this device's zone when it's saved.

import type { CalendarRepeat, CalendarTime } from "@terno/core";
import { firstRepeatDay, parseRule, type Rule } from "@terno/calendar/recurrence";
import { DAY_MS, civilOf, formatDate, formatLocal, parseDate, parseLocal } from "@terno/calendar/wall";
import { zoneTimeline } from "@terno/calendar/zone-time";
import type { EventTimeValue } from "@terno/store";

/** `HH:mm` → `HH:mm:ss` (the engine reads seconds). */
const withSeconds = (local: string) => (local.length === 16 ? `${local}:00` : local);

/** This device's zone (the editor's default, and where a floating time is pinned). */
export function deviceZone(): string {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return zone && zoneTimeline(zone) ? zone : "UTC";
  } catch {
    return "UTC";
  }
}

/** A time as the store keeps it: seconds written out, a floating time pinned to `zone`; null when it isn't one. */
export function storedTime(t: CalendarTime, zone: string): EventTimeValue | null {
  if (t.kind === "date") return parseDate(t.date) === null ? null : { kind: "date", date: t.date };
  const local = withSeconds(t.local);
  if (parseLocal(local) === null) return null;
  const z = t.kind === "zoned" ? t.zone : zone;
  return zoneTimeline(z) ? { kind: "zoned", local, zone: z } : null;
}

/** The instant a stored time names; null when its zone isn't known here. */
export function instantOf(t: EventTimeValue): number | null {
  if (t.kind === "date") {
    const days = parseDate(t.date);
    return days === null ? null : days * DAY_MS;
  }
  const wall = parseLocal(withSeconds(t.local));
  if (wall === null) return null;
  if (t.kind === "floating") return wall;
  const tl = zoneTimeline(t.zone);
  return tl ? tl.instantOf(wall) : null;
}

/** The same kind of time at another instant (an occurrence of a series, shown in the series' own zone). */
export function timeAt(like: EventTimeValue, ms: number): EventTimeValue {
  if (like.kind === "date") return { kind: "date", date: formatDate(Math.floor(ms / DAY_MS)) };
  if (like.kind === "floating") return { kind: "floating", local: formatLocal(ms) };
  const tl = zoneTimeline(like.zone);
  return { kind: "zoned", local: formatLocal(tl ? tl.wallAt(ms) : ms), zone: like.zone };
}

/**
 * The time an occurrence key names (`recurrence.occurrenceKey`): `YYYYMMDD` a date, `YYYYMMDDTHHMMSS` a floating wall
 * time, `…Z` a UTC instant. An override's RECURRENCE-ID, written back the same way it matches.
 */
export function timeOfKey(key: string): EventTimeValue | null {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z?))?$/.exec(key);
  if (!m) return null;
  const date = `${m[1]}-${m[2]}-${m[3]}`;
  if (m[4] === undefined) return parseDate(date) === null ? null : { kind: "date", date };
  const local = `${date}T${m[4]}:${m[5]}:${m[6]}`;
  if (parseLocal(local) === null) return null;
  return m[7] ? { kind: "zoned", local, zone: "UTC" } : { kind: "floating", local };
}

export function anchorRepeat(start: EventTimeValue, end: EventTimeValue, repeat: CalendarRepeat) {
  const day = (t: EventTimeValue) => parseDate(t.kind === "date" ? t.date : t.local.slice(0, 10))!;
  const offset = firstRepeatDay(day(start), repeat) - day(start);
  const shift = (t: EventTimeValue): EventTimeValue => {
    const date = formatDate(day(t) + offset);
    return t.kind === "date" ? { ...t, date } : { ...t, local: date + t.local.slice(10) };
  };
  return offset ? { start: shift(start), end: shift(end) } : { start, end };
}

const DAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"] as const;
const FREQ = { daily: "DAILY", weekly: "WEEKLY", monthly: "MONTHLY", yearly: "YEARLY" } as const;
const FREQ_BACK: Partial<Record<Rule["freq"], CalendarRepeat["freq"]>> = { DAILY: "daily", WEEKLY: "weekly", MONTHLY: "monthly", YEARLY: "yearly" };

const compactUtc = (ms: number) => {
  const c = civilOf(Math.floor(ms / DAY_MS));
  const s = Math.floor((ms - Math.floor(ms / DAY_MS) * DAY_MS) / 1000);
  const p = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${p(c.year, 4)}${p(c.month)}${p(c.day)}T${p(Math.floor(s / 3600))}${p(Math.floor(s / 60) % 60)}${p(s % 60)}Z`;
};

/**
 * The editor's repeat as an RRULE value. "Until" is a day: an all-day series' UNTIL is that date; a timed one's is the
 * day's last second on the series' clock, in UTC (RFC 5545 §3.3.10 asks UTC when DTSTART has a zone).
 */
export function ruleOf(repeat: CalendarRepeat, start: EventTimeValue): string {
  const parts = [`FREQ=${FREQ[repeat.freq]}`];
  if (repeat.interval > 1) parts.push(`INTERVAL=${repeat.interval}`);
  if (repeat.freq === "weekly" && repeat.weekdays?.length) parts.push(`BYDAY=${[...new Set(repeat.weekdays)].sort((a, b) => a - b).map((d) => DAYS[d]).join(",")}`);
  if (repeat.freq === "monthly" && repeat.monthly) parts.push(`BYDAY=${repeat.monthly.week}${DAYS[repeat.monthly.weekday]}`);
  if (repeat.count) parts.push(`COUNT=${repeat.count}`);
  else if (repeat.until) {
    const compactDate = repeat.until.replaceAll("-", "");
    if (start.kind === "date") parts.push(`UNTIL=${compactDate}`);
    else {
      const wall = parseLocal(`${repeat.until}T23:59:59`)!;
      const tl = start.kind === "zoned" ? zoneTimeline(start.zone) : null;
      parts.push(`UNTIL=${start.kind === "floating" ? compactDate + "T235959" : compactUtc(tl ? tl.instantOf(wall) : wall)}`);
    }
  }
  return parts.join(";");
}

/** An RRULE the editor can show as a repeat; null: a custom rule (shown as such, kept as written). */
export function repeatOf(rrule: string, start: EventTimeValue): CalendarRepeat | null {
  const rule = parseRule(rrule);
  if ("kind" in rule) return null;
  const freq = FREQ_BACK[rule.freq];
  if (!freq || rule.bySecond || rule.byMinute || rule.byHour || rule.byMonthDay || rule.byYearDay || rule.byWeekNo || rule.byMonth || rule.bySetPos) return null;
  const out: CalendarRepeat = { freq, interval: rule.interval };
  if (rule.byDay) {
    const [day] = rule.byDay;
    if (freq === "monthly" && rule.byDay.length === 1 && day && [-1, 1, 2, 3, 4, 5].includes(day.n))
      out.monthly = { week: day.n, weekday: day.weekday };
    else if (freq === "weekly" && rule.byDay.every((d) => d.n === 0)) out.weekdays = rule.byDay.map((d) => d.weekday).sort((a, b) => a - b);
    else return null;
  }
  if (rule.count !== null) out.count = rule.count;
  else if (rule.until) {
    const u = rule.until;
    if (u.kind === "date") out.until = formatDate(u.days);
    else if (u.kind === "wall") out.until = formatDate(Math.floor(u.wall / DAY_MS));
    else {
      const tl = start.kind === "zoned" ? zoneTimeline(start.zone) : null;
      out.until = formatDate(Math.floor((tl ? tl.wallAt(u.ms) : u.ms) / DAY_MS));
    }
  }
  return out;
}

/** The series' last instant when its rule ends (COUNT is left to the expander); null when it runs on. */
export function untilOf(rrule: string, start: EventTimeValue): number | null {
  const rule = parseRule(rrule);
  if ("kind" in rule || !rule.until) return null;
  const u = rule.until;
  if (u.kind === "utc") return u.ms;
  if (u.kind === "date") return (u.days + 1) * DAY_MS + 14 * 3_600_000;
  const tl = start.kind === "zoned" ? zoneTimeline(start.zone) : null;
  return tl ? tl.instantOf(u.wall) + 1000 : u.wall + 14 * 3_600_000;
}
