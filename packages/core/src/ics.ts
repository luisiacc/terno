// Plan 460: a small, total iCalendar reader (RFC 5545) for one purpose: one invitation's event in an email. No recurrence
// expansion, no calendar: the few fields an answer needs and a card shows. It never throws (anything it can't read is
// null) and reads at most ICS_MAX_BYTES and ICS_MAX_LINES.

import { instantsAt, regionClock } from "./zone-clock";

export const ICS_MAX_BYTES = 256 * 1024;
export const ICS_MAX_LINES = 4000;
const MAX_DEPTH = 4;

export interface IcsProp {
  /** upper case */
  name: string;
  /** parameter names upper case; each value unquoted */
  params: Readonly<Record<string, readonly string[]>>;
  /** as written (still escaped, RFC 5545 §3.3.11), one unfolded line */
  value: string;
}

export interface IcsComponent {
  name: string;
  props: IcsProp[];
  children: IcsComponent[];
}

/** A time as the invitation states it, and the instant when Terno can tell it. */
export type IcsTime =
  /** all day: `YYYY-MM-DD` */
  | { kind: "date"; date: string }
  /** an instant: UTC, or a zone Terno resolved (an IANA name, or the message's own VTIMEZONE) */
  | { kind: "instant"; ms: number; wall: number; zone: string | null; label: string | null }
  /** no zone (RFC 5545 §3.3.5 form 1): the same clock time wherever the reader is */
  | { kind: "floating"; wall: number }
  /** a zone Terno can't resolve: shown as written, with its name */
  | { kind: "unresolved"; wall: number; label: string };

export interface IcsPerson {
  /** lower case, `mailto:` taken off; null for an address that isn't one (a `urn:`, a `sip:`) */
  email: string | null;
  name: string | null;
}

export type IcsPartstat = "NEEDS-ACTION" | "ACCEPTED" | "DECLINED" | "TENTATIVE" | "DELEGATED" | string;

export interface IcsAttendee extends IcsPerson {
  partstat: IcsPartstat;
  prop: IcsProp;
}

export interface IcsEvent {
  /** the RECURRENCE-ID as a key (its zone and value), null for the master or a single event */
  recurrenceId: string | null;
  sequence: number;
  /** DTSTAMP as written (UTC, `YYYYMMDDTHHMMSSZ`), "" when missing */
  stamp: string;
  start: IcsTime | null;
  /** exclusive; from DTEND or DURATION, else per RFC 5545 §3.6.1 (a day for a date, nothing for a time) */
  end: IcsTime | null;
  summary: string | null;
  location: string | null;
  status: string | null;
  repeats: { freq: "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY"; interval: number } | null;
  organizer: IcsPerson | null;
  /** how many ORGANIZER properties it had (one is the only answerable count) */
  organizers: number;
  attendees: IcsAttendee[];
  /** the component as parsed, for the REPLY to copy from */
  component: IcsComponent;
}

export interface IcsInvitation {
  method: string;
  uid: string;
  /** the master (no RECURRENCE-ID) first when there is one, then each instance in file order */
  events: IcsEvent[];
  /** the VTIMEZONEs by TZID, for the REPLY */
  zones: ReadonlyMap<string, IcsComponent>;
}

const decoder = new TextDecoder("utf-8", { fatal: false });

/** Unfolded content lines, or null past the caps. */
function contentLines(text: string): string[] | null {
  if (text.length > ICS_MAX_BYTES) return null;
  const raw = text.split(/\r\n|\n|\r/);
  const lines: string[] = [];
  for (const line of raw) {
    if ((line.startsWith(" ") || line.startsWith("\t")) && lines.length) lines[lines.length - 1] += line.slice(1);
    else if (line.length) lines.push(line);
    if (lines.length > ICS_MAX_LINES) return null;
  }
  return lines;
}

/** One content line's name, parameters and value; null when it has no `:` outside quotes. */
export function parseProp(line: string): IcsProp | null {
  let i = 0;
  const n = line.length;
  while (i < n && line[i] !== ";" && line[i] !== ":") i++;
  const name = line.slice(0, i).trim().toUpperCase();
  if (!name || i >= n) return null;
  const params: Record<string, string[]> = {};
  while (line[i] === ";") {
    i++;
    const eq = line.indexOf("=", i);
    if (eq < 0) return null;
    const key = line.slice(i, eq).trim().toUpperCase();
    i = eq + 1;
    const values: string[] = [];
    for (;;) {
      let v = "";
      if (line[i] === '"') {
        const close = line.indexOf('"', i + 1);
        if (close < 0) return null;
        v = line.slice(i + 1, close);
        i = close + 1;
      } else {
        const start = i;
        while (i < n && line[i] !== "," && line[i] !== ";" && line[i] !== ":") i++;
        v = line.slice(start, i);
      }
      values.push(v);
      if (line[i] === ",") {
        i++;
        continue;
      }
      break;
    }
    if (key) params[key] = values;
  }
  if (line[i] !== ":") return null;
  return { name, params, value: line.slice(i + 1) };
}

/** The component tree; null when BEGIN/END don't pair or it nests too deep. */
export function parseComponents(text: string): IcsComponent[] | null {
  const lines = contentLines(text);
  if (!lines) return null;
  const root: IcsComponent = { name: "", props: [], children: [] };
  const stack: IcsComponent[] = [root];
  for (const line of lines) {
    const p = parseProp(line);
    if (!p) continue; // a malformed line is skipped, as RFC 5545 readers do
    const top = stack[stack.length - 1]!;
    if (p.name === "BEGIN") {
      if (stack.length > MAX_DEPTH) return null;
      const c: IcsComponent = { name: p.value.trim().toUpperCase(), props: [], children: [] };
      top.children.push(c);
      stack.push(c);
    } else if (p.name === "END") {
      if (stack.length === 1 || top.name !== p.value.trim().toUpperCase()) return null;
      stack.pop();
    } else top.props.push(p);
  }
  return stack.length === 1 ? root.children : null;
}

/** TEXT unescaped (RFC 5545 §3.3.11). */
export function unescapeText(value: string): string {
  return value.replace(/\\([\\;,nN])/g, (_m, c: string) => (c === "n" || c === "N" ? "\n" : c));
}

const prop = (c: IcsComponent, name: string) => c.props.find((p) => p.name === name) ?? null;
const param = (p: IcsProp, name: string) => p.params[name]?.[0] ?? null;

function person(p: IcsProp): IcsPerson {
  const v = p.value.trim();
  const email = /^mailto:/i.test(v) ? v.slice(7).trim().toLowerCase() || null : null;
  const cn = param(p, "CN")?.trim();
  return { email, name: cn ? cn : null };
}

const DATE = /^(\d{4})(\d{2})(\d{2})$/;
const DATE_TIME = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/;

function wallOf(m: RegExpExecArray): number {
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6]));
}

/** A DATE or DATE-TIME property's time; null when it isn't one. */
export function timeOf(p: IcsProp, zones: ReadonlyMap<string, IcsComponent>): IcsTime | null {
  const v = p.value.trim();
  const d = DATE.exec(v);
  if (d && (param(p, "VALUE") ?? "DATE").toUpperCase() === "DATE") return { kind: "date", date: `${d[1]}-${d[2]}-${d[3]}` };
  const t = DATE_TIME.exec(v);
  if (!t) return null;
  const wall = wallOf(t);
  if (Number.isNaN(wall)) return null;
  if (t[7] === "Z") return { kind: "instant", ms: wall, wall, zone: "UTC", label: null };
  const tzid = param(p, "TZID")?.trim();
  if (!tzid) return { kind: "floating", wall };
  const clock = regionClock(tzid);
  if (clock) {
    // a time the clock skips is read with the offset before the change (the instant a clock there reaches it)
    const ms = instantsAt(wall, clock)[0] ?? wall - (clock(wall - 86_400_000) - (wall - 86_400_000));
    return { kind: "instant", ms, wall, zone: tzid, label: null };
  }
  const vtz = zones.get(tzid);
  const offset = vtz ? vtimezoneOffset(vtz, wall) : null;
  if (offset === null) return { kind: "unresolved", wall, label: tzid };
  return { kind: "instant", ms: wall - offset, wall, zone: null, label: tzid };
}

/** `+HHMM[SS]` / `-HHMM[SS]` in ms; null when it isn't one. */
function utcOffset(v: string | undefined): number | null {
  const m = /^([+-])(\d{2})(\d{2})(\d{2})?$/.exec((v ?? "").trim());
  if (!m) return null;
  const ms = ((Number(m[2]) * 60 + Number(m[3])) * 60 + Number(m[4] ?? 0)) * 1000;
  return m[1] === "-" ? -ms : ms;
}

const WEEKDAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

/** The wall time (as Date.UTC) a yearly rule's observance starts in `year`, at `timeOfDay` ms; null when the rule is beyond this reader. */
function yearlyOnset(rule: Record<string, string>, year: number, timeOfDay: number): number | null {
  if (rule.FREQ !== "YEARLY") return null;
  const month = Number(rule.BYMONTH);
  if (!Number.isInteger(month) || month < 1 || month > 12) return null;
  const byday = rule.BYDAY ?? "";
  const m = /^([+-]?\d)?(SU|MO|TU|WE|TH|FR|SA)$/.exec(byday);
  if (!m) return null;
  const weekday = WEEKDAYS.indexOf(m[2]!);
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const matching: number[] = [];
  for (let day = 1; day <= days; day++) if (new Date(Date.UTC(year, month - 1, day)).getUTCDay() === weekday) matching.push(day);
  let day: number | undefined;
  if (m[1] === undefined) {
    // the older form: BYDAY=SU with BYMONTHDAY=8,9,…,14
    const monthDays = (rule.BYMONTHDAY ?? "").split(",").map(Number).filter((x) => x > 0);
    day = matching.find((x) => monthDays.includes(x));
  } else {
    const nth = Number(m[1]);
    day = nth > 0 ? matching[nth - 1] : matching[matching.length + nth];
  }
  return day === undefined ? null : Date.UTC(year, month - 1, day) + timeOfDay;
}

function ruleParts(value: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of value.split(";")) {
    const [k, v] = part.split("=");
    if (k && v !== undefined) out[k.trim().toUpperCase()] = v.trim().toUpperCase();
  }
  return out;
}

/**
 * A VTIMEZONE's UTC offset at a wall time (as Date.UTC), from its STANDARD and DAYLIGHT observances: the one whose latest
 * onset at or before the wall time is latest. Null when no observance can be read.
 */
export function vtimezoneOffset(vtz: IcsComponent, wall: number): number | null {
  const year = new Date(wall).getUTCFullYear();
  let best: { onset: number; offset: number } | null = null;
  let earliest: { onset: number; offset: number } | null = null;
  for (const obs of vtz.children) {
    if (obs.name !== "STANDARD" && obs.name !== "DAYLIGHT") continue;
    const to = utcOffset(prop(obs, "TZOFFSETTO")?.value);
    const startProp = prop(obs, "DTSTART");
    const start = startProp ? DATE_TIME.exec(startProp.value.trim()) : null;
    if (to === null || !start) continue;
    const first = wallOf(start);
    const rruleProp = prop(obs, "RRULE");
    const onsets: number[] = [];
    if (rruleProp) {
      const rule = ruleParts(rruleProp.value);
      const timeOfDay = first - Date.UTC(Number(start[1]), Number(start[2]) - 1, Number(start[3]));
      for (const y of [year - 1, year]) {
        const at = yearlyOnset(rule, y, timeOfDay);
        if (at === null) return null;
        if (at >= first) onsets.push(at);
      }
    } else onsets.push(first);
    for (const onset of onsets) {
      if (!earliest || onset < earliest.onset) earliest = { onset, offset: to };
      if (onset <= wall && (!best || onset > best.onset)) best = { onset, offset: to };
    }
  }
  // before every observance's first onset: the earliest one's offset (the zone's rules as far back as it states them)
  return (best ?? earliest)?.offset ?? null;
}

/** An RFC 5545 DURATION in ms (`P1D`, `PT1H30M`, `P2W`, signed); null when it isn't one. */
export function durationMs(v: string): number | null {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(v.trim());
  if (!m || v.trim() === "P" || v.trim().endsWith("T")) return null;
  const ms = ((((Number(m[2] ?? 0) * 7 + Number(m[3] ?? 0)) * 24 + Number(m[4] ?? 0)) * 60 + Number(m[5] ?? 0)) * 60 + Number(m[6] ?? 0)) * 1000;
  return m[1] === "-" ? -ms : ms;
}

function addMs(t: IcsTime, ms: number): IcsTime {
  switch (t.kind) {
    case "date": {
      const d = new Date(`${t.date}T00:00:00Z`).getTime() + ms;
      return { kind: "date", date: new Date(d).toISOString().slice(0, 10) };
    }
    case "instant":
      return { ...t, ms: t.ms + ms, wall: t.wall + ms };
    case "floating":
      return { kind: "floating", wall: t.wall + ms };
    case "unresolved":
      return { ...t, wall: t.wall + ms };
  }
}

const FREQS = new Set(["DAILY", "WEEKLY", "MONTHLY", "YEARLY"]);

/** The RECURRENCE-ID as a key: its zone (if any) and value, so the same instance compares equal across messages. */
export function recurrenceKey(p: IcsProp | null): string | null {
  if (!p) return null;
  const tzid = param(p, "TZID");
  return `${tzid ? `${tzid}:` : ""}${p.value.trim()}`;
}

function eventOf(c: IcsComponent, zones: ReadonlyMap<string, IcsComponent>): IcsEvent {
  const text = (name: string) => {
    const p = prop(c, name);
    const v = p ? unescapeText(p.value).trim() : "";
    return v || null;
  };
  const start = prop(c, "DTSTART");
  const startTime = start ? timeOf(start, zones) : null;
  const endProp = prop(c, "DTEND");
  const duration = prop(c, "DURATION");
  let end = endProp ? timeOf(endProp, zones) : null;
  if (!end && startTime && duration) {
    const ms = durationMs(duration.value);
    if (ms !== null) end = addMs(startTime, ms);
  }
  // RFC 5545 §3.6.1: a date alone lasts the day; a time alone has no length
  if (!end && startTime?.kind === "date") end = addMs(startTime, 86_400_000);
  const rrule = prop(c, "RRULE");
  const rule = rrule ? ruleParts(rrule.value) : null;
  const interval = Number(rule?.INTERVAL ?? 1);
  const seqRaw = prop(c, "SEQUENCE")?.value.trim();
  const sequence = seqRaw && /^\d{1,9}$/.test(seqRaw) ? Number(seqRaw) : 0;
  const organizers = c.props.filter((p) => p.name === "ORGANIZER");
  return {
    recurrenceId: recurrenceKey(prop(c, "RECURRENCE-ID")),
    sequence,
    stamp: prop(c, "DTSTAMP")?.value.trim().toUpperCase() ?? "",
    start: startTime,
    end,
    summary: text("SUMMARY"),
    location: text("LOCATION"),
    status: text("STATUS")?.toUpperCase() ?? null,
    repeats: rule && FREQS.has(rule.FREQ ?? "") ? { freq: rule.FREQ as "DAILY", interval: Number.isInteger(interval) && interval > 0 ? interval : 1 } : null,
    organizer: organizers[0] ? person(organizers[0]) : null,
    organizers: organizers.length,
    attendees: c.props.filter((p) => p.name === "ATTENDEE").map((p) => ({ ...person(p), partstat: (param(p, "PARTSTAT") ?? "NEEDS-ACTION").toUpperCase(), prop: p })),
    component: c,
  };
}

/**
 * The invitation in a calendar part: one VCALENDAR with one event (one UID: the master and any instances). Null when it
 * isn't one: unreadable, past the caps, no METHOD, no VEVENT, or events of different UIDs (MS-OXCICAL: exactly one appointment).
 */
export function parseInvitation(input: string | Uint8Array): IcsInvitation | null {
  if (typeof input !== "string" && input.byteLength > ICS_MAX_BYTES) return null;
  const text = typeof input === "string" ? input : decoder.decode(input);
  const roots = parseComponents(text);
  if (!roots) return null;
  const cals = roots.filter((c) => c.name === "VCALENDAR");
  if (cals.length !== 1) return null;
  const cal = cals[0]!;
  const method = prop(cal, "METHOD")?.value.trim().toUpperCase();
  if (!method) return null;
  const zones = new Map<string, IcsComponent>();
  for (const z of cal.children) {
    const id = z.name === "VTIMEZONE" ? prop(z, "TZID")?.value.trim() : undefined;
    if (id) zones.set(id, z);
  }
  const comps = cal.children.filter((c) => c.name === "VEVENT");
  if (!comps.length) return null;
  const uids = new Set(comps.map((c) => prop(c, "UID")?.value.trim() ?? ""));
  const uid = [...uids][0]!;
  if (uids.size !== 1 || !uid) return null;
  const events = comps.map((c) => eventOf(c, zones));
  const masters = events.filter((e) => e.recurrenceId === null);
  if (masters.length > 1) return null;
  return { method, uid, events: [...masters, ...events.filter((e) => e.recurrenceId !== null)], zones };
}
