// Plan 475: the RFC 5545 recurrence expander (§3.3.10 RECUR, §3.8.5 RDATE/EXDATE/RRULE, RFC 5545's RECURRENCE-ID).
// A series is expanded on its own wall clock, in its own zone, and each occurrence is turned into instants with the
// zone's gap and fold rules (§3.3.5: a time in a gap is read with the offset before it, so it moves forward; a time in a
// fold is the first). Expansion is bounded and resumable: one call does at most `maxSteps` units of work and returns a
// cursor for the next slice (the backend's slicer), and the walk ends where the asked range ends, so a rule that never
// matches (February 30) can't spin. Nothing here throws: a rule it can't read is a typed "unsupported" result.

import type { CalendarRepeat } from "@terno/core";
import { type CalendarEvent, type EventTime, type Instance, isLong } from "./model";
import { DAY_MS, HOUR_MS, MINUTE_MS, type Weekday, civilOf, dayNumber, monthLength, parseDate, parseLocal, splitWall, weekdayOf, yearLength } from "./wall";
import { type ZoneTimeline, zoneTimeline } from "./zone-time";

/** DTSTART counts even when it doesn't match BYDAY. Anchor a newly chosen pattern on its first matching date. */
export function firstRepeatDay(start: number, rule: CalendarRepeat): number {
  if (rule.freq === "weekly" && rule.weekdays?.length) {
    const first = weekdayOf(start);
    return start + Math.min(...rule.weekdays.map((d) => (7 + d - first) % 7));
  }
  if (rule.freq === "monthly" && rule.monthly) {
    const { week, weekday } = rule.monthly;
    // Even a fifth weekday occurs within a year. Look at only that weekday.
    for (let day = start + (7 + weekday - weekdayOf(start)) % 7; day < start + 366; day += 7) {
      const d = civilOf(day);
      if (week === -1 ? d.day + 7 > monthLength(d.year, d.month) : Math.ceil(d.day / 7) === week) return day;
    }
  }
  return start;
}

export type Freq = "YEARLY" | "MONTHLY" | "WEEKLY" | "DAILY" | "HOURLY" | "MINUTELY";

export type Until =
  /** a UTC DATE-TIME (`…Z`): compared with each occurrence's instant */
  | { kind: "utc"; ms: number }
  /** a floating DATE-TIME: compared with each occurrence's wall time */
  | { kind: "wall"; wall: number }
  /** a DATE: every occurrence on or before that day */
  | { kind: "date"; days: number };

export interface ByDay {
  /** 0 for every such weekday, else the nth (negative: from the end) in the month or year */
  n: number;
  weekday: Weekday;
}

export interface Rule {
  freq: Freq;
  interval: number;
  count: number | null;
  until: Until | null;
  bySecond: number[] | null;
  byMinute: number[] | null;
  byHour: number[] | null;
  byDay: ByDay[] | null;
  byMonthDay: number[] | null;
  byYearDay: number[] | null;
  byWeekNo: number[] | null;
  byMonth: number[] | null;
  bySetPos: number[] | null;
  wkst: Weekday;
}

export type UnsupportedReason =
  /** not a RECUR value, or a part out of its range */
  | "rule"
  /** SECONDLY, or a frequency an all-day series can't have (HOURLY on dates) */
  | "frequency"
  /** a rule part Terno doesn't expand (RSCALE, SKIP: RFC 7529) */
  | "part"
  /** a zone the runtime doesn't know */
  | "zone"
  /** a start, end or date that isn't one */
  | "time";

export interface Unsupported {
  kind: "unsupported";
  reason: UnsupportedReason;
  detail: string;
}

const unsupported = (reason: UnsupportedReason, detail: string): Unsupported => ({ kind: "unsupported", reason, detail });

const WEEKDAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"] as const;
const FREQS = new Set<string>(["YEARLY", "MONTHLY", "WEEKLY", "DAILY", "HOURLY", "MINUTELY"]);

function intList(v: string, min: number, max: number, signed: boolean): number[] | null {
  const out: number[] = [];
  for (const part of v.split(",")) {
    if (!/^[+-]?\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    const abs = Math.abs(n);
    if ((!signed && n < 0) || abs < min || abs > max || (signed && n === 0)) return null;
    out.push(n);
  }
  return out;
}

/** An RRULE value (`FREQ=WEEKLY;BYDAY=MO,WE`) read; unknown x-names are ignored, RFC 7529's parts are unsupported. */
export function parseRule(value: string): Rule | Unsupported {
  const parts = new Map<string, string>();
  for (const raw of value.trim().replace(/^RRULE:/i, "").split(";")) {
    if (!raw) continue;
    const eq = raw.indexOf("=");
    if (eq <= 0) return unsupported("rule", `not a rule part: ${raw}`);
    const key = raw.slice(0, eq).trim().toUpperCase();
    if (parts.has(key)) return unsupported("rule", `${key} twice`);
    parts.set(key, raw.slice(eq + 1).trim().toUpperCase());
  }
  const freq = parts.get("FREQ");
  if (!freq) return unsupported("rule", "no FREQ");
  if (freq === "SECONDLY") return unsupported("frequency", freq);
  if (!FREQS.has(freq)) return unsupported("rule", `FREQ=${freq}`);
  const rule: Rule = { freq: freq as Freq, interval: 1, count: null, until: null, bySecond: null, byMinute: null, byHour: null, byDay: null, byMonthDay: null, byYearDay: null, byWeekNo: null, byMonth: null, bySetPos: null, wkst: 1 };
  for (const [key, v] of parts) {
    switch (key) {
      case "FREQ":
        break;
      case "INTERVAL":
      case "COUNT": {
        if (!/^\d{1,9}$/.test(v) || Number(v) < 1) return unsupported("rule", `${key}=${v}`);
        if (key === "INTERVAL") rule.interval = Number(v);
        else rule.count = Number(v);
        break;
      }
      case "UNTIL": {
        const until = untilOf(v);
        if (!until) return unsupported("rule", `UNTIL=${v}`);
        rule.until = until;
        break;
      }
      case "BYSECOND":
      case "BYMINUTE":
      case "BYHOUR":
      case "BYMONTHDAY":
      case "BYYEARDAY":
      case "BYWEEKNO":
      case "BYMONTH":
      case "BYSETPOS": {
        const [min, max, signed] = ({ BYSECOND: [0, 60, false], BYMINUTE: [0, 59, false], BYHOUR: [0, 23, false], BYMONTHDAY: [1, 31, true], BYYEARDAY: [1, 366, true], BYWEEKNO: [1, 53, true], BYMONTH: [1, 12, false], BYSETPOS: [1, 366, true] } as const)[key];
        const list = intList(v, min, max, signed);
        if (!list) return unsupported("rule", `${key}=${v}`);
        const field = ({ BYSECOND: "bySecond", BYMINUTE: "byMinute", BYHOUR: "byHour", BYMONTHDAY: "byMonthDay", BYYEARDAY: "byYearDay", BYWEEKNO: "byWeekNo", BYMONTH: "byMonth", BYSETPOS: "bySetPos" } as const)[key];
        rule[field] = list;
        break;
      }
      case "BYDAY": {
        const days: ByDay[] = [];
        for (const part of v.split(",")) {
          const m = /^([+-]?\d{1,2})?(SU|MO|TU|WE|TH|FR|SA)$/.exec(part);
          const n = m?.[1] ? Number(m[1]) : 0;
          if (!m || Math.abs(n) > 53 || (m[1] && n === 0)) return unsupported("rule", `BYDAY=${v}`);
          days.push({ n, weekday: WEEKDAYS.indexOf(m[2] as (typeof WEEKDAYS)[number]) as Weekday });
        }
        rule.byDay = days;
        break;
      }
      case "WKST": {
        const i = WEEKDAYS.indexOf(v as (typeof WEEKDAYS)[number]);
        if (i < 0) return unsupported("rule", `WKST=${v}`);
        rule.wkst = i as Weekday;
        break;
      }
      case "RSCALE":
      case "SKIP":
        return unsupported("part", key);
      default:
        if (!key.startsWith("X-")) return unsupported("rule", `unknown part ${key}`);
    }
  }
  return rule;
}

function untilOf(v: string): Until | null {
  const d = /^(\d{4})(\d{2})(\d{2})$/.exec(v);
  if (d) {
    const days = parseDate(`${d[1]}-${d[2]}-${d[3]}`);
    return days === null ? null : { kind: "date", days };
  }
  const t = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/.exec(v);
  if (!t) return null;
  const wall = parseLocal(`${t[1]}-${t[2]}-${t[3]}T${t[4]}:${t[5]}:${t[6]}`);
  if (wall === null) return null;
  return t[7] ? { kind: "utc", ms: wall } : { kind: "wall", wall };
}

// ——— resolving times ———

/** How a series' times become instants: its own zone for zoned times, `floatingZone` for floating times and dates. */
interface Clock {
  kind: EventTime["kind"];
  timeline: ZoneTimeline;
}

/** An EventTime's wall time (a date's midnight); null when it isn't one. */
export function wallOf(t: EventTime): number | null {
  if (t.kind === "date") {
    const days = parseDate(t.date);
    return days === null ? null : days * DAY_MS;
  }
  return parseLocal(t.local);
}

function clockOf(t: EventTime, floating: ZoneTimeline): Clock | null {
  if (t.kind !== "zoned") return { kind: t.kind, timeline: floating };
  const timeline = zoneTimeline(t.zone);
  return timeline && { kind: "zoned", timeline };
}

const pad = (n: number) => String(n).padStart(2, "0");

/** `YYYYMMDD[THHMMSS[Z]]` of a wall time (or a UTC instant). */
function compact(wall: number, withTime: boolean, utc: boolean): string {
  const { days, ms } = splitWall(wall);
  const c = civilOf(days);
  const date = `${String(c.year).padStart(4, "0")}${pad(c.month)}${pad(c.day)}`;
  if (!withTime) return date;
  const s = Math.floor(ms / 1000);
  return `${date}T${pad(Math.floor(s / 3600))}${pad(Math.floor(s / 60) % 60)}${pad(s % 60)}${utc ? "Z" : ""}`;
}

/**
 * Which occurrence a time names, the same however it was written: a zoned time's UTC instant (`19970902T130000Z`, so a
 * RECURRENCE-ID in another zone or in UTC still matches), a floating time's wall time, a date as `YYYYMMDD`. Null when
 * the time isn't one or its zone is unknown.
 */
export function occurrenceKey(t: EventTime): string | null {
  const wall = wallOf(t);
  if (wall === null) return null;
  if (t.kind === "date") return compact(wall, false, false);
  if (t.kind === "floating") return compact(wall, true, false);
  const tl = zoneTimeline(t.zone);
  return tl ? compact(tl.instantOf(wall), true, true) : null;
}

// ——— the series, prepared ———

export interface Series {
  /** null for overrides whose series isn't known (an invitation to one occurrence) */
  master: CalendarEvent | null;
  overrides: readonly CalendarEvent[];
}

export interface ExpandOptions {
  /** where floating times and all-day dates are placed; default UTC (their wall time read as UTC) */
  floatingZone?: string;
  /** units of work per call (a candidate day looked at, an occurrence made); default 2048 */
  maxSteps?: number;
}

/** Plain data, so a slice can be handed back however the caller keeps it. */
export interface ExpandCursor {
  /** the period of the rule (0 = DTSTART's) */
  period: number;
  /** the next item in that period */
  item: number;
  /** occurrences of the rule counted so far (COUNT includes DTSTART) */
  counted: number;
}

export interface ExpandBatch {
  kind: "ok";
  /** in start order within the batch; the first batch also carries DTSTART, the RDATEs and the overrides in range */
  instances: Instance[];
  /** where the next call continues; null once the range is done */
  cursor: ExpandCursor | null;
  /** units of work this call took */
  steps: number;
}

const MAX_RDATES = 1000;
const DEFAULT_STEPS = 2048;
/** offsets reach ±14 h and a gap moves a time an hour: two days of slack covers any wall-to-instant difference */
const SLACK_MS = 2 * DAY_MS;

interface Prepared {
  master: CalendarEvent | null;
  overrides: readonly CalendarEvent[];
  clock: Clock | null;
  floating: ZoneTimeline;
  dtWall: number;
  /** length: elapsed ms for times (RFC 5545 §3.8.5.3: DTEND's exact duration), days for dates */
  durationMs: number;
  durationDays: number;
  rule: Rule | null;
  /** the rule's day filters, as lookups */
  filter: DayFilter | null;
  /** ms into the day of each time a day-or-longer period yields, sorted */
  times: number[];
  /** occurrences that aren't the rule's own: excluded, replaced, or added */
  excluded: Set<string>;
  replaced: Set<string>;
  added: Set<string>;
  rdateWalls: number[];
}

interface DayFilter {
  months: boolean[] | null;
  monthDays: { pos: boolean[]; neg: boolean[] } | null;
  yearDays: { pos: boolean[]; neg: boolean[] } | null;
  weekNos: { pos: boolean[]; neg: boolean[] } | null;
  /** plain weekdays */
  weekdays: boolean[] | null;
  /** nth weekdays: [weekday] → positive and negative ordinals */
  nth: { pos: boolean[]; neg: boolean[] }[] | null;
  /** ordinals count within the month (MONTHLY, or YEARLY with BYMONTH), else within the year */
  nthInMonth: boolean;
}

function signedLookup(values: readonly number[], size: number) {
  const pos = Array.from({ length: size + 1 }, () => false);
  const neg = Array.from({ length: size + 1 }, () => false);
  for (const v of values) (v > 0 ? pos : neg)[Math.abs(v)] = true;
  return { pos, neg };
}

function prepareRule(rule: Rule, dtWall: number, isDate: boolean): { filter: DayFilter; times: number[]; rule: Rule } | Unsupported {
  if (isDate && (rule.freq === "HOURLY" || rule.freq === "MINUTELY")) return unsupported("frequency", `${rule.freq} on dates`);
  const { days: dtDays, ms: dtMs } = splitWall(dtWall);
  const dt = civilOf(dtDays);
  const r: Rule = { ...rule };
  // RFC 5545 §3.3.10: parts left out take their value from DTSTART
  if (!r.byWeekNo && !r.byYearDay && !r.byMonthDay && !r.byDay) {
    if (r.freq === "YEARLY") {
      r.byMonth ??= [dt.month];
      r.byMonthDay = [dt.day];
    } else if (r.freq === "MONTHLY") r.byMonthDay = [dt.day];
    else if (r.freq === "WEEKLY") r.byDay = [{ n: 0, weekday: weekdayOf(dtDays) }];
  }
  const ordinals = r.byDay?.filter((d) => d.n !== 0) ?? [];
  // ordinals mean something in MONTHLY and YEARLY (not with BYWEEKNO); elsewhere RFC 5545 forbids them: read as plain
  const ordinalsCount = (r.freq === "MONTHLY" || r.freq === "YEARLY") && !r.byWeekNo;
  const plain = r.byDay?.filter((d) => d.n === 0 || !ordinalsCount) ?? [];
  const filter: DayFilter = {
    months: r.byMonth ? Array.from({ length: 13 }, (_, m) => r.byMonth!.includes(m)) : null,
    monthDays: r.byMonthDay ? signedLookup(r.byMonthDay, 31) : null,
    yearDays: r.byYearDay ? signedLookup(r.byYearDay, 366) : null,
    weekNos: r.byWeekNo ? signedLookup(r.byWeekNo, 53) : null,
    weekdays: r.byDay ? Array.from({ length: 7 }, (_, w) => plain.some((d) => d.weekday === w)) : null,
    nth: ordinalsCount && ordinals.length ? Array.from({ length: 7 }, (_, w) => signedLookup(ordinals.filter((d) => d.weekday === w).map((d) => d.n), 53)) : null,
    nthInMonth: r.freq === "MONTHLY" || !!r.byMonth,
  };
  // the times of day a DAILY-or-longer period yields (an all-day series has one: midnight)
  let times = [0];
  if (!isDate) {
    const h = r.byHour ?? [Math.floor(dtMs / HOUR_MS)];
    const mi = r.byMinute ?? [Math.floor(dtMs / MINUTE_MS) % 60];
    const s = (r.bySecond ?? [Math.floor(dtMs / 1000) % 60]).filter((x) => x < 60);
    times = [];
    for (const hh of h) for (const mm of mi) for (const ss of s) times.push(((hh * 60 + mm) * 60 + ss) * 1000);
    times = [...new Set(times)].sort((a, b) => a - b);
  }
  return { filter, times, rule: r };
}

/** Whether a day passes the rule's BYxxx filters. */
function dayPasses(f: DayFilter, days: number, wkst: Weekday): boolean {
  const c = civilOf(days);
  if (f.months && !f.months[c.month]) return false;
  const mlen = monthLength(c.year, c.month);
  if (f.monthDays && !f.monthDays.pos[c.day] && !f.monthDays.neg[mlen - c.day + 1]) return false;
  const ylen = yearLength(c.year);
  const yday = days - dayNumber(c.year, 1, 1) + 1;
  if (f.yearDays && !f.yearDays.pos[yday] && !f.yearDays.neg[ylen - yday + 1]) return false;
  const wd = weekdayOf(days);
  if (f.weekNos) {
    const { week, weeks } = weekNumber(days, wd, wkst);
    if (!f.weekNos.pos[week] && !f.weekNos.neg[weeks - week + 1]) return false;
  }
  if (f.weekdays || f.nth) {
    let ok = !!f.weekdays?.[wd];
    if (!ok && f.nth) {
      const n = f.nth[wd]!;
      const [index, length] = f.nthInMonth ? [c.day, mlen] : [yday, ylen];
      ok = n.pos[Math.floor((index - 1) / 7) + 1]! || n.neg[Math.floor((length - index) / 7) + 1]!;
    }
    if (!ok) return false;
  }
  return true;
}

/** RFC 5545's week number (week 1 has at least four days of the year, weeks start on WKST) and that year's week count. */
function weekNumber(days: number, wd: Weekday, wkst: Weekday): { week: number; weeks: number } {
  const start = days - ((wd - wkst + 7) % 7);
  const year = civilOf(start + 3).year;
  const first = week1Start(year, wkst);
  return { week: (start - first) / 7 + 1, weeks: (week1Start(year + 1, wkst) - first) / 7 };
}

function week1Start(year: number, wkst: Weekday): number {
  const jan4 = dayNumber(year, 1, 4);
  return jan4 - ((weekdayOf(jan4) - wkst + 7) % 7);
}

function prepare(series: Series, opts: ExpandOptions): Prepared | Unsupported {
  const floating = zoneTimeline(opts.floatingZone ?? "UTC");
  if (!floating) return unsupported("zone", opts.floatingZone ?? "");
  const master = series.master;
  const base = { master, overrides: series.overrides, floating, excluded: new Set<string>(), replaced: new Set<string>(), added: new Set<string>(), rdateWalls: [] as number[] };
  for (const o of series.overrides) {
    const key = o.recurrenceId && occurrenceKey(o.recurrenceId);
    if (key) base.replaced.add(key);
  }
  if (!master) return { ...base, clock: null, dtWall: 0, durationMs: 0, durationDays: 0, rule: null, filter: null, times: [] };
  const clock = clockOf(master.start, floating);
  if (!clock) return unsupported("zone", master.start.kind === "zoned" ? master.start.zone : "");
  const dtWall = wallOf(master.start);
  const endWall = wallOf(master.end);
  if (dtWall === null || endWall === null) return unsupported("time", "start or end");
  let durationMs = 0;
  let durationDays = 0;
  if (master.start.kind === "date") durationDays = Math.max(1, Math.round((endWall - dtWall) / DAY_MS));
  else {
    const endClock = clockOf(master.end, floating);
    if (!endClock) return unsupported("zone", master.end.kind === "zoned" ? master.end.zone : "");
    durationMs = Math.max(0, endClock.timeline.instantOf(endWall) - clock.timeline.instantOf(dtWall));
  }
  const rec = master.recurrence;
  let rule: Rule | null = null;
  let filter: DayFilter | null = null;
  let times: number[] = [];
  if (rec?.rrule) {
    const parsed = parseRule(rec.rrule);
    if ("kind" in parsed) return parsed;
    const ready = prepareRule(parsed, dtWall, master.start.kind === "date");
    if ("kind" in ready) return ready;
    ({ rule, filter, times } = ready);
  }
  for (const ex of rec?.exdates ?? []) {
    const key = occurrenceKey(ex);
    if (key) base.excluded.add(key);
  }
  const p: Prepared = { ...base, clock, dtWall, durationMs, durationDays, rule, filter, times };
  for (const rd of (rec?.rdates ?? []).slice(0, MAX_RDATES)) {
    const wall = rdateWall(p, rd);
    if (wall === null) continue;
    p.rdateWalls.push(wall);
    p.added.add(keyOfWall(p, wall));
  }
  p.rdateWalls.sort((a, b) => a - b);
  return p;
}

/** An RDATE on the series' own clock (a date on a timed series takes DTSTART's time; a time on a date series, its day). */
function rdateWall(p: Prepared, t: EventTime): number | null {
  const wall = wallOf(t);
  if (wall === null || !p.clock) return null;
  if (p.clock.kind === "date") return Math.floor(wall / DAY_MS) * DAY_MS;
  if (t.kind === "date") return wall + splitWall(p.dtWall).ms;
  if (t.kind === "zoned" && p.clock.kind === "zoned") {
    const tl = zoneTimeline(t.zone);
    return tl ? p.clock.timeline.wallAt(tl.instantOf(wall)) : null;
  }
  return wall;
}

function keyOfWall(p: Prepared, wall: number): string {
  return keyOf(p, wall, p.clock!.kind === "zoned" ? p.clock!.timeline.instantOf(wall) : wall);
}

function keyOf(p: Prepared, wall: number, startMs: number): string {
  if (p.clock!.kind === "date") return compact(wall, false, false);
  if (p.clock!.kind === "floating") return compact(wall, true, false);
  return compact(startMs, true, true);
}

/** The occurrence at a wall time of the series' clock, its key made only when it's wanted (it's in range). */
function occurrenceOf(p: Prepared, wall: number): Instance {
  let startMs: number;
  let endMs: number;
  if (p.clock!.kind === "date") {
    startMs = p.floating.instantOf(wall);
    endMs = p.floating.instantOf(wall + p.durationDays * DAY_MS);
  } else {
    startMs = p.clock!.timeline.instantOf(wall);
    endMs = startMs + p.durationMs;
  }
  return { eventId: p.master!.id, occurrenceKey: "", startMs, endMs, allDay: p.clock!.kind === "date", long: isLong(startMs, endMs) };
}

function overrideInstance(p: Prepared, o: CalendarEvent): Instance | null {
  const key = o.recurrenceId ? occurrenceKey(o.recurrenceId) : null;
  const sw = wallOf(o.start);
  const ew = wallOf(o.end);
  const sc = clockOf(o.start, p.floating);
  const ec = clockOf(o.end, p.floating);
  if (!key || sw === null || ew === null || !sc || !ec) return null;
  const startMs = sc.timeline.instantOf(sw);
  const endMs = Math.max(startMs, ec.timeline.instantOf(ew));
  return { eventId: o.id, occurrenceKey: key, startMs, endMs, allDay: o.start.kind === "date", long: isLong(startMs, endMs) };
}

/** Half-open overlap; an instant event (no length) is in the range when it starts in it. */
function overlaps(i: Instance, fromMs: number, toMs: number): boolean {
  return i.endMs > i.startMs ? i.startMs < toMs && i.endMs > fromMs : i.startMs >= fromMs && i.startMs < toMs;
}

/** Whether a rule occurrence at `wall` is past UNTIL. */
function pastUntil(p: Prepared, until: Until, wall: number): boolean {
  switch (until.kind) {
    case "date":
      return Math.floor(wall / DAY_MS) > until.days;
    case "wall":
      return wall > until.wall;
    case "utc":
      // a date series compares its day's wall time; a timed one its instant (converted only near UNTIL)
      if (p.clock!.kind === "date" || wall < until.ms - SLACK_MS) return wall > until.ms;
      return p.clock!.timeline.instantOf(wall) > until.ms;
  }
}

/** The first period (wall time) and how many items it has. */
interface Period {
  startWall: number;
  /** candidate days that passed the filters */
  days: number[];
  /** times of day for each; per-period for HOURLY and MINUTELY */
  times: number[];
  /** BYSETPOS's picks as indexes into days × times, sorted; null: every item */
  picks: number[] | null;
  /** units of work it took */
  cost: number;
}

function periodOf(p: Prepared, k: number): Period {
  const r = p.rule!;
  const f = p.filter!;
  const { days: dtDays, ms: dtMs } = splitWall(p.dtWall);
  const step = k * r.interval;
  let first: number;
  let count: number;
  let times = p.times;
  let startWall: number;
  switch (r.freq) {
    case "YEARLY": {
      const year = civilOf(dtDays).year + step;
      first = dayNumber(year, 1, 1);
      count = yearLength(year);
      startWall = first * DAY_MS;
      break;
    }
    case "MONTHLY": {
      const dt = civilOf(dtDays);
      const index = dt.year * 12 + dt.month - 1 + step;
      const year = Math.floor(index / 12);
      const month = (index % 12) + 1;
      first = dayNumber(year, month, 1);
      count = monthLength(year, month);
      startWall = first * DAY_MS;
      break;
    }
    case "WEEKLY":
      first = dtDays - ((weekdayOf(dtDays) - r.wkst + 7) % 7) + 7 * step;
      count = 7;
      startWall = first * DAY_MS;
      break;
    case "DAILY":
      first = dtDays + step;
      count = 1;
      startWall = first * DAY_MS;
      break;
    case "HOURLY":
    case "MINUTELY": {
      const unit = r.freq === "HOURLY" ? HOUR_MS : MINUTE_MS;
      startWall = Math.floor(p.dtWall / unit) * unit + step * unit;
      const { days, ms } = splitWall(startWall);
      first = days;
      count = 1;
      const hour = Math.floor(ms / HOUR_MS);
      const minute = Math.floor(ms / MINUTE_MS) % 60;
      const sec = (r.bySecond ?? [Math.floor(dtMs / 1000) % 60]).filter((x) => x < 60).sort((a, b) => a - b);
      times = [];
      if (!r.byHour || r.byHour.includes(hour)) {
        if (r.freq === "HOURLY") {
          const minutes = [...new Set(r.byMinute ?? [Math.floor(dtMs / MINUTE_MS) % 60])].sort((a, b) => a - b);
          for (const mm of minutes) for (const ss of sec) times.push(((hour * 60 + mm) * 60 + ss) * 1000);
        } else if (!r.byMinute || r.byMinute.includes(minute)) for (const ss of sec) times.push(((hour * 60 + minute) * 60 + ss) * 1000);
      }
      break;
    }
  }
  const days: number[] = [];
  // a YEARLY period with BYMONTH looks only at those months
  if (r.freq === "YEARLY" && f.months) {
    const year = civilOf(first).year;
    for (let m = 1; m <= 12; m++) {
      if (!f.months[m]) continue;
      const d0 = dayNumber(year, m, 1);
      const len = monthLength(year, m);
      for (let d = d0; d < d0 + len; d++) if (dayPasses(f, d, r.wkst)) days.push(d);
    }
  } else for (let d = first; d < first + count; d++) if (dayPasses(f, d, r.wkst)) days.push(d);
  let picks: number[] | null = null;
  if (r.bySetPos) {
    const n = days.length * times.length;
    picks = [...new Set(r.bySetPos.map((pos) => (pos > 0 ? pos - 1 : n + pos)).filter((i) => i >= 0 && i < n))].sort((a, b) => a - b);
  }
  return { startWall, days, times, picks, cost: 1 + Math.ceil(count / 4) };
}

/** The first period that can hold an occurrence overlapping `fromWall` (a rule without COUNT can skip ahead to it). */
function firstPeriodFor(p: Prepared, fromWall: number): number {
  const r = p.rule!;
  const { days: dtDays } = splitWall(p.dtWall);
  if (fromWall <= p.dtWall) return 0;
  const { days } = splitWall(fromWall);
  let units: number;
  switch (r.freq) {
    case "YEARLY":
      units = civilOf(days).year - civilOf(dtDays).year;
      break;
    case "MONTHLY": {
      const a = civilOf(days);
      const b = civilOf(dtDays);
      units = a.year * 12 + a.month - (b.year * 12 + b.month);
      break;
    }
    case "WEEKLY":
      units = Math.floor((days - (dtDays - ((weekdayOf(dtDays) - r.wkst + 7) % 7))) / 7);
      break;
    case "DAILY":
      units = days - dtDays;
      break;
    case "HOURLY":
      units = Math.floor(fromWall / HOUR_MS) - Math.floor(p.dtWall / HOUR_MS);
      break;
    case "MINUTELY":
      units = Math.floor(fromWall / MINUTE_MS) - Math.floor(p.dtWall / MINUTE_MS);
      break;
  }
  return Math.max(0, Math.floor(units / r.interval));
}

export type PreparedSeries = { kind: "prepared"; prepared: Prepared };

/** A series checked and made ready once, for a caller that expands it over several slices. */
export function prepareSeries(series: Series, opts: ExpandOptions = {}): PreparedSeries | Unsupported {
  try {
    const p = prepare(series, opts);
    return "kind" in p ? p : { kind: "prepared", prepared: p };
  } catch (e) {
    return unsupported("rule", e instanceof Error ? e.message : "unreadable");
  }
}

/**
 * The series' occurrences overlapping `[fromMs, toMs)`, at most `maxSteps` units of work at a time: call again with
 * the returned cursor until it is null. An excluded (EXDATE) or replaced (an override's RECURRENCE-ID) occurrence is left
 * out; an override shows in its own time, a cancelled one not at all.
 */
export function expandSeries(series: Series | PreparedSeries, fromMs: number, toMs: number, opts: ExpandOptions & { cursor?: ExpandCursor | null } = {}): ExpandBatch | Unsupported {
  const ready = "kind" in series ? series : prepareSeries(series, opts);
  if (ready.kind === "unsupported") return ready;
  try {
    return expand(ready.prepared, fromMs, toMs, opts.cursor ?? null, Math.max(1, opts.maxSteps ?? DEFAULT_STEPS));
  } catch (e) {
    return unsupported("rule", e instanceof Error ? e.message : "unexpandable");
  }
}

function expand(p: Prepared, fromMs: number, toMs: number, cursor: ExpandCursor | null, maxSteps: number): ExpandBatch {
  const out: Instance[] = [];
  let steps = 0;
  const keep = (i: Instance | null) => {
    if (i && overlaps(i, fromMs, toMs)) out.push(i);
  };
  const sorted = (): Instance[] => out.sort((a, b) => a.startMs - b.startMs || (a.occurrenceKey < b.occurrenceKey ? -1 : 1));
  if (!cursor) {
    // what isn't the rule's own stream comes first: overrides, DTSTART, RDATEs
    for (const o of p.overrides) {
      steps++;
      const key = o.recurrenceId && occurrenceKey(o.recurrenceId);
      if (o.status === "cancelled" || !key || p.excluded.has(key)) continue;
      keep(overrideInstance(p, o));
    }
    if (p.master) {
      const extras = [p.dtWall, ...p.rdateWalls];
      const seen = new Set<string>();
      for (const wall of extras) {
        steps++;
        const inst = occurrenceOf(p, wall);
        const key = keyOf(p, wall, inst.startMs);
        if (seen.has(key) || p.excluded.has(key) || p.replaced.has(key)) continue;
        seen.add(key);
        inst.occurrenceKey = key;
        keep(inst);
      }
    }
    if (!p.master || !p.rule) return { kind: "ok", instances: sorted(), cursor: null, steps };
    const span = p.clock!.kind === "date" ? p.durationDays * DAY_MS : p.durationMs;
    // without COUNT nothing before the range needs walking; with it, every occurrence from DTSTART counts
    const period = p.rule.count === null ? firstPeriodFor(p, fromMs - span - SLACK_MS) : 0;
    cursor = { period, item: 0, counted: 1 };
  }
  const r = p.rule!;
  const stopWall = toMs + SLACK_MS;
  let { period: k, item, counted } = cursor;
  // every call moves on by at least one item or period, however small the budget, so slices always finish
  let progressed = false;
  while (steps < maxSteps || !progressed) {
    const period = periodOf(p, k);
    steps += period.cost;
    if (period.startWall > stopWall) return { kind: "ok", instances: sorted(), cursor: null, steps };
    if (r.until && period.startWall > (r.until.kind === "date" ? (r.until.days + 1) * DAY_MS : r.until.kind === "wall" ? r.until.wall : r.until.ms + SLACK_MS)) return { kind: "ok", instances: sorted(), cursor: null, steps };
    const total = period.picks ? period.picks.length : period.days.length * period.times.length;
    for (; item < total; item++) {
      if (progressed && steps >= maxSteps) return { kind: "ok", instances: sorted(), cursor: { period: k, item, counted }, steps };
      steps++;
      progressed = true;
      const index = period.picks ? period.picks[item]! : item;
      const wall = period.days[Math.floor(index / period.times.length)]! * DAY_MS + period.times[index % period.times.length]!;
      // DTSTART is the first occurrence and already counted; the rule's own copy of it (or anything before it) isn't another
      if (wall <= p.dtWall) continue;
      if (r.until && pastUntil(p, r.until, wall)) return { kind: "ok", instances: sorted(), cursor: null, steps };
      if (r.count !== null && counted >= r.count) return { kind: "ok", instances: sorted(), cursor: null, steps };
      counted++;
      if (wall > stopWall) return { kind: "ok", instances: sorted(), cursor: null, steps };
      const inst = occurrenceOf(p, wall);
      if (!overlaps(inst, fromMs, toMs)) continue;
      inst.occurrenceKey = keyOf(p, wall, inst.startMs);
      if (p.excluded.has(inst.occurrenceKey) || p.replaced.has(inst.occurrenceKey) || p.added.has(inst.occurrenceKey)) continue;
      out.push(inst);
    }
    k++;
    item = 0;
    progressed = true;
  }
  return { kind: "ok", instances: sorted(), cursor: { period: k, item, counted }, steps };
}

/** Every occurrence in the range at once, for tests and small callers (still bounded by the range). */
export function expandAll(series: Series, fromMs: number, toMs: number, opts: ExpandOptions = {}): Instance[] | Unsupported {
  const ready = prepareSeries(series, opts);
  if (ready.kind === "unsupported") return ready;
  const all: Instance[] = [];
  let cursor: ExpandCursor | null = null;
  do {
    const batch = expandSeries(ready, fromMs, toMs, { ...opts, cursor });
    if (batch.kind === "unsupported") return batch;
    all.push(...batch.instances);
    cursor = batch.cursor;
  } while (cursor);
  return all.sort((a, b) => a.startMs - b.startMs);
}
