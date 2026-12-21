// Plan 464: a small, total iCalendar reader (RFC 5545) for one purpose: one invitation's event in an email. No recurrence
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
  /** the master (no RECURRENCE-ID) first when there is one, then each instance in file order; only the first one's
   *  `start` and `end` are read (the rest are null: no card shows them, and resolving hundreds of zoned times is slow) */
  events: IcsEvent[];
  /** the VTIMEZONEs by TZID, for the REPLY */
  zones: ReadonlyMap<string, IcsComponent>;
}

const decoder = new TextDecoder("utf-8", { fatal: false });

/** How much a parse reads: an invitation's caps by default; a calendar file's import (plan 475) asks for more. */
export interface IcsLimits {
  maxBytes: number;
  maxLines: number;
}

const INVITATION_LIMITS: IcsLimits = { maxBytes: ICS_MAX_BYTES, maxLines: ICS_MAX_LINES };

/** Route a file to the cancellation parser even if the method itself is folded. */
export function isCancellationFile(text: string): boolean {
  return /^METHOD:[ \t]*CANCEL[ \t]*$/im.test(text.replace(/(?:\r\n|\r|\n)[ \t]/g, ""));
}

/** Unfolded content lines, or null past the caps. */
function contentLines(text: string, limits: IcsLimits): string[] | null {
  if (text.length > limits.maxBytes) return null;
  const raw = text.split(/\r\n|\n|\r/);
  const lines: string[] = [];
  for (const line of raw) {
    if ((line.startsWith(" ") || line.startsWith("\t")) && lines.length) lines[lines.length - 1] += line.slice(1);
    else if (line.length) lines.push(line);
    if (lines.length > limits.maxLines) return null;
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

/** The component tree; null when BEGIN/END don't pair, it nests too deep or it's past `limits` (an invitation's by default). */
export function parseComponents(text: string, limits: IcsLimits = INVITATION_LIMITS): IcsComponent[] | null {
  const lines = contentLines(text, limits);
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

/** A `mailto:` URI's one address, decoded (RFC 6068 §5: `team%2Bplanning@…` is `team+planning@…`); null when it isn't one. */
function mailtoAddress(v: string): string | null {
  if (!/^mailto:/i.test(v)) return null;
  const raw = v.slice(7).split("?")[0]!.trim();
  let email: string;
  try {
    email = decodeURIComponent(raw);
  } catch {
    return null;
  }
  // one address, nothing a header could take as more
  email = email.trim().toLowerCase();
  // oxlint-disable-next-line no-control-regex -- control characters are exactly what must go
  return email && !/[\s,;<>"\u0000-\u001f]/.test(email) ? email : null;
}

/** An ORGANIZER's or ATTENDEE's address (one `mailto:` address, decoded, lower case) and CN. */
export function icsPerson(p: IcsProp): IcsPerson {
  const cn = param(p, "CN")?.trim();
  return { email: mailtoAddress(p.value.trim()), name: cn ? cn : null };
}

const DATE = /^(\d{4})(\d{2})(\d{2})$/;
const DATE_TIME = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/;

/** The wall time as Date.UTC reads it; NaN for one no calendar has (February 30, 25:00), which Date.UTC would roll over. */
function wallOf(m: RegExpExecArray): number {
  const [y, mo, d, h = 0, mi = 0, se = 0] = [1, 2, 3, 4, 5, 6].map((i) => Number(m[i] ?? 0)) as [number, number, number, number?, number?, number?];
  const ms = Date.UTC(y, mo - 1, d, h, mi, se);
  const t = new Date(ms);
  // (60 seconds is a leap second's, which Date can't hold: refused with the rest)
  return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d && t.getUTCHours() === h && t.getUTCMinutes() === mi && t.getUTCSeconds() === se ? ms : Number.NaN;
}

/** A DATE or DATE-TIME property's time; null when it isn't one. */
export function timeOf(p: IcsProp, zones: ReadonlyMap<string, IcsComponent>): IcsTime | null {
  const v = p.value.trim();
  const d = DATE.exec(v);
  if (d && (param(p, "VALUE") ?? "DATE").toUpperCase() === "DATE") return Number.isNaN(wallOf(d)) ? null : { kind: "date", date: `${d[1]}-${d[2]}-${d[3]}` };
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

const DAY_MS = 86_400_000;

/**
 * An RFC 5545 DURATION (`P1D`, `PT1H30M`, `P2W`, signed) as its two parts: whole days (weeks and days, which are
 * calendar days, §3.3.6: a day across a DST change is 23 or 25 hours) and elapsed time in ms. Null when it isn't one.
 */
export function durationParts(v: string): { days: number; ms: number } | null {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(v.trim());
  if (!m || v.trim() === "P" || v.trim().endsWith("T")) return null;
  const sign = m[1] === "-" ? -1 : 1;
  return { days: sign * (Number(m[2] ?? 0) * 7 + Number(m[3] ?? 0)), ms: sign * ((Number(m[4] ?? 0) * 60 + Number(m[5] ?? 0)) * 60 + Number(m[6] ?? 0)) * 1000 };
}

/** A DURATION in ms as elapsed time (a day as 24 hours); null when it isn't one. */
export function durationMs(v: string): number | null {
  const d = durationParts(v);
  return d && d.days * DAY_MS + d.ms;
}

/** A time's instant for a wall time in its zone (as `timeOf` resolves one); null when the zone can't say. */
function instantOf(t: Extract<IcsTime, { kind: "instant" }>, wall: number, zones: ReadonlyMap<string, IcsComponent>): number | null {
  if (t.zone === "UTC") return wall;
  const clock = t.zone ? regionClock(t.zone) : null;
  if (clock) return instantsAt(wall, clock)[0] ?? wall - (clock(wall - DAY_MS) - (wall - DAY_MS));
  const vtz = t.label ? zones.get(t.label) : undefined;
  const offset = vtz ? vtimezoneOffset(vtz, wall) : null;
  return offset === null ? null : wall - offset;
}

/** The wall clock at an instant in a time's zone. */
function wallAt(t: Extract<IcsTime, { kind: "instant" }>, ms: number, zones: ReadonlyMap<string, IcsComponent>): number {
  if (t.zone === "UTC") return ms;
  const clock = t.zone ? regionClock(t.zone) : null;
  if (clock) return clock(ms);
  const vtz = t.label ? zones.get(t.label) : undefined;
  // the offset at the wall time the same offset as before gives, then once more from there
  const guess = ms + (t.wall - t.ms);
  const offset = vtz ? vtimezoneOffset(vtz, guess) : null;
  return offset === null ? guess : ms + offset;
}

/** A time plus a DURATION: its days on the event's calendar (the wall clock), then its hours as elapsed time. */
function addDuration(t: IcsTime, d: { days: number; ms: number }, zones: ReadonlyMap<string, IcsComponent>): IcsTime {
  switch (t.kind) {
    case "date": {
      const at = new Date(`${t.date}T00:00:00Z`).getTime() + d.days * DAY_MS + d.ms;
      return { kind: "date", date: new Date(at).toISOString().slice(0, 10) };
    }
    case "instant": {
      const dayWall = t.wall + d.days * DAY_MS;
      const ms = (instantOf(t, dayWall, zones) ?? t.ms + d.days * DAY_MS) + d.ms;
      return { ...t, ms, wall: wallAt(t, ms, zones) };
    }
    case "floating":
      return { kind: "floating", wall: t.wall + d.days * DAY_MS + d.ms };
    case "unresolved":
      return { ...t, wall: t.wall + d.days * DAY_MS + d.ms };
  }
}

const FREQS = new Set(["DAILY", "WEEKLY", "MONTHLY", "YEARLY"]);

/** The RECURRENCE-ID as a key: its zone (if any) and value, so the same instance compares equal across messages. */
export function recurrenceKey(p: IcsProp | null): string | null {
  if (!p) return null;
  const tzid = param(p, "TZID");
  return `${tzid ? `${tzid}:` : ""}${p.value.trim()}`;
}

/**
 * The instant an instance's RECURRENCE-ID names (plan 475 §6.1: an occurrence matched to a calendar's copy by its
 * original start): a date is its UTC midnight, a floating time its wall clock read as UTC; null when it isn't an
 * instance or its zone can't be resolved.
 */
export function recurrenceInstant(event: IcsEvent, zones: ReadonlyMap<string, IcsComponent>): number | null {
  const p = event.recurrenceId === null ? null : prop(event.component, "RECURRENCE-ID");
  const t = p ? timeOf(p, zones) : null;
  if (!t) return null;
  if (t.kind === "date") return Date.parse(`${t.date}T00:00:00Z`);
  if (t.kind === "instant") return t.ms;
  return t.kind === "floating" ? t.wall : null;
}

/** One VEVENT; its times only when `timed` (the event a card shows: resolving a zone is the costly part of a parse). */
function eventOf(c: IcsComponent, zones: ReadonlyMap<string, IcsComponent>, timed: boolean): IcsEvent {
  const text = (name: string) => {
    const p = prop(c, name);
    const v = p ? unescapeText(p.value).trim() : "";
    return v || null;
  };
  const start = timed ? prop(c, "DTSTART") : null;
  const startTime = start ? timeOf(start, zones) : null;
  const endProp = timed ? prop(c, "DTEND") : null;
  const duration = prop(c, "DURATION");
  let end = endProp ? timeOf(endProp, zones) : null;
  if (!end && startTime && duration) {
    const d = durationParts(duration.value);
    if (d) end = addDuration(startTime, d, zones);
  }
  // RFC 5545 §3.6.1: a date alone lasts the day; a time alone has no length
  if (!end && startTime?.kind === "date") end = addDuration(startTime, { days: 1, ms: 0 }, zones);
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
    organizer: organizers[0] ? icsPerson(organizers[0]) : null,
    organizers: organizers.length,
    attendees: c.props.filter((p) => p.name === "ATTENDEE").map((p) => ({ ...icsPerson(p), partstat: (param(p, "PARTSTAT") ?? "NEEDS-ACTION").toUpperCase(), prop: p })),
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
  const masters = comps.filter((c) => !prop(c, "RECURRENCE-ID"));
  if (masters.length > 1) return null;
  // the series first (the event a card shows, else the first instance): only its times are resolved
  const ordered = [...masters, ...comps.filter((c) => prop(c, "RECURRENCE-ID"))];
  return { method, uid, events: ordered.map((c, i) => eventOf(c, zones, i === 0)), zones };
}
