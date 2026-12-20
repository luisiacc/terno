import { PART_START_HOUR, type PartOfDay } from "./part-of-day";
import { REMIND_MORNING } from "./reminders";

/**
 * Plan 446 §3.9: a `when` span ("tomorrow at 10", "el viernes a las 9") read deterministically, English and Spanish, in
 * the user's zone. Only an unambiguous future instant comes back as `instant`; anything a person could mean two ways is
 * `ambiguous` (the picker opens, prefilled with `at` when there's a sensible guess); null when the words aren't a time.
 * The whole span must read: one unknown word and it's null.
 *
 * The rules:
 * - **A bare hour** (no am/pm, no "de la tarde", no part of the day, not a 24-hour clock) reads as whichever of its two
 *   readings falls in working hours, 8:00–17:59: "at 9" is 9:00, "at 3" is 15:00, "at 12" is noon. Neither does for 6
 *   and 7, so those are ambiguous ("hour"). A 24-hour clock is a leading zero ("09:00"), 0 or 13–23, or "17h".
 * - **No day said:** today, or tomorrow once that time has passed ("at 10am" at 11:00); a working-hours guess that has
 *   passed today is ambiguous instead, since the other half of the day may be meant ("at 10" at 11:00: 22:00?).
 * - **A day with no time** is the day at 9:00 (`REMIND_MORNING`), `allDay`; a part of a day is its start (plan 210:
 *   morning 9:00, afternoon 13:00, evening and "tonight" 18:00).
 * - **Weekdays:** "Friday" is the next one after today; said on a Friday it's ambiguous ("day", prefilled a week on).
 *   "This Friday" is the coming one, today included. "Next Friday" is next week's (by `weekStartsOn`, Monday unless
 *   given), and ambiguous ("day") when the coming Friday is still in this week, since people mean either. "El próximo
 *   viernes" and "el viernes que viene" are "next". "Friday next week" and "next week" (its first day) are never ambiguous.
 * - **Dates without a year** are the next one, today included ("Jan 5" in December is next year's). "3/4" is ambiguous
 *   unless only one of month/day and day/month reads.
 * - **In N minutes/hours** is elapsed time; **in N days/weeks/months** is calendar days (months clamp to the month's end).
 * - **Vague** words ("soon", "later", "this week", "pronto", "más tarde", the weekend, next month) are ambiguous; the
 *   weekend is prefilled with Saturday at 9:00. Midnight is ambiguous ("hour", prefilled with the day's end).
 * - **Past or now** is ambiguous ("past"), prefilled with the next whole hour when the day is today.
 * - Words that contradict each other ("tomorrow Friday", "viernes 19" on a Saturday the 19th, "10pm in the morning",
 *   "in 2 hours at 10") are "conflict", with no guess: neither half is more likely what was meant.
 *
 * Wall times are built in the zone with `Intl` alone, across DST: "tomorrow at 10" is 10:00 local on either side of a
 * change; a wall time a spring-forward skips moves on by the gap (2:30 → 3:30), and a repeated one is the first.
 */
export type WhenAmbiguity = "past" | "hour" | "day" | "vague" | "conflict";

export type ParsedWhen =
  | { kind: "instant"; at: number; allDay: boolean }
  /** `at`: a guess to prefill the picker with, when there's a sensible one */
  | { kind: "ambiguous"; reason: WhenAmbiguity; at?: number };

export interface WhenOptions {
  now: number;
  /** IANA zone the words are read in (an unknown one throws, as `Intl` does) */
  timeZone: string;
  /** the week's first day, for "next week" and "next Friday": 0 Sunday, 1 Monday (the default) */
  weekStartsOn?: 0 | 1;
}

/** the hour a day said without a time is at */
export const WHEN_DEFAULT_HOUR = REMIND_MORNING;

/** a when span is a few words; anything longer isn't one, and parsing it is wasted work */
const MAX_CHARS = 120;
const MAX_TOKENS = 14;

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;
/** working hours, for a bare hour's reading: [from, until) */
const WORK_FROM = 8;
const WORK_UNTIL = 18;

export function parseWhen(phrase: string, o: WhenOptions): ParsedWhen | null {
  if (phrase.length > MAX_CHARS) return null;
  const t = tokens(phrase);
  if (t.length === 0 || t.length > MAX_TOKENS) return null;
  const said = read(t);
  return said ? resolve(said, o) : null;
}

/** What a span that reads says, before it's placed (plan 511): a day, a clock, or both, and an hour that could be either half of the day. Null: it doesn't read. */
export function phraseSays(phrase: string): { day: boolean; clock: boolean; hour: number | null } | null {
  if (phrase.length > MAX_CHARS) return null;
  const t = tokens(phrase);
  const s = t.length > 0 && t.length <= MAX_TOKENS ? read(t) : null;
  if (!s) return null;
  return {
    day: s.rel !== undefined || s.date !== undefined || s.dom !== undefined || s.weekday !== undefined,
    clock: s.clock !== undefined,
    // an hour nothing says the half of: "at 7" is either
    hour: s.clock && !s.clock.h24 && !s.am && !s.pm && !s.part && s.clock.h >= 1 && s.clock.h <= 12 ? s.clock.h : null,
  };
}

// ---- reading the words ----

type Weekday = { wd: number; mod: "bare" | "this" | "next" };
type DateSaid = { y: number | null; m: number; d: number } | "unsure";
type Clock = { h: number; m: number; h24: boolean };

interface Said {
  vague: boolean;
  weekend: boolean;
  conflict: boolean;
  /** days from today: today 0, tomorrow 1, in N days */
  rel?: number;
  months?: number;
  date?: DateSaid;
  /** a day of the month alone: "the 20th", "el 20" */
  dom?: number;
  weekday?: Weekday;
  nextWeek: boolean;
  clock?: Clock;
  midnight: boolean;
  part?: PartOfDay;
  am: boolean;
  pm: boolean;
  /** "in 2 hours": elapsed time */
  durMs?: number;
}

function tokens(phrase: string): string[] {
  const s = phrase
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "") // mañana → manana, mediodía → mediodia
    .toLowerCase()
    .replace(/['’]/g, "") // o'clock
    .replace(/(?<![a-z])([ap])\.\s?m(?:\.|(?![a-z]))/g, "$1m") // a.m., p. m.
    .replace(/(\d)h(\d{2})(?!\d)/g, "$1:$2") // 17h30
    .replace(/(\d)\.(\d{2})(?!\d)/g, "$1:$2") // 10.30
    .replace(/(\d)(am|pm|h|hs|hrs)(?![a-z])/g, "$1 $2") // 10am, 17h
    .replace(/@/g, " at ")
    .replace(/[^\p{L}\p{N}:/\-\s]/gu, " ");
  return s.split(/\s+/).filter(Boolean);
}

const EN_NUMBERS: Readonly<Record<string, number>> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
};
const ES_NUMBERS: Readonly<Record<string, number>> = {
  una: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, once: 11, doce: 12,
};
const NUMBERS: Readonly<Record<string, number>> = { ...EN_NUMBERS, ...ES_NUMBERS };
/** a count before a unit may also be an article: "in an hour", "en una semana" */
const ARTICLES: Readonly<Record<string, number>> = { a: 1, an: 1, un: 1 };

type Unit = "minute" | "hour" | "day" | "week" | "month";
const UNITS: Readonly<Record<string, Unit>> = {
  minute: "minute", minutes: "minute", min: "minute", mins: "minute", minuto: "minute", minutos: "minute",
  hour: "hour", hours: "hour", hr: "hour", hrs: "hour", h: "hour", hora: "hour", horas: "hour",
  day: "day", days: "day", dia: "day", dias: "day",
  week: "week", weeks: "week", wk: "week", wks: "week", semana: "week", semanas: "week",
  month: "month", months: "month", mes: "month", meses: "month",
};

const MONTHS: Readonly<Record<string, number>> = {
  jan: 1, january: 1, ene: 1, enero: 1,
  feb: 2, february: 2, febrero: 2,
  mar: 3, march: 3, marzo: 3,
  apr: 4, april: 4, abr: 4, abril: 4,
  may: 5, mayo: 5,
  jun: 6, june: 6, junio: 6,
  jul: 7, july: 7, julio: 7,
  aug: 8, august: 8, ago: 8, agosto: 8,
  sep: 9, sept: 9, september: 9, septiembre: 9, setiembre: 9,
  oct: 10, october: 10, octubre: 10,
  nov: 11, november: 11, noviembre: 11,
  dec: 12, december: 12, dic: 12, diciembre: 12,
};

// Spanish weekdays have no short forms here: "mar" is March
const WEEKDAYS: Readonly<Record<string, number>> = {
  sunday: 0, sun: 0, domingo: 0,
  monday: 1, mon: 1, lunes: 1,
  tuesday: 2, tue: 2, tues: 2, martes: 2,
  wednesday: 3, wed: 3, weds: 3, miercoles: 3,
  thursday: 4, thu: 4, thur: 4, thurs: 4, jueves: 4,
  friday: 5, fri: 5, viernes: 5,
  saturday: 6, sat: 6, sabado: 6,
};

/** words that carry nothing alone */
const FILLER = new Set(["on", "the", "el", "of", "de", "del", "at", "oclock"]);

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

function put<K extends "rel" | "months" | "date" | "dom" | "weekday" | "clock" | "part" | "durMs">(s: Said, k: K, v: NonNullable<Said[K]>): void {
  if (s[k] !== undefined && !same(s[k], v)) s.conflict = true;
  else s[k] = v;
}

function putClock(s: Said, c: Clock): void {
  // "12 noon": the same clock said twice, the second one settling it
  if (s.clock && s.clock.h === c.h && s.clock.m === c.m) s.clock = { ...c, h24: s.clock.h24 || c.h24 };
  else put(s, "clock", c);
}

const part = (p: PartOfDay, today = false) => (s: Said) => {
  put(s, "part", p);
  if (today) put(s, "rel", 0);
};

const vague = (s: Said) => (s.vague = true);
const weekend = (s: Said) => (s.weekend = true);
const nextWeek = (s: Said) => (s.nextWeek = true);
const am = (s: Said) => (s.am = true);
const pm = (s: Said) => (s.pm = true);
const noon = (s: Said) => putClock(s, { h: 12, m: 0, h24: true });
const midnight = (s: Said) => (s.midnight = true);
const rel = (n: number) => (s: Said) => put(s, "rel", n);

/** fixed phrases, a token's alternatives split by "|"; the longest match wins */
const PHRASES: readonly (readonly [readonly (readonly string[])[], (s: Said) => void])[] = (
  [
    ["soon|later|sometime|someday|eventually|asap|pronto|luego|enseguida", vague],
    ["in a bit|while", vague],
    ["in a little while", vague],
    ["mas tarde", vague],
    ["en un rato", vague],
    ["dentro de un rato", vague],
    ["algun dia", vague],
    ["this week", vague],
    ["esta semana", vague],
    ["next month", vague],
    // "el" before these is filler
    ["mes que viene", vague],
    ["mes proximo", vague],
    ["proximo mes", vague],
    ["weekend", weekend],
    ["this|next weekend", weekend],
    ["fin de semana", weekend],
    ["este|el fin de semana", weekend],
    ["el proximo fin de semana", weekend],
    ["fin de semana que viene", weekend],
    ["today|hoy", rel(0)],
    ["tomorrow|tmrw|manana", rel(1)],
    ["pasado manana", rel(2)],
    ["day after tomorrow", rel(2)],
    ["yesterday|ayer", rel(-1)],
    ["morning", part("morning")],
    ["in the morning", part("morning")],
    ["por|en|de la manana", part("morning")],
    ["this morning", part("morning", true)],
    ["esta manana", part("morning", true)],
    ["afternoon", part("afternoon")],
    ["in the afternoon", part("afternoon")],
    ["por|en|de la tarde", part("afternoon")],
    ["this afternoon", part("afternoon", true)],
    ["esta tarde", part("afternoon", true)],
    ["evening|night", part("evening")],
    ["in the evening", part("evening")],
    ["at night", part("evening")],
    ["por|en|de la noche", part("evening")],
    ["this evening", part("evening", true)],
    ["tonight", part("evening", true)],
    ["esta noche", part("evening", true)],
    ["am", am],
    ["pm", pm],
    ["de madrugada", am],
    ["de la madrugada", am],
    ["noon|midday|mediodia", noon],
    ["al|a mediodia", noon],
    ["midnight|medianoche", midnight],
    ["a medianoche", midnight],
    ["a la medianoche", midnight],
    ["next week", nextWeek],
    ["la proxima semana", nextWeek],
    ["proxima semana", nextWeek],
    ["la semana proxima", nextWeek],
    ["semana proxima", nextWeek],
    ["la semana que viene", nextWeek],
    ["semana que viene", nextWeek],
  ] as const
)
  .map(([p, effect]) => [p.split(" ").map((w) => w.split("|")), effect] as const)
  .sort((a, b) => b[0].length - a[0].length);

function phraseAt(t: readonly string[], i: number, s: Said): number {
  for (const [words, effect] of PHRASES) {
    if (words.every((alts, k) => alts.includes(t[i + k] ?? ""))) {
      effect(s);
      return words.length;
    }
  }
  return 0;
}

const DIGITS = /^\d{1,2}$/;
const ORDINAL = /^(\d{1,2})(?:st|nd|rd|th)$/;
const YEAR = /^\d{4}$/;
const plain = (tok: string | undefined): number | null => (tok !== undefined && DIGITS.test(tok) ? Number(tok) : null);
/** words after a number that make it a clock, not a day of the month */
const CLOCK_AFTER = new Set(["am", "pm", "h", "hs", "hrs", "horas", "oclock", "y", "menos"]);

/** "Friday", "this Friday", "next Friday", "el próximo viernes", "el viernes que viene", and "viernes 18" (its date) */
function weekdayAt(t: readonly string[], i: number, s: Said): number {
  let j = i;
  let mod: Weekday["mod"] = "bare";
  if (t[j] === "this" || t[j] === "este" || t[j] === "coming") {
    mod = "this";
    j += t[j] === "this" && t[j + 1] === "coming" ? 2 : 1;
  } else if (t[j] === "next" || t[j] === "proximo") {
    mod = "next";
    j++;
  } else if (t[j] === "el" && t[j + 1] === "proximo") {
    mod = "next";
    j += 2;
  }
  const wd = WEEKDAYS[t[j] ?? ""];
  if (wd === undefined) return 0;
  j++;
  if (mod === "bare" && t[j] === "que" && t[j + 1] === "viene") {
    mod = "next";
    j += 2;
  } else if (mod === "bare" && t[j] === "proximo") {
    mod = "next";
    j++;
  }
  put(s, "weekday", { wd, mod });
  // "el viernes 18": a bare number after a weekday is its date, unless a clock or a month follows
  const n = plain(t[j]);
  if (n !== null && n >= 1 && n <= 31 && !CLOCK_AFTER.has(t[j + 1] ?? "") && MONTHS[t[j + 1] ?? ""] === undefined && !(t[j + 1] === "de" && MONTHS[t[j + 2] ?? ""] !== undefined)) {
    put(s, "dom", n);
    j++;
  }
  return j - i;
}

/** "in 2 hours", "en 3 días", "dentro de media hora", "2 days from now" */
function durationAt(t: readonly string[], i: number, s: Said): number {
  let j = i;
  let lead = true;
  if (t[j] === "in" || t[j] === "en" || t[j] === "within") j++;
  else if (t[j] === "dentro" && t[j + 1] === "de") j += 2;
  else lead = false;
  let n: number | undefined;
  let unit: Unit | undefined;
  if (lead && t[j] === "half" && (t[j + 1] === "an" || t[j + 1] === "a") && t[j + 2] === "hour") {
    n = 30;
    unit = "minute";
    j += 3;
  } else if (lead && t[j] === "media" && t[j + 1] === "hora") {
    n = 30;
    unit = "minute";
    j += 2;
  } else {
    const tok = t[j] ?? "";
    n = /^\d{1,3}$/.test(tok) ? Number(tok) : (NUMBERS[tok] ?? ARTICLES[tok]);
    unit = UNITS[t[j + 1] ?? ""];
    if (n === undefined || unit === undefined) return 0;
    j += 2;
  }
  if (t[j] === "from" && t[j + 1] === "now") j += 2;
  else if (!lead) return 0;
  if (unit === "minute") put(s, "durMs", n * MINUTE_MS);
  else if (unit === "hour") put(s, "durMs", n * HOUR_MS);
  else if (unit === "day") put(s, "rel", n);
  else if (unit === "week") put(s, "rel", n * 7);
  else put(s, "months", n);
  return j - i;
}

/** "2026-12-20", "12/20", "Dec 20", "December 20th 2026", "20 de diciembre (de 2026)", "the 20th", "el 20" */
function dateAt(t: readonly string[], i: number, s: Said): number {
  const lead = t[i] === "el" ? 1 : 0;
  const j = i + lead;
  const tok = t[j] ?? "";
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(tok);
  if (iso) {
    put(s, "date", { y: Number(iso[1]), m: Number(iso[2]), d: Number(iso[3]) });
    return lead + 1;
  }
  const slash = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?$/.exec(tok);
  if (slash) {
    const a = Number(slash[1]);
    const b = Number(slash[2]);
    const y = slash[3] ? Number(slash[3].length === 2 ? `20${slash[3]}` : slash[3]) : null;
    // month/day or day/month: settled only when one reading isn't a date
    const md = a <= 12 && b <= 31 ? { y, m: a, d: b } : null;
    const dm = b <= 12 && a <= 31 ? { y, m: b, d: a } : null;
    if (!md && !dm) return 0;
    put(s, "date", md && dm && !same(md, dm) ? "unsure" : (md ?? dm)!);
    return lead + 1;
  }
  const month = MONTHS[tok];
  if (month !== undefined) {
    const d = dayNumber(t[j + 1]);
    if (d === null) return 0;
    const y = YEAR.test(t[j + 2] ?? "") ? Number(t[j + 2]) : null;
    put(s, "date", { y, m: month, d });
    return lead + (y === null ? 2 : 3);
  }
  const d = dayNumber(tok);
  if (d === null) return 0;
  let k = j + 1;
  if (t[k] === "de" || t[k] === "of") k++;
  const m = MONTHS[t[k] ?? ""];
  if (m !== undefined) {
    k++;
    let y: number | null = null;
    const yk = t[k] === "de" || t[k] === "del" ? k + 1 : k;
    if (YEAR.test(t[yk] ?? "")) {
      y = Number(t[yk]);
      k = yk + 1;
    }
    put(s, "date", { y, m, d });
    return k - i;
  }
  // a day of the month alone: an ordinal, or Spanish "el 20" with no clock after it
  if (ORDINAL.test(tok) || (lead && !CLOCK_AFTER.has(t[j + 1] ?? ""))) {
    put(s, "dom", d);
    return lead + 1;
  }
  return 0;
}

function dayNumber(tok: string | undefined): number | null {
  const m = tok === undefined ? null : (ORDINAL.exec(tok) ?? DIGITS.exec(tok));
  if (!m) return null;
  const d = Number(m[1] ?? m[0]);
  return d >= 1 && d <= 31 ? d : null;
}

/** "at 10", "10am", "10:30", "a las 10 y media", "a la una", "17h", "17:00" */
function clockAt(t: readonly string[], i: number, s: Said): number {
  let j = i;
  // an hour in words follows its own language's prefix: "at once" isn't 11:00
  let words: Readonly<Record<string, number>> | null = EN_NUMBERS;
  if (t[j] === "at" || t[j] === "around") j++;
  else if ((t[j] === "a" || t[j] === "sobre" || t[j] === "hacia") && (t[j + 1] === "las" || t[j + 1] === "la")) {
    j += 2;
    words = ES_NUMBERS;
  } else if (t[j] === "las") {
    j++;
    words = ES_NUMBERS;
  } else words = null;
  const prefixed = words !== null;
  const tok = t[j] ?? "";
  const num = /^(\d{1,2})(?::(\d{2}))?$/.exec(tok);
  let h: number;
  let m = 0;
  let marked = prefixed;
  let h24 = false;
  if (num) {
    h = Number(num[1]);
    if (num[2] !== undefined) {
      m = Number(num[2]);
      marked = true;
    }
    h24 = (tok.startsWith("0") && num[1]!.length === 2) || h === 0 || h >= 13;
  } else if (words?.[tok] !== undefined) {
    h = words[tok]!;
  } else return 0;
  j++;
  let ampm: "am" | "pm" | null = null;
  if (t[j] === "am" || t[j] === "pm") {
    ampm = t[j] as "am" | "pm";
    marked = true;
    j++;
  } else if (t[j] === "h" || t[j] === "hs" || t[j] === "hrs" || t[j] === "horas") {
    h24 = true;
    marked = true;
    j++;
  }
  if (t[j] === "oclock") j++;
  else if (t[j] === "en" && t[j + 1] === "punto") j += 2;
  if (!num?.[2] && t[j] === "y" && (t[j + 1] === "media" || t[j + 1] === "cuarto")) {
    m = t[j + 1] === "media" ? 30 : 15;
    j += 2;
  } else if (!num?.[2] && t[j] === "menos" && t[j + 1] === "cuarto") {
    // "las 10 menos cuarto": 9:45, keeping the hour's half of the day
    h = h === 1 ? 12 : h === 0 ? 23 : h - 1;
    m = 45;
    j += 2;
  }
  // "12 noon": the word after says it's a clock
  if (t[j] === "noon" || t[j] === "midday" || t[j] === "mediodia") marked = true;
  // a bare number is a clock only with a mark: "Friday 9" isn't read
  if (!marked || h > 23 || m > 59) return 0;
  if (ampm === "am") s.am = true;
  else if (ampm === "pm") s.pm = true;
  putClock(s, { h, m, h24 });
  return j - i;
}

function read(t: readonly string[]): Said | null {
  const s: Said = { vague: false, weekend: false, conflict: false, nextWeek: false, midnight: false, am: false, pm: false };
  let meaningful = false;
  for (let i = 0; i < t.length; ) {
    const n = phraseAt(t, i, s) || weekdayAt(t, i, s) || durationAt(t, i, s) || dateAt(t, i, s) || clockAt(t, i, s);
    if (n > 0) {
      meaningful = true;
      i += n;
    } else if (FILLER.has(t[i]!)) i++;
    else return null;
  }
  return meaningful ? s : null;
}

// ---- the zone ----

interface Day {
  y: number;
  /** 1–12 */
  m: number;
  d: number;
}
interface Wall extends Day {
  h: number;
  mi: number;
  s: number;
}

const formats = new Map<string, Intl.DateTimeFormat>();
function format(timeZone: string): Intl.DateTimeFormat {
  let f = formats.get(timeZone);
  if (!f) {
    // a handful of zones in practice; bounded all the same
    if (formats.size >= 16) formats.clear();
    f = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" });
    formats.set(timeZone, f);
  }
  return f;
}

function wallAt(ms: number, timeZone: string): Wall {
  const p = { year: 0, month: 0, day: 0, hour: 0, minute: 0, second: 0 };
  for (const x of format(timeZone).formatToParts(ms)) if (x.type in p) p[x.type as keyof typeof p] = Number(x.value);
  return { y: p.year, m: p.month, d: p.day, h: p.hour % 24, mi: p.minute, s: p.second };
}

/** the zone's wall clock minus UTC at an instant */
function offsetAt(ms: number, timeZone: string): number {
  const w = wallAt(ms, timeZone);
  return Date.UTC(w.y, w.m - 1, w.d, w.h, w.mi, w.s) - Math.floor(ms / 1000) * 1000;
}

/** a wall time in the zone: a repeated one is the first, a skipped one moves on by the gap */
function zoned(day: Day, h: number, mi: number, timeZone: string): number {
  const local = Date.UTC(day.y, day.m - 1, day.d, h, mi);
  const before = offsetAt(local - DAY_MS, timeZone);
  const after = offsetAt(local + DAY_MS, timeZone);
  for (const o of before === after ? [before] : [Math.max(before, after), Math.min(before, after)]) {
    const w = wallAt(local - o, timeZone);
    if (w.d === day.d && w.h === h && w.mi === mi) return local - o;
  }
  return local - before;
}

const addDays = (day: Day, n: number): Day => {
  const u = new Date(Date.UTC(day.y, day.m - 1, day.d + n));
  return { y: u.getUTCFullYear(), m: u.getUTCMonth() + 1, d: u.getUTCDate() };
};
const daysIn = (y: number, m: number): number => new Date(Date.UTC(y, m, 0)).getUTCDate();
const valid = (d: Day): boolean => d.m >= 1 && d.m <= 12 && d.d >= 1 && d.d <= daysIn(d.y, d.m);
const weekdayOf = (d: Day): number => new Date(Date.UTC(d.y, d.m - 1, d.d)).getUTCDay();
const sameDay = (a: Day, b: Day): boolean => a.y === b.y && a.m === b.m && a.d === b.d;
const before = (a: Day, b: Day): boolean => a.y !== b.y ? a.y < b.y : a.m !== b.m ? a.m < b.m : a.d < b.d;

function addMonths(day: Day, n: number): Day {
  const total = day.m - 1 + n;
  const y = day.y + Math.floor(total / 12);
  const m = (total % 12) + 1;
  return { y, m, d: Math.min(day.d, daysIn(y, m)) };
}

// ---- deciding ----

const ambiguous = (reason: WhenAmbiguity, at?: number): ParsedWhen => (at === undefined ? { kind: "ambiguous", reason } : { kind: "ambiguous", reason, at });

type Half = "am" | "pm" | "evening" | null;

/** the clock's hour on a 24-hour clock, given what fixes its half of the day; "hour" when nothing does */
function hourOf(c: Clock, half: Half): number | "hour" | "conflict" {
  const { h } = c;
  if (c.h24) {
    if (h === 12) return 12;
    // "09:00 de la mañana" agrees; "09:00 pm" and "17:00 am" don't
    if (h < 12) return half === null || half === "am" ? h : "conflict";
    return half === "am" ? "conflict" : h;
  }
  if (h === 0 || h > 12) return "conflict";
  if (half === "am") return h % 12;
  if (half === "pm") return h === 12 ? 12 : h + 12;
  // evening: "a las 9 de la noche" is 21:00; 12 and the small hours ("a las 2 de la noche") could be either side of midnight
  if (half === "evening") return h === 12 || h <= 4 ? "hour" : h + 12;
  const low = h % 12;
  if (low >= WORK_FROM && low < WORK_UNTIL) return low;
  if (low + 12 >= WORK_FROM && low + 12 < WORK_UNTIL) return low + 12;
  return "hour";
}

function resolve(s: Said, o: WhenOptions): ParsedWhen {
  const { now, timeZone } = o;
  const weekStart = o.weekStartsOn ?? 1;
  if (s.conflict) return ambiguous("conflict");
  const wall = wallAt(now, timeZone);
  const today: Day = { y: wall.y, m: wall.m, d: wall.d };
  const future = (at: number): number | undefined => (at > now ? at : undefined);
  const todayWd = weekdayOf(today);
  if (s.vague || s.weekend) {
    return s.weekend ? ambiguous("vague", zoned(addDays(today, ((6 - todayWd + 7) % 7) || 7), WHEN_DEFAULT_HOUR, 0, timeZone)) : ambiguous("vague");
  }
  const days = [s.rel !== undefined, s.months !== undefined, s.date !== undefined, s.dom !== undefined].filter(Boolean).length;
  if (s.durMs !== undefined) {
    if (days || s.weekday || s.nextWeek || s.clock || s.part || s.midnight || s.am || s.pm) return ambiguous("conflict");
    const at = now + s.durMs;
    return at > now ? { kind: "instant", at, allDay: false } : ambiguous("past");
  }
  if (days > 1 || (s.nextWeek && days > 0)) return ambiguous("conflict");

  let day: Day | undefined;
  let unsureDay = false;
  if (s.date === "unsure") return ambiguous("day");
  if (s.date) {
    const { m, d } = s.date;
    const y = s.date.y ?? (before({ y: today.y, m, d }, today) ? today.y + 1 : today.y);
    day = { y, m, d };
    if (!valid(day)) return ambiguous("day");
  } else if (s.dom !== undefined) {
    // this month's, or the next month that has that day
    for (let k = 0; k < 3 && !day; k++) {
      const first = addMonths({ y: today.y, m: today.m, d: 1 }, k);
      const c = { ...first, d: s.dom };
      if (valid(c) && !before(c, today)) day = c;
    }
    if (!day) return ambiguous("day");
  } else if (s.rel !== undefined) day = addDays(today, s.rel);
  else if (s.months !== undefined) day = addMonths(today, s.months);

  const nextWeekStart = addDays(today, ((weekStart - todayWd + 7) % 7) || 7);
  if (s.weekday) {
    const { wd, mod } = s.weekday;
    const ahead = (wd - todayWd + 7) % 7;
    const inNextWeek = addDays(nextWeekStart, (wd - weekStart + 7) % 7);
    let pick: Day;
    if (s.nextWeek) pick = inNextWeek;
    else if (mod === "next") {
      pick = inNextWeek;
      // "next Friday" while this week's is still ahead: that one, or next week's?
      unsureDay = !sameDay(addDays(today, ahead || 7), inNextWeek);
    } else if (mod === "this") pick = addDays(today, ahead);
    else {
      pick = addDays(today, ahead || 7);
      unsureDay = ahead === 0; // "Friday", said on a Friday
    }
    if (day) {
      // a date and a weekday: the date, when they agree
      if (weekdayOf(day) !== wd) return ambiguous("conflict");
      unsureDay = false;
    } else day = pick;
  } else if (s.nextWeek) day = nextWeekStart;

  const explicitDay = day !== undefined;
  const on: Day = day ?? today;
  const amPart = s.part === "morning";
  const pmPart = s.part === "afternoon";
  if ((s.am && s.pm) || (s.am && (pmPart || s.part === "evening")) || (s.pm && amPart)) return ambiguous("conflict");
  const half: Half = s.am || amPart ? "am" : s.part === "evening" ? "evening" : s.pm || pmPart ? "pm" : null;

  const firstFuture = (hours: readonly number[], mi: number): number | undefined => {
    for (const d of explicitDay ? [on] : [on, addDays(on, 1)]) {
      for (const h of [...hours].sort((a, b) => a - b)) {
        const at = zoned(d, h, mi, timeZone);
        if (at > now) return at;
      }
    }
    return undefined;
  };

  if (s.midnight) {
    if (s.clock) return ambiguous("conflict");
    // the start of the day or its end: offer its end
    return ambiguous("hour", future(zoned(addDays(on, 1), 0, 0, timeZone)));
  }
  let h: number;
  let mi = 0;
  let allDay = false;
  let guessed = false;
  if (s.clock) {
    const r = hourOf(s.clock, half);
    if (r === "conflict") return ambiguous("conflict");
    mi = s.clock.m;
    if (r === "hour") {
      // "a las 2 de la noche" is most likely the small hours after the day
      if (half === "evening") return ambiguous("hour", future(zoned(addDays(on, 1), s.clock.h % 12, mi, timeZone)));
      return ambiguous("hour", firstFuture([s.clock.h % 12, (s.clock.h % 12) + 12], mi));
    }
    h = r;
    guessed = !s.clock.h24 && half === null;
  } else if (s.part) h = PART_START_HOUR[s.part];
  else if (s.am || s.pm) return ambiguous("hour");
  else {
    h = WHEN_DEFAULT_HOUR;
    allDay = true;
  }

  const at = zoned(on, h, mi, timeZone);
  if (unsureDay) return ambiguous("day", future(at));
  if (at > now) return { kind: "instant", at, allDay };
  if (!explicitDay) {
    // no day said and today's has passed: the next one, unless the other half of today may be meant
    const next = zoned(addDays(on, 1), h, mi, timeZone);
    return guessed ? ambiguous("hour", next) : { kind: "instant", at: next, allDay };
  }
  if (!sameDay(on, today) || wall.h >= 23) return ambiguous("past");
  return ambiguous("past", zoned(today, wall.h + 1, 0, timeZone));
}
