import { phraseSays, parseWhen } from "../time-phrase";
import { instantsAt, regionClock } from "../zone-clock";
import { zoneBeside, zoneLine, type ZoneSaid } from "./zone-words";

/**
 * Plan 511: the times an email's own words name, English and Spanish, with no model. This finds the spans ("Thursday at 3",
 * "martes 27 a las 16:00") and puts together what a sentence spreads out ("Tue at 2 or Wed at 4", "Thursday at 3 or 4",
 * "3–4 pm"); `parseWhen` says when each one is, as of when the mail was written. What the mail does with a time is
 * `intent.ts`'s. A time read two ways comes back unsure: nothing here guesses a day.
 */
export interface MailTime {
  startMs: number;
  /** what the mail says it lasts until, by a range or a length; null: it doesn't say */
  endMs: number | null;
  /** a day with no clock: `startMs` is its local midnight in the zone read */
  allDay: boolean;
  /** "between 2 and 5": any time in it, not a meeting that long */
  window: boolean;
  /** false: the words read two ways ("next Thursday" with this one still ahead), or their zone isn't known */
  sure: boolean;
  /** the zone the mail named beside it, when it isn't the reader's */
  zone: string | null;
  /** its edge of a stretch, not the time itself: "after 3 PM", "until 5", "from 2 onwards" */
  limit: boolean;
  quote: string;
  /** which of the text's sentences says it */
  sentence: number;
}

export interface FindTimesOptions {
  /** when it was written: what "tomorrow" counts from */
  sentAt: number;
  /** the reader's zone: what a time with no zone beside it is read in */
  zone: string;
  weekStartsOn?: 0 | 1;
  /** the day already being talked about (as it's written: "2026-10-29"), which a clock on its own then means */
  day?: string;
}

/** an ask sits near the top, and a pasted document isn't one */
const MAX_TEXT = 8_000;
const MAX_TIMES = 8;
const SPAN_WORDS = 9;
const MINUTE_MS = 60_000;

/** A line or a sentence each; "a.m.", "Oct." and "10.30" end none. */
export function sentencesOf(text: string): string[] {
  return text
    .slice(0, MAX_TEXT)
    .replace(/\r/g, "")
    .split(/\n+|(?<=[!?])\s+|(?<=[^\s.]{2}(?<!\b(?:[ap]\.m|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec|ene|abr|ago|dic|mon|tue|wed|thu|fri|sat|sun|lun|mi[eé]|jue|vie|s[aá]b|dom|approx|aprox))\.)\s+(?=\S)/iu)
    .map((s) => s.trim())
    .filter(Boolean);
}

const CLOCK = String.raw`\d{1,2}(?::\d{2}|\.\d{2}(?!\d))?(?:\s?[ap]\.?\s?m\b\.?|\s?hr?s?\b)?`;
const DAYISH = /\b(?:mon|tue|wed|thu|fri|sat|sun|lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo|today|tonight|tomorrow|tmrw|hoy|ma[ñn]ana|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|ene|abr|ago|dic)|\d{1,2}\/\d{1,2}|\d{4}-\d{2}|\b(?:the|el|d[ií]a)\s+\d{1,2}\b|\d(?:st|nd|rd|th)\b/iu;
const RANGE = new RegExp(String.raw`(?<lead>\b(?:from|between|de|desde|entre)\s+(?:las?\s+)?)?(?<![\d/:.-])(?<from>${CLOCK})\s*(?:-|–|—|\bto\b|\buntil\b|\btill?\b|\band\b|\ba\b|\by\b|\bhasta\b)\s*(?:las?\s+)?(?<to>${CLOCK})(?![\d/:-]|\s*(?:days?|weeks?|people|personas|d[ií]as|semanas|min|%))`, "giu");
const LENGTH = /\b(?:(?<n>\d{1,3})[\s-]?(?<unit>min(?:ute|uto)?s?|h(?:ou)?rs?|horas?)|(?<half>half[\s-](?:an[\s-])?hour|media hora)|(?<one>an hour|one hour|one-hour|una hora))\b/giu;

const EDGE = String.raw`\b(?:by|before|until|till|til|since|after|as of|starting|any ?time (?:from|after)|earliest|latest|from|antes (?:de|del)|hasta|para(?= el (?:fin|final))|desde|despues (?:de|del)|a partir (?:de|del)) (?:el |the |las? |a las? |at |noon |\w+day )?`;
const LIMIT_BEFORE = new RegExp(`${EDGE}$`);
const LIMIT_WITHIN = new RegExp(`${EDGE}\\d`);
const LIMIT_AFTER = /^\s*(?:or (?:later|after|earlier|before)|onwards?\b|and (?:later|after)|o (?:mas tarde|despues|antes)|en adelante)/;
const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

const clean = (clock: string) => clock.replace(/(\d)\.(\d{2})/, "$1:$2").replace(/\s|\./g, "").toLowerCase();

/** minutes of a clock on its own, its half of the day as written or as `half` */
function minutesOf(clock: string, half?: "am" | "pm"): number | null {
  const m = /^(\d{1,2})(?::(\d{2}))?(am|pm|hr?s?)?$/.exec(clean(clock));
  if (!m) return null;
  const said = m[3] === "am" || m[3] === "pm" ? m[3] : half;
  const h = Number(m[1]);
  const mi = Number(m[2] ?? 0);
  if (mi > 59 || h > 23 || (said && (h < 1 || h > 12))) return null;
  return (said ? (h % 12) + (said === "pm" ? 12 : 0) : h) * 60 + mi;
}

const halfOf = (clock: string): "am" | "pm" | undefined => /(am|pm)$/.exec(clean(clock))?.[1] as "am" | "pm" | undefined;

interface Range {
  at: number;
  /** minutes from its start to its end */
  minutes: number;
  window: boolean;
}

/**
 * The sentence with one clock for each time: "3–4 pm" is "3pm" with its length kept beside it, and the second half of "at 3
 * or 4" gets its own "at", so `parseWhen` reads each alone.
 */
function oneClockEach(sentence: string): { text: string; ranges: Range[] } {
  const ranges: Range[] = [];
  let text = "";
  let done = 0;
  for (const m of sentence.matchAll(RANGE)) {
    const start = rangeStart(m, sentence);
    if (!start) continue;
    text += sentence.slice(done, m.index);
    ranges.push({ at: text.length, minutes: start.minutes, window: start.window });
    text += start.words;
    done = m.index + m[0].length;
  }
  text += sentence.slice(done);
  // "3 works for me"
  return { text: ranges.length ? text : text.replace(SECOND_CLOCK, "$<first> or at $<next>").replace(BARE_CLOCK, "at $&"), ranges };
}

function rangeStart(m: RegExpExecArray, sentence: string): { words: string; minutes: number; window: boolean } | null {
  const { lead: asked = "", from: a, to: b } = m.groups as { lead?: string; from: string; to: string };
  const lead = asked.trim().toLowerCase();
  const said = halfOf(a) ?? halfOf(b);
  // "2 to 4" with nothing that says it's a clock is a count
  if (!/[:.ap]|h/i.test(a + b) && !lead && !/\b(?:at|a las|las)\s*$/i.test(sentence.slice(0, m.index))) return null;
  // "and" only joins a window ("between 2 and 5"): "at 2 and 4" is two times
  const window = /^(?:between|entre)\b/.test(lead);
  const joined = m[0].slice(asked.length + a.length, m[0].length - b.length).trim();
  if (/^(?:and|y)\b/i.test(joined) && !window) return null;
  const from = minutesOf(a, said);
  const to = minutesOf(b, halfOf(b) ?? said);
  if (from === null || to === null) return null;
  // "11–1 pm" starts in the morning
  const half = !halfOf(a) && said === "pm" && from > to ? "am" : said;
  const minutes = (to - from + 24 * 60) % (12 * 60) || 12 * 60;
  if (minutes > 10 * 60) return null;
  return { words: `at ${clean(a).replace(/(?:am|pm|hr?s?)$/, "")}${half ?? ""}`, minutes, window };
}

interface Span {
  from: number;
  to: number;
  day: boolean;
  clock: boolean;
}

/** short days that are words of their own: "the sun was out", "they sat down" */
const PLAIN_WORD = /^(?:the\s+)?(?:sun|sat|wed)$/;

/** The longest runs of words that read as a day, a clock or both. */
function spansOf(text: string): Span[] {
  const words = [...text.matchAll(/[\p{L}\p{N}][\p{L}\p{N}:./’'-]*/gu)].map((m) => ({ from: m.index, to: m.index + m[0].replace(/[./’':-]+$/u, "").length }));
  // a full stop belongs to "p.m."
  for (const w of words) if (/^[ap]\.?m?$/i.test(text.slice(w.from, w.to)) && text[w.to] === ".") w.to++;
  const out: Span[] = [];
  for (let i = 0; i < words.length; ) {
    let found: Span | null = null;
    let end = i;
    for (let j = Math.min(words.length, i + SPAN_WORDS) - 1; j >= i; j--) {
      // a list's comma splits two times; one inside a date doesn't ("Thursday, October 29")
      const run = text.slice(words[i]!.from, words[j]!.to);
      const says = phraseSays(run);
      if (!says || (!says.day && !says.clock) || PLAIN_WORD.test(run)) continue;
      found = { from: words[i]!.from, to: words[j]!.to, ...says };
      end = j;
      break;
    }
    if (found) out.push(found);
    i = end + 1;
  }
  return out;
}

const OR = /^[\s,;/]*(?:or|and|o|u|y|e)?[\s,;]*(?:on|el|at|a las?|también|also|maybe|quizás)?\s*$/iu;

interface Piece {
  day: string | null;
  clock: string | null;
  quote: string;
  start: number;
  /** where its clock is (its day's words, with none) */
  from: number;
  end: number;
}

/** A sentence's spans as days with their clocks: "Tue or Wed at 10" is two, "Thursday at 3 or 4" too. */
function piecesOf(text: string, carried: string | null): { pieces: Piece[]; day: string | null } {
  const spans = spansOf(text);
  const words = (s: Span) => text.slice(s.from, s.to);
  const pieces: Piece[] = [];
  let waiting: Span[] = [];
  let day: string | null = null;
  let last: Span | null = null;
  const clocksOnly = spans.filter((s) => s.clock && !s.day);
  const daysOnly = spans.filter((s) => s.day && !s.clock);
  // "at 3 to review the designs on Thursday": one of each, in whatever order
  if (spans.length === 2 && clocksOnly.length === 1 && daysOnly.length === 1) {
    const [a, b] = [spans[0]!, spans[1]!];
    return { pieces: [{ day: words(daysOnly[0]!), clock: words(clocksOnly[0]!), quote: text.slice(a.from, b.to), start: a.from, from: clocksOnly[0]!.from, end: clocksOnly[0]!.to }], day: words(daysOnly[0]!) };
  }
  for (const s of spans) {
    const between = last ? text.slice(last.to, s.from) : "";
    if (s.day && s.clock) {
      // days waiting for a clock take this one's when a list joins them
      const clock = waiting.length && OR.test(between) ? clockWords(words(s)) : null;
      for (const w of waiting) pieces.push({ day: words(w), clock, quote: text.slice(w.from, clock ? s.to : w.to), start: w.from, from: clock ? s.from : w.from, end: clock ? s.to : w.to });
      waiting = [];
      pieces.push({ day: words(s), clock: null, quote: words(s), start: s.from, from: s.from, end: s.to });
      day = dayWords(words(s)) ?? words(s);
    } else if (s.day) {
      if (waiting.length && !OR.test(between)) {
        for (const w of waiting) pieces.push({ day: words(w), clock: null, quote: words(w), start: w.from, from: w.from, end: w.to });
        waiting = [];
      }
      waiting.push(s);
      day = words(s);
    } else {
      if (waiting.length) {
        for (const w of waiting) pieces.push({ day: words(w), clock: words(s), quote: text.slice(w.from, s.to), start: w.from, from: s.from, end: s.to });
        waiting = [];
      } else if (day ?? carried) pieces.push({ day: day ?? carried, clock: words(s), quote: words(s), start: s.from, from: s.from, end: s.to });
    }
    last = s;
  }
  for (const w of waiting) pieces.push({ day: words(w), clock: null, quote: words(w), start: w.from, from: w.from, end: w.to });
  return { pieces, day: day ?? carried };
}

const parts = (span: string) => span.split(/\s+/);
/** the day's words of "Thursday at 3", and its clock's */
function dayWords(span: string): string | null {
  const w = parts(span);
  for (let n = w.length - 1; n > 0; n--) for (const s of [w.slice(0, n), w.slice(w.length - n)]) {
    const says = phraseSays(s.join(" "));
    if (says?.day && !says.clock) return s.join(" ");
  }
  return null;
}
function clockWords(span: string): string | null {
  const w = parts(span);
  for (let n = w.length - 1; n > 0; n--) for (const s of [w.slice(w.length - n), w.slice(0, n)]) {
    const says = phraseSays(s.join(" "));
    if (says?.clock && !says.day) return s.join(" ");
  }
  return null;
}

/** "at 3 or 4", "a las 3 o 4:30": the second one is a clock too, when it ends the list */
const SECOND_CLOCK = /(?<first>\b(?:at|a las?)\s+\d{1,2}(?::\d{2})?(?:\s?[ap]\.?m\b\.?)?)(?<join>\s*(?:,|\bor\b|\bo\b)\s*)(?<next>\d{1,2}(?::\d{2})?)(?=\s*(?:[ap]\.?m\b|[?.!,;)]|$|\b(?:works?|would|on|if|el|te|si|your|my|tu|mi|[A-Z]{2,4}\b)))/gu;

const BARE_CLOCK = /(?<![\d/:.-]|\b(?:at|las?)\s)\b\d{1,2}(?::\d{2})?(?=\s+(?:works?|suits|is (?:fine|good|great|perfect|better)|me (?:va|sirve|queda|viene))\b)/giu;

/** How long the mail says it takes, when it says so once; "in 30 minutes" is a moment. */
export function lengthIn(text: string): number | null {
  const said = new Set<number>();
  for (const m of text.slice(0, MAX_TEXT).matchAll(LENGTH)) {
    if (/\b(?:in|within|en|dentro de|every|cada|hace|last|last(?:ed|ing)?)\s+$/i.test(text.slice(0, m.index)) || /^\s*(?:ago|early|late|before|after|antes|después|away|drive|ride|from)\b/iu.test(text.slice(m.index + m[0].length))) continue;
    const g = m.groups!;
    const minutes = g.half ? 30 : g.one ? 60 : Number(g.n) * (/^h/i.test(g.unit!) ? 60 : 1);
    if (minutes >= 5 && minutes <= 8 * 60) said.add(minutes);
  }
  return said.size === 1 ? [...said][0]! * MINUTE_MS : null;
}

export function findTimes(text: string, o: FindTimesOptions): MailTime[] {
  const out: MailTime[] = [];
  const seen = new Set<number>();
  let carried: string | null = null;
  let carriedAt = -2;
  const sentences = sentencesOf(text);
  // said once for the whole mail, above its times or below them
  let all: ZoneSaid | undefined;
  for (const [n, sentence] of sentences.entries()) {
    if (sentence.length > 600) continue;
    // a clock alone belongs to the day the sentence before it named, never to one further up
    const before = (carriedAt === n - 1 ? carried : null) ?? o.day ?? null;
    if (!DAYISH.test(sentence) && !(before && /\d|noon|mediod/i.test(sentence))) continue;
    const { text: spoken, ranges } = oneClockEach(sentence);
    const { pieces, day } = piecesOf(spoken, before);
    carried = pieces.length === 1 || day ? day : null;
    carriedAt = carried ? n : -2;
    // "at 3 PM or 4 PM ET" says it once for both
    let shared: ZoneSaid = null;
    const zones = pieces.map((p) => zoneBeside(spoken.slice(p.end))).reduceRight<ZoneSaid[]>((after, z) => [(shared = z ?? shared), ...after], []);
    for (const [i, p] of pieces.entries()) {
      if (all === undefined) all = sentences.reduce<ZoneSaid>((zone, line) => zone ?? zoneLine(line), null);
      const time = placed(p, spoken, ranges, o, zones[i] ?? all);
      if (!time || seen.has(time.startMs)) continue;
      seen.add(time.startMs);
      out.push({ ...time, sentence: n });
      if (out.length === MAX_TIMES) return out;
    }
  }
  return out;
}

/** "next week, Thursday October 29": the week only leads to the day that follows it */
const WEEK_LEAD = /^(?:(?:the )?(?:next|this|following) week|(?:la )?(?:pr[oó]xima|siguiente) semana|(?:la )?semana que viene|esta semana)[\s,:]+(?:on\s+|el\s+)?(?=\S)/iu;

function placed(p: Piece, text: string, ranges: readonly Range[], o: FindTimesOptions, beside: ZoneSaid): Omit<MailTime, "sentence"> | null {
  const words = [p.day, p.clock].filter(Boolean).join(" ");
  const says = phraseSays(words);
  if (!says) return null;
  const named = says.clock && beside !== "reader" ? beside : null;
  const zone = named === "unknown" || !named ? o.zone : named;
  const read = (w: string) => parseWhen(w, { now: o.sentAt, timeZone: zone, weekStartsOn: o.weekStartsOn });
  let when = read(words);
  if (when?.kind === "ambiguous" && /\d/.test(words.replace(WEEK_LEAD, ""))) when = read(words.replace(WEEK_LEAD, ""));
  const at = when?.at;
  if (!when || at === undefined) return null;
  if (when.kind === "ambiguous" && when.reason !== "day" && when.reason !== "hour") return null;
  const range = says.clock ? ranges.find((r) => r.at >= p.from && r.at < p.end) : undefined;
  return {
    startMs: says.clock ? at : midnight(at, zone),
    endMs: range ? at + range.minutes * MINUTE_MS : null,
    allDay: !says.clock,
    window: range?.window === true,
    sure: when.kind === "instant" && named !== "unknown" && !(says.clock && twice(at, zone)),
    zone: named && named !== "unknown" && named !== o.zone ? named : null,
    limit: says.clock && !range && (LIMIT_BEFORE.test(fold(text.slice(0, p.from))) || LIMIT_BEFORE.test(fold(text.slice(0, p.start))) || LIMIT_WITHIN.test(fold(p.quote)) || LIMIT_AFTER.test(fold(text.slice(p.end)))),
    quote: p.quote,
  };
}

/** in the hour the clocks go back, a time is two */
function twice(at: number, zone: string): boolean {
  const there = regionClock(zone);
  return !!there && instantsAt(there(at), there).length > 1;
}

/** the midnight of an instant's day in a zone (a day alone reads as its 9:00) */
function midnight(at: number, zone: string): number {
  const p = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", hour: "numeric", minute: "numeric" }).formatToParts(at);
  const v = (t: string) => Number(p.find((x) => x.type === t)?.value ?? 0);
  return at - (v("hour") * 60 + v("minute")) * MINUTE_MS;
}
