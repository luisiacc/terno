// Plan 475: an iCalendar file (an `.ics` import, an invitation's part) as the model's events: every VEVENT, each series'
// master and overrides grouped by UID. Times keep their wall clock and zone (an Outlook zone name becomes its IANA zone);
// a zone only the file's own VTIMEZONE defines is placed by it and kept in UTC. Bounded: a file past `maxBytes` isn't
// read, events past `maxEvents` are left out, and everything left out is reported.

import { type IcsComponent, type IcsProp, durationParts, icsPerson, parseComponents, stampMs, unescapeText, vtimezoneOffset } from "@terno/core";
import type { Alert, AlertAction, Attendee, AttendeeAnswer, AttendeeRole, CalendarEvent, EventStatus, EventTime, Person, Recurrence } from "./model";
import { occurrenceKey, wallOf } from "./recurrence";
import { DAY_MS, formatDate, formatLocal, parseLocal } from "./wall";
import { zoneTimeline } from "./zone-time";
import { resolveZone } from "./zones";

export const ICAL_MAX_BYTES = 4 * 1024 * 1024;
export const ICAL_MAX_EVENTS = 5000;
/** reasons kept for the report; the count goes on past them */
const NOTES_MAX = 200;

export interface IcalLimits {
  maxBytes: number;
  maxEvents: number;
}

export interface IcalSeries {
  uid: string;
  /** null when the file holds only changed occurrences (an invitation to one of them) */
  master: CalendarEvent | null;
  overrides: CalendarEvent[];
}

export type SkipReason =
  /** no UID */
  | "uid"
  /** no DTSTART, or one that isn't a time */
  | "start"
  /** a zone neither the runtime, the Windows table nor the file's VTIMEZONE can place */
  | "zone"
  /** an older copy of an event (or occurrence) the file has again */
  | "duplicate"
  /** past `maxEvents` */
  | "limit";

export interface SkipNote {
  uid: string | null;
  reason: SkipReason;
}

export type IcalRead =
  | {
      kind: "ok";
      method: string | null;
      /** NAME (RFC 7986) or X-WR-CALNAME, when the file names its calendar */
      name: string | null;
      series: IcalSeries[];
      /** every event left out; `notes` holds the first few reasons */
      skipped: number;
      notes: SkipNote[];
    }
  | { kind: "unreadable"; reason: "size" | "syntax" | "calendar" };

const decoder = new TextDecoder("utf-8", { fatal: false });

const prop = (c: IcsComponent, name: string): IcsProp | null => c.props.find((p) => p.name === name) ?? null;
const param = (p: IcsProp, name: string): string | null => p.params[name]?.[0] ?? null;

type TimeRead = EventTime | "zone" | null;

/** A DATE or DATE-TIME value (one of a list) in a property's zone. */
function timeValue(raw: string, p: IcsProp, zones: ReadonlyMap<string, IcsComponent>): TimeRead {
  const v = raw.trim();
  const d = /^(\d{4})(\d{2})(\d{2})$/.exec(v);
  if (d) {
    const date = `${d[1]}-${d[2]}-${d[3]}`;
    return parseLocal(`${date}T00:00:00`) === null ? null : { kind: "date", date };
  }
  const t = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/.exec(v);
  if (!t) return null;
  const local = `${t[1]}-${t[2]}-${t[3]}T${t[4]}:${t[5]}:${t[6]}`;
  const wall = parseLocal(local);
  if (wall === null) return null;
  if (t[7]) return { kind: "zoned", local, zone: "UTC" };
  const tzid = param(p, "TZID")?.trim();
  if (!tzid) return { kind: "floating", local };
  const zone = resolveZone(tzid);
  if (zone) return { kind: "zoned", local, zone };
  // a zone only the file defines: its VTIMEZONE places the time, kept as UTC (the wall clock's zone is lost)
  const vtz = zones.get(tzid);
  const offset = vtz ? vtimezoneOffset(vtz, wall) : null;
  return offset === null ? "zone" : { kind: "zoned", local: formatLocal(wall - offset), zone: "UTC" };
}

function timeOf(p: IcsProp | null, zones: ReadonlyMap<string, IcsComponent>): TimeRead {
  return p ? timeValue(p.value.split(",")[0] ?? "", p, zones) : null;
}

/** Every value of every such property (RDATE, EXDATE: lists, possibly repeated); a PERIOD counts by its start. */
function timeList(c: IcsComponent, name: string, zones: ReadonlyMap<string, IcsComponent>): EventTime[] {
  const out: EventTime[] = [];
  for (const p of c.props) {
    if (p.name !== name) continue;
    for (const raw of p.value.split(",")) {
      const t = timeValue(raw.split("/")[0] ?? "", p, zones);
      if (t && t !== "zone") out.push(t);
    }
  }
  return out;
}

/**
 * A series' rule as a provider gives it, one iCalendar line each (Google's `recurrence`: RRULE, RDATE and EXDATE lines,
 * RFC 5545 §3.8.5): null when there's none. Other lines, and anything that would break out of one line, are left out.
 */
export function recurrenceOf(lines: readonly string[]): Recurrence | null {
  const kept = lines.filter((l) => typeof l === "string" && !/[\r\n]/.test(l) && /^(RRULE|RDATE|EXDATE)[;:]/i.test(l.trim()));
  if (!kept.length) return null;
  const roots = parseComponents(["BEGIN:VEVENT", ...kept.map((l) => l.trim()), "END:VEVENT", ""].join("\r\n"), { maxBytes: 256 * 1024, maxLines: 2000 });
  const c = roots?.find((x) => x.name === "VEVENT");
  if (!c) return null;
  const rrule = prop(c, "RRULE")?.value.trim() || null;
  const rdates = timeList(c, "RDATE", new Map());
  const exdates = timeList(c, "EXDATE", new Map());
  return rrule || rdates.length || exdates.length ? { rrule, rdates, exdates } : null;
}

/** A time plus a DURATION: its days on the wall clock, its hours as elapsed time (RFC 5545 §3.3.6). */
function plusDuration(start: EventTime, d: { days: number; ms: number }): EventTime | null {
  const wall = wallOf(start);
  if (wall === null) return null;
  if (start.kind === "date") return { kind: "date", date: formatDate(Math.floor(wall / DAY_MS) + d.days) };
  if (start.kind === "floating") return { kind: "floating", local: formatLocal(wall + d.days * DAY_MS + d.ms) };
  const tl = zoneTimeline(start.zone);
  if (!tl) return null;
  return { kind: "zoned", local: formatLocal(tl.wallAt(tl.instantOf(wall + d.days * DAY_MS) + d.ms)), zone: start.zone };
}

function endOf(c: IcsComponent, start: EventTime, zones: ReadonlyMap<string, IcsComponent>): EventTime {
  const end = timeOf(prop(c, "DTEND"), zones);
  if (end && end !== "zone" && (end.kind === "date") === (start.kind === "date")) return end;
  const duration = prop(c, "DURATION");
  const d = duration ? durationParts(duration.value) : null;
  const byDuration = d ? plusDuration(start, d) : null;
  if (byDuration) return byDuration;
  // RFC 5545 §3.6.1: a date alone lasts the day; a time alone has no length
  return start.kind === "date" ? plusDuration(start, { days: 1, ms: 0 })! : start;
}

const STATUS: Readonly<Record<string, EventStatus>> = { CONFIRMED: "confirmed", TENTATIVE: "tentative", CANCELLED: "cancelled" };
const ANSWER: Readonly<Record<string, AttendeeAnswer>> = { "NEEDS-ACTION": "needs-action", ACCEPTED: "accepted", TENTATIVE: "tentative", DECLINED: "declined", DELEGATED: "delegated" };
const ROLE: Readonly<Record<string, AttendeeRole>> = { CHAIR: "chair", "REQ-PARTICIPANT": "required", "OPT-PARTICIPANT": "optional", "NON-PARTICIPANT": "non-participant" };
const ACTION: Readonly<Record<string, AlertAction>> = { DISPLAY: "display", AUDIO: "audio", EMAIL: "email" };

function attendeeOf(p: IcsProp): Attendee {
  const who = icsPerson(p);
  return {
    ...who,
    answer: ANSWER[(param(p, "PARTSTAT") ?? "NEEDS-ACTION").toUpperCase()] ?? "unknown",
    role: ROLE[(param(p, "ROLE") ?? "REQ-PARTICIPANT").toUpperCase()] ?? "unknown",
    rsvp: (param(p, "RSVP") ?? "").toUpperCase() === "TRUE",
  };
}

/** A VALARM relative to the start; one relative to the end, or at a fixed time, isn't one Terno keeps. */
function alertOf(a: IcsComponent): Alert | null {
  const trigger = prop(a, "TRIGGER");
  if (!trigger || (param(trigger, "VALUE") ?? "DURATION").toUpperCase() !== "DURATION" || (param(trigger, "RELATED") ?? "START").toUpperCase() !== "START") return null;
  const d = durationParts(trigger.value);
  if (!d) return null;
  return { action: ACTION[(prop(a, "ACTION")?.value.trim() ?? "").toUpperCase()] ?? "unknown", minutesBefore: -Math.round((d.days * DAY_MS + d.ms) / 60_000) };
}

function text(c: IcsComponent, name: string): string | null {
  const p = prop(c, name);
  const v = p ? unescapeText(p.value).trim() : "";
  return v || null;
}

/** One VEVENT as the model's event; a skip reason when it can't be one. */
export function eventOf(c: IcsComponent, zones: ReadonlyMap<string, IcsComponent>, calendarId: string): CalendarEvent | SkipReason {
  const uid = prop(c, "UID")?.value.trim();
  if (!uid) return "uid";
  const start = timeOf(prop(c, "DTSTART"), zones);
  if (start === "zone") return "zone";
  if (!start) return "start";
  const recurrenceIdProp = prop(c, "RECURRENCE-ID");
  const recurrenceRead = recurrenceIdProp ? timeOf(recurrenceIdProp, zones) : null;
  if (recurrenceRead === "zone") return "zone";
  if (recurrenceIdProp && !recurrenceRead) return "start";
  const recurrenceId = recurrenceRead;
  const rrule = prop(c, "RRULE")?.value.trim() || null;
  const rdates = timeList(c, "RDATE", zones);
  const exdates = timeList(c, "EXDATE", zones);
  const seq = prop(c, "SEQUENCE")?.value.trim();
  const stamp = prop(c, "DTSTAMP")?.value.trim().toUpperCase();
  const organizerProp = prop(c, "ORGANIZER");
  const organizer: Person | null = organizerProp ? icsPerson(organizerProp) : null;
  const key = recurrenceId ? occurrenceKey(recurrenceId) : null;
  return {
    id: key ? `${uid}#${key}` : uid,
    calendarId,
    uid,
    recurrenceId,
    start,
    end: endOf(c, start, zones),
    // an override carries no rule of its own (RFC 5545 §3.8.4.4)
    recurrence: !recurrenceId && (rrule || rdates.length || exdates.length) ? { rrule, rdates, exdates } : null,
    status: STATUS[(prop(c, "STATUS")?.value.trim() ?? "CONFIRMED").toUpperCase()] ?? "unknown",
    busy: (prop(c, "TRANSP")?.value.trim() ?? "OPAQUE").toUpperCase() !== "TRANSPARENT",
    title: text(c, "SUMMARY") ?? "",
    location: text(c, "LOCATION"),
    description: text(c, "DESCRIPTION"),
    organizer,
    attendees: c.props.filter((p) => p.name === "ATTENDEE").map(attendeeOf),
    alerts: c.children.filter((a) => a.name === "VALARM").map(alertOf).filter((a): a is Alert => a !== null),
    sequence: seq && /^\d{1,9}$/.test(seq) ? Number(seq) : 0,
    stampMs: stamp ? stampMs(stamp) : null,
    remoteId: null,
    etag: null,
    extra: prop(c, "CLASS") ? { visibility: prop(c, "CLASS")!.value.trim().toLowerCase() } : {},
  };
}

/** Which of two copies of one event wins: the higher SEQUENCE, then the later DTSTAMP (RFC 5546 §2.1.5). */
function newer(a: CalendarEvent, b: CalendarEvent): boolean {
  return a.sequence !== b.sequence ? a.sequence > b.sequence : (a.stampMs ?? 0) > (b.stampMs ?? 0);
}

/** The VTIMEZONEs of a calendar, by TZID. */
export function zonesOf(cal: IcsComponent): Map<string, IcsComponent> {
  const zones = new Map<string, IcsComponent>();
  for (const z of cal.children) {
    const id = z.name === "VTIMEZONE" ? prop(z, "TZID")?.value.trim() : undefined;
    if (id) zones.set(id, z);
  }
  return zones;
}

/** An iCalendar file's events, grouped into series. Never throws. */
export function readIcal(input: string | Uint8Array, opts: { calendarId?: string; limits?: Partial<IcalLimits> } = {}): IcalRead {
  const maxBytes = opts.limits?.maxBytes ?? ICAL_MAX_BYTES;
  const maxEvents = opts.limits?.maxEvents ?? ICAL_MAX_EVENTS;
  if ((typeof input === "string" ? input.length : input.byteLength) > maxBytes) return { kind: "unreadable", reason: "size" };
  const textIn = typeof input === "string" ? input : decoder.decode(input);
  // a content line is at least a dozen bytes: the byte cap bounds the lines too
  const roots = parseComponents(textIn, { maxBytes, maxLines: Math.ceil(maxBytes / 12) });
  if (!roots) return { kind: "unreadable", reason: "syntax" };
  const cals = roots.filter((c) => c.name === "VCALENDAR");
  if (!cals.length) return { kind: "unreadable", reason: "calendar" };
  const calendarId = opts.calendarId ?? "";
  const notes: SkipNote[] = [];
  let skipped = 0;
  const skip = (uid: string | null, reason: SkipReason) => {
    skipped++;
    if (notes.length < NOTES_MAX) notes.push({ uid, reason });
  };
  const byUid = new Map<string, { master: CalendarEvent | null; overrides: Map<string, CalendarEvent> }>();
  let read = 0;
  for (const cal of cals) {
    const zones = zonesOf(cal);
    for (const c of cal.children) {
      if (c.name !== "VEVENT") continue;
      const uid = prop(c, "UID")?.value.trim() || null;
      if (read >= maxEvents) {
        skip(uid, "limit");
        continue;
      }
      read++;
      const e = eventOf(c, zones, calendarId);
      if (typeof e === "string") {
        skip(uid, e);
        continue;
      }
      let group = byUid.get(e.uid);
      if (!group) byUid.set(e.uid, (group = { master: null, overrides: new Map() }));
      if (!e.recurrenceId) {
        if (group.master && !newer(e, group.master)) skip(e.uid, "duplicate");
        else {
          if (group.master) skip(e.uid, "duplicate");
          group.master = e;
        }
        continue;
      }
      const known = group.overrides.get(e.id);
      if (known && !newer(e, known)) skip(e.uid, "duplicate");
      else {
        if (known) skip(e.uid, "duplicate");
        group.overrides.set(e.id, e);
      }
    }
  }
  const first = cals[0]!;
  return {
    kind: "ok",
    method: prop(first, "METHOD")?.value.trim().toUpperCase() || null,
    name: text(first, "NAME") ?? text(first, "X-WR-CALNAME"),
    series: [...byUid].map(([uid, g]) => ({ uid, master: g.master, overrides: [...g.overrides.values()] })),
    skipped,
    notes,
  };
}
