// Plan 475: the model's events as an iCalendar file (RFC 5545): an export (PUBLISH) or an organizer's iTIP message
// (REQUEST, CANCEL; RFC 5546). Every property is written from the model's fields, never copied, so no value can carry a
// line break into another property; lines fold at 75 octets. Each zone a time names gets a VTIMEZONE (RFC 5545 §3.6.5
// requires one per TZID), generated from the runtime's zone data over the span the events cover, and as a yearly rule
// for a zone whose changes are regular, so a series without an end stays placed.

import { fold, icsStamp, propLine } from "@terno/core";
import type { Alert, Attendee, CalendarEvent, EventTime, Person } from "./model";
import { parseRule } from "./recurrence";
import { DAY_MS, civilOf, dayNumber, monthLength, parseDate, parseLocal, splitWall, weekdayOf } from "./wall";
import { type Transition, type ZoneTimeline, zoneTimeline } from "./zone-time";

export type IcalMethod = "PUBLISH" | "REQUEST" | "CANCEL";

export interface WriteOptions {
  method: IcalMethod;
  /** DTSTAMP: when the message or export was made */
  nowMs: number;
  /** X-WR-CALNAME, for an export */
  name?: string;
}

type Params = Record<string, readonly string[]>;

/** TEXT escaped (RFC 5545 §3.3.11). */
export function escapeText(v: string): string {
  return v.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r\n|\r|\n/g, "\\n");
}

const pad = (n: number, w = 2) => String(n).padStart(w, "0");

/** A wall time as `YYYYMMDDTHHMMSS`, a day as `YYYYMMDD`. */
function compactWall(wall: number): string {
  const { days, ms } = splitWall(wall);
  const s = Math.floor(ms / 1000);
  return `${compactDay(days)}T${pad(Math.floor(s / 3600))}${pad(Math.floor(s / 60) % 60)}${pad(s % 60)}`;
}

function compactDay(days: number): string {
  const c = civilOf(days);
  return `${pad(c.year, 4)}${pad(c.month)}${pad(c.day)}`;
}

const isUtc = (zone: string) => zone === "UTC" || zone === "Etc/UTC";

/** A DATE or DATE-TIME property for a time; null when the time isn't one. */
function timeProp(name: string, t: EventTime): string | null {
  if (t.kind === "date") {
    const days = parseDate(t.date);
    return days === null ? null : propLine({ name, params: { VALUE: ["DATE"] }, value: compactDay(days) });
  }
  const wall = parseLocal(t.local);
  if (wall === null) return null;
  if (t.kind === "floating") return propLine({ name, params: {}, value: compactWall(wall) });
  if (isUtc(t.zone)) return propLine({ name, params: {}, value: `${compactWall(wall)}Z` });
  return propLine({ name, params: { TZID: [t.zone] }, value: compactWall(wall) });
}

function mailto(email: string): string {
  return `mailto:${email}`;
}

function personProp(name: string, p: Person, extra: Params = {}): string | null {
  if (!p.email) return null;
  const params: Params = { ...(p.name ? { CN: [p.name] } : {}), ...extra };
  return propLine({ name, params, value: mailto(p.email) });
}

const PARTSTAT: Readonly<Record<string, string>> = { "needs-action": "NEEDS-ACTION", accepted: "ACCEPTED", tentative: "TENTATIVE", declined: "DECLINED", delegated: "DELEGATED" };
const ROLE: Readonly<Record<string, string>> = { chair: "CHAIR", required: "REQ-PARTICIPANT", optional: "OPT-PARTICIPANT", "non-participant": "NON-PARTICIPANT" };
const STATUS: Readonly<Record<string, string>> = { confirmed: "CONFIRMED", tentative: "TENTATIVE", cancelled: "CANCELLED" };
const ACTION: Readonly<Record<string, string>> = { display: "DISPLAY", audio: "AUDIO", email: "EMAIL" };

function attendeeProp(a: Attendee): string | null {
  const params: Params = {};
  if (ROLE[a.role]) params.ROLE = [ROLE[a.role]!];
  if (PARTSTAT[a.answer]) params.PARTSTAT = [PARTSTAT[a.answer]!];
  if (a.rsvp) params.RSVP = ["TRUE"];
  return personProp("ATTENDEE", a, params);
}

/** A signed DURATION of whole minutes (`-PT15M`, `PT0S`). */
function minutesDuration(minutes: number): string {
  if (minutes === 0) return "PT0S";
  const abs = Math.abs(minutes);
  const days = Math.floor(abs / 1440);
  const rest = abs % 1440;
  const time = rest ? `T${Math.floor(rest / 60) ? `${Math.floor(rest / 60)}H` : ""}${rest % 60 ? `${rest % 60}M` : ""}` : "";
  return `${minutes < 0 ? "-" : ""}P${days ? `${days}D` : ""}${time}`;
}

function alarmLines(a: Alert, summary: string): string[] {
  const action = ACTION[a.action] ?? "DISPLAY";
  const lines = ["BEGIN:VALARM", `ACTION:${action}`, `TRIGGER:${minutesDuration(-a.minutesBefore)}`];
  // DISPLAY and EMAIL need a DESCRIPTION (RFC 5545 §3.6.6); EMAIL needs a recipient Terno doesn't model, so it goes as DISPLAY
  if (action === "EMAIL") lines[1] = "ACTION:DISPLAY";
  if (action !== "AUDIO") lines.push(propLine({ name: "DESCRIPTION", params: {}, value: escapeText(summary || "Reminder") }));
  lines.push("END:VALARM");
  return lines;
}

/** An RRULE value safe to write: one Terno reads, in RECUR's own characters only. */
function safeRule(rrule: string): string | null {
  const v = rrule.trim().replace(/^RRULE:/i, "").toUpperCase();
  return /^[A-Z0-9=;,+-]+$/.test(v) && !("kind" in parseRule(v)) ? v : null;
}

function eventLines(e: CalendarEvent, opts: WriteOptions): string[] {
  const out: string[] = ["BEGIN:VEVENT", propLine({ name: "UID", params: {}, value: e.uid }), `DTSTAMP:${icsStamp(opts.nowMs)}`];
  const push = (line: string | null) => {
    if (line) out.push(line);
  };
  if (e.recurrenceId) push(timeProp("RECURRENCE-ID", e.recurrenceId));
  push(timeProp("DTSTART", e.start));
  push(timeProp("DTEND", e.end));
  if (e.recurrence && !e.recurrenceId) {
    const rule = e.recurrence.rrule ? safeRule(e.recurrence.rrule) : null;
    if (rule) out.push(`RRULE:${rule}`);
    for (const t of e.recurrence.rdates) push(timeProp("RDATE", t));
    for (const t of e.recurrence.exdates) push(timeProp("EXDATE", t));
  }
  out.push(`SEQUENCE:${Math.max(0, Math.floor(e.sequence))}`);
  const textProp = (name: string, v: string) => propLine({ name, params: {}, value: escapeText(v) });
  out.push(textProp("SUMMARY", e.title));
  if (e.location) out.push(textProp("LOCATION", e.location));
  if (e.description) out.push(textProp("DESCRIPTION", e.description));
  const status = opts.method === "CANCEL" ? "CANCELLED" : STATUS[e.status];
  if (status) out.push(`STATUS:${status}`);
  const visibility = e.extra.visibility;
  if (visibility === "private" || visibility === "public" || visibility === "confidential") out.push(`CLASS:${visibility.toUpperCase()}`);
  out.push(`TRANSP:${e.busy ? "OPAQUE" : "TRANSPARENT"}`);
  if (e.organizer) push(personProp("ORGANIZER", e.organizer));
  for (const a of e.attendees) push(attendeeProp(a));
  if (opts.method !== "CANCEL") for (const a of e.alerts) out.push(...alarmLines(a, e.title));
  out.push("END:VEVENT");
  return out;
}

// ——— VTIMEZONE ———

/** `+HHMM` (or `+HHMMSS`) of an offset in ms. */
function utcOffset(ms: number): string {
  const s = Math.round(Math.abs(ms) / 1000);
  const sec = s % 60;
  return `${ms < 0 ? "-" : "+"}${pad(Math.floor(s / 3600))}${pad(Math.floor(s / 60) % 60)}${sec ? pad(sec) : ""}`;
}

interface Onset {
  wall: number;
  from: number;
  to: number;
  daylight: boolean;
}

/** The yearly rule (`FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU`) an onset follows, by its weekday's place in the month. */
function yearlyRuleOf(wall: number): { month: number; nth: number; weekday: number; time: number; text: string } {
  const { days, ms } = splitWall(wall);
  const c = civilOf(days);
  const weekday = weekdayOf(days);
  const nth = c.day + 7 > monthLength(c.year, c.month) ? -1 : Math.ceil(c.day / 7);
  return { month: c.month, nth, weekday, time: ms, text: `FREQ=YEARLY;BYMONTH=${c.month};BYDAY=${nth}${["SU", "MO", "TU", "WE", "TH", "FR", "SA"][weekday]}` };
}

/** The day a yearly rule falls on in `year`. */
function ruleDay(year: number, month: number, nth: number, weekday: number): number {
  if (nth > 0) {
    const first = dayNumber(year, month, 1);
    return first + ((weekday - weekdayOf(first) + 7) % 7) + (nth - 1) * 7;
  }
  const last = dayNumber(year, month, monthLength(year, month));
  return last - ((weekdayOf(last) - weekday + 7) % 7);
}

function observance(o: Onset, rrule: string | null): string[] {
  const kind = o.daylight ? "DAYLIGHT" : "STANDARD";
  const lines = [`BEGIN:${kind}`, `DTSTART:${compactWall(o.wall)}`, `TZOFFSETFROM:${utcOffset(o.from)}`, `TZOFFSETTO:${utcOffset(o.to)}`];
  if (rrule) lines.push(`RRULE:${rrule}`);
  lines.push(`END:${kind}`);
  return lines;
}

/**
 * A VTIMEZONE for `zone` covering `[fromMs, toMs]`: each change in it as its own observance, and, when the zone's last two
 * years change on the same yearly rules, those two as open RRULE observances, so times past the span stay placed.
 */
export function vtimezoneLines(tl: ZoneTimeline, fromMs: number, toMs: number): string[] {
  const lead = 366 * DAY_MS;
  const transitions = tl.transitions(fromMs - lead, toMs + 2 * lead);
  const lines = ["BEGIN:VTIMEZONE", propLine({ name: "TZID", params: {}, value: tl.zone })];
  if (!transitions.length) {
    const offset = tl.offsetAt(fromMs);
    lines.push(...observance({ wall: Date.UTC(1970, 0, 1), from: offset, to: offset, daylight: false }, null), "END:VTIMEZONE");
    return lines;
  }
  const onsets: Onset[] = transitions.map((t: Transition) => ({ wall: t.atMs + t.from, from: t.from, to: t.to, daylight: t.to > t.from }));
  // the offset before the first change, from the start of the covered span
  const first = onsets[0]!;
  const start: Onset = { wall: fromMs - lead + first.from, from: first.from, to: first.from, daylight: !first.daylight };
  let explicit = onsets;
  let rules: { onset: Onset; rule: string }[] = [];
  // regular yearly changes at the end: the last two of each kind follow the same rule a year apart
  const last = onsets.slice(-4);
  if (last.length === 4 && last[0]!.daylight === last[2]!.daylight && last[1]!.daylight === last[3]!.daylight && last[0]!.daylight !== last[1]!.daylight) {
    const regular = [0, 1].every((i) => {
      const a = last[i]!;
      const b = last[i + 2]!;
      const r = yearlyRuleOf(b.wall);
      const prevYear = civilOf(Math.floor(b.wall / DAY_MS)).year - 1;
      return a.from === b.from && a.to === b.to && ruleDay(prevYear, r.month, r.nth, r.weekday) * DAY_MS + r.time === a.wall;
    });
    if (regular) {
      explicit = onsets.slice(0, -2);
      rules = onsets.slice(-2).map((onset) => ({ onset, rule: yearlyRuleOf(onset.wall).text }));
    }
  }
  lines.push(...observance(start, null));
  for (const o of explicit) lines.push(...observance(o, null));
  for (const r of rules) lines.push(...observance(r.onset, r.rule));
  lines.push("END:VTIMEZONE");
  return lines;
}

/** Explicit changes are written for at most this long past a zone's first time; a regular zone's yearly rule covers the rest. */
const SPAN_MAX_MS = 5 * 366 * DAY_MS;

/** The span each zone's times cover: from the earliest to the latest time, and a series on to its UNTIL (else a year on). */
function zoneSpans(events: readonly CalendarEvent[]): Map<string, { from: number; to: number }> {
  const spans = new Map<string, { from: number; to: number }>();
  const extend = (zone: string, from: number, to: number) => {
    const s = spans.get(zone);
    spans.set(zone, { from: Math.min(s?.from ?? from, from), to: Math.max(s?.to ?? to, to) });
  };
  const instant = (t: EventTime | null): { zone: string; ms: number } | null => {
    if (!t || t.kind !== "zoned" || isUtc(t.zone)) return null;
    const tl = zoneTimeline(t.zone);
    const wall = parseLocal(t.local);
    return tl && wall !== null ? { zone: t.zone, ms: tl.instantOf(wall) } : null;
  };
  for (const e of events) {
    for (const t of [e.start, e.end, e.recurrenceId, ...(e.recurrence?.rdates ?? []), ...(e.recurrence?.exdates ?? [])]) {
      const at = instant(t);
      if (at) extend(at.zone, at.ms, at.ms);
    }
    const start = instant(e.start);
    const rule = e.recurrence?.rrule && !e.recurrenceId ? parseRule(e.recurrence.rrule) : null;
    if (start && rule && !("kind" in rule)) {
      const u = rule.until;
      const until = !u ? start.ms + 366 * DAY_MS : u.kind === "utc" ? u.ms : u.kind === "wall" ? u.wall : (u.days + 1) * DAY_MS;
      extend(start.zone, start.ms, Math.min(until, start.ms + SPAN_MAX_MS));
    }
  }
  return spans;
}

/**
 * The file's head for these events: the calendar's properties and a VTIMEZONE for each zone they name. With
 * `icalEvents` and `ICAL_TAIL`, a long export is written in slices (the head from every event, then the events a batch
 * at a time), which is what `writeIcal` does in one go.
 */
export function icalHead(events: readonly CalendarEvent[], opts: WriteOptions): string {
  const lines = ["BEGIN:VCALENDAR", "PRODID:-//Terno//Terno Calendar//EN", "VERSION:2.0", "CALSCALE:GREGORIAN", `METHOD:${opts.method}`];
  if (opts.name) lines.push(propLine({ name: "X-WR-CALNAME", params: {}, value: escapeText(opts.name) }));
  for (const [zone, span] of zoneSpans(events)) {
    const tl = zoneTimeline(zone);
    if (tl) lines.push(...vtimezoneLines(tl, span.from, span.to));
  }
  return foldAll(lines);
}

/** The VEVENTs of a batch of events. */
export function icalEvents(events: readonly CalendarEvent[], opts: WriteOptions): string {
  return foldAll(events.flatMap((e) => eventLines(e, opts)));
}

export const ICAL_TAIL = "END:VCALENDAR\r\n";

function foldAll(lines: readonly string[]): string {
  return lines.length ? `${lines.map(fold).join("\r\n")}\r\n` : "";
}

/** The events as one VCALENDAR (CRLF lines, folded). The caller picks what goes in: one UID for an iTIP message. */
export function writeIcal(events: readonly CalendarEvent[], opts: WriteOptions): string {
  return icalHead(events, opts) + icalEvents(events, opts) + ICAL_TAIL;
}
