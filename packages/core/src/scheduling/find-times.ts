import { phraseSays, parseWhen } from "../time-phrase";
import { instantsAt, regionClock } from "../zone-clock";
import { clocksListed } from "./clock-list";
import { fold } from "./fold";
import { MAX_SENTENCE, MAX_TEXT, sentencesOf } from "./sentences";
import { daysMeant, wayTo, weekdayOf } from "./weekday";
import { writerZone, zoneBeside, zoneLine, zonesIn, type ZoneSaid } from "./zone-words";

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
  /** its day isn't said beside it: the one being talked about, or today */
  borrowed: boolean;
  /** its day is a weekday and nothing more: another week's may be meant (plan 522) */
  bare: boolean;
  /** the other day its words may mean, when they're two: "Thursday at 5", on a Thursday morning */
  or: number | null;
  /** which of the text's sentences says it, and where in it: its first word, its clock, its end */
  sentence: number;
  start: number;
  clock: number;
  end: number;
}

export interface FindTimesOptions {
  /** when it was written: what "tomorrow" counts from */
  sentAt: number;
  /** the reader's zone: what a time with no zone beside it is read in */
  zone: string;
  weekStartsOn?: 0 | 1;
  /** the time being talked about: a clock on its own is that day's, and "7" the half of the day nearer to it */
  near?: number;
  /** with nothing being talked about, a clock on its own in a mail that names no day is today's */
  today?: boolean;
  /** plan 523: the day being talked about, as any moment of it: in words that name no day, a clock on its own is that day's */
  day?: number;
  /** plan 522: the words change what's at `near`: the week a weekday alone means is worked out from it, by the way they move it */
  change?: boolean;
  /** the writer's own words are read: "Thursday at 5" on a Thursday is one they know, so neither is claimed */
  own?: boolean;
}

const MAX_TIMES = 8;
const SPAN_WORDS = 9;
const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

const CLOCK = String.raw`\d{1,2}(?::\d{2}|\.\d{2}(?!\d))?(?:\s?[ap]\.?\s?m\b\.?|\s?hr?s?\b)?`;
/** words that name a day: whole words, so "money", "friend", "market" and "maybe" don't (Astra's review); "may" only beside its date */
export const DAYISH = /\b(?:mon(?:day)?s?|tue(?:s|sday)?s?|wed(?:s|nesday)?s?|thu(?:rs?|rsday)?s?|fri(?:day)?s?|sat(?:urday)?s?|sun(?:day)?s?|lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bados?|domingos?|today|tonight|tomorrow|tmrw|hoy|ma[ñn]ana|jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre|ene|abr|ago|dic)\b\.?|\bmay\s+\d|\d(?:st|nd|rd|th)?\s+(?:of\s+)?may\b|\d{1,2}\/\d{1,2}|\d{4}-\d{2}|\b(?:the|el|d[ií]a)\s+\d{1,2}\b|\d(?:st|nd|rd|th)\b/iu;
const RANGE = new RegExp(String.raw`(?<lead>\b(?:from|between|de|desde|entre)\s+(?:las?\s+)?)?(?<![\d/:.-])(?<from>${CLOCK})\s*(?:-|–|—|\bto\b|\buntil\b|\btill?\b|\band\b|\ba\b|\by\b|\bhasta\b)\s*(?:las?\s+)?(?<to>${CLOCK})(?![\d/:-]|\s*(?:days?|weeks?|people|personas|d[ií]as|semanas|min|%))`, "giu");
const COUNTS: Readonly<Record<string, number>> = { two: 2, three: 3, four: 4, five: 5, dos: 2, tres: 3, cuatro: 4, fifteen: 15, twenty: 20, thirty: 30, forty: 40, "forty-five": 45, "forty five": 45, ninety: 90, quince: 15, veinte: 20, treinta: 30, cuarenta: 40, "cuarenta y cinco": 45 };
const LENGTH = new RegExp(String.raw`\b(?:(?<n>\d{1,3}(?:\.5)?|${Object.keys(COUNTS).sort((a, b) => b.length - a.length).join("|")})[\s-]?(?:(?<unit>h(?:ou)?rs?|h|horas?)(?<plus>\s+(?:y\s+media|and\s+a\s+half)(?![\s-]*(?:hours?|hrs?|h\b|horas?)))?|(?<munit>min(?:ute|uto)?s?|m))|(?<more>(?:una\s+)?hora y media|an hour and a half)|(?<quarter>quarter of an hour|cuarto de hora)|(?<half>half[\s-](?:an[\s-])?hour|media hora)|(?<one>an hour|one hour|one-hour|1-hour|una hora))\b`, "giu");

const EDGE = String.raw`\b(?:by|before|until|till|til|since|after|as of|starting|any ?time (?:from|after)|earliest|latest|from|antes (?:de|del)|hasta|para(?= el (?:fin|final))|desde|despues (?:de|del)|a partir (?:de|del)) (?:el |the |las? |a las? |at |noon |\w+day )?`;
const LIMIT_BEFORE = new RegExp(`${EDGE}$`);
const LIMIT_WITHIN = new RegExp(`${EDGE}\\d`);
const LIMIT_AFTER = /^\s*(?:or (?:later|after|earlier|before)|onwards?\b|and (?:later|after)|o (?:mas tarde|despues|antes)|en adelante)/;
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
 * or 4" gets its own "at", so `parseWhen` reads each alone. `back`: where one of its characters is in the sentence.
 */
function oneClockEach(sentence: string): { text: string; ranges: Range[]; back: (at: number) => number } {
  const ranges: Range[] = [];
  const swaps: { at: number; was: number; now: number }[] = [];
  let text = "";
  let done = 0;
  const swap = (at: number, was: string, now: string) => {
    text += sentence.slice(done, at);
    swaps.push({ at: text.length, was: was.length, now: now.length });
    text += now;
    done = at + was.length;
  };
  const found = [...sentence.matchAll(RANGE)].flatMap((m) => {
    const start = rangeStart(m, sentence);
    return start ? [{ at: m.index, was: m[0], start }] : [];
  });
  // "1, 2 or 3pm" is each of them, beside a range too (Astra's review), whose ends are its own
  const listed = clocksListed(sentence).filter((l) => !found.some((r) => l.at < r.at + r.was.length && r.at < l.at + l.was.length));
  // then "at 3 or 4", "3 works for me"
  let alone: typeof listed = [];
  if (!found.length) {
    const missing = [...[...sentence.matchAll(SECOND_CLOCK)].map((m) => m.index + m.groups!.first!.length + m.groups!.join!.length), ...[...sentence.matchAll(BARE_CLOCK)].map((m) => m.index)];
    alone = [...new Set(missing)].filter((at) => !listed.some((l) => at >= l.at && at <= l.at + l.was.length)).map((at) => ({ at, was: "", now: "at " }));
  }
  for (const s of [...found, ...listed, ...alone].sort((a, b) => a.at - b.at)) {
    if ("start" in s) ranges.push({ at: text.length + s.at - done, minutes: s.start.minutes, window: s.start.window });
    swap(s.at, s.was, "start" in s ? s.start.words : s.now);
  }
  text += sentence.slice(done);
  const back = (at: number) => {
    let moved = 0;
    for (const w of swaps) {
      if (at < w.at) break;
      if (at < w.at + w.now) return w.at + moved;
      moved += w.was - w.now;
    }
    return at + moved;
  };
  return { text, ranges, back };
}

const DAY_MINUTES = 24 * 60;
/** a night shift, a long day: past it, "7 am to 11 pm" is opening hours */
const LONGEST = 14 * 60;
function rangeStart(m: RegExpExecArray, sentence: string): { words: string; minutes: number; window: boolean } | null {
  const { lead: asked = "", from: a, to: b } = m.groups as { lead?: string; from: string; to: string };
  const lead = asked.trim().toLowerCase();
  const said = halfOf(a) ?? halfOf(b);
  // "2 to 4" with nothing that says it's a clock is a count
  if (!/[:.ap]|h/i.test(a + b) && !lead && !/\b(?:at|a las|las|now|ahora)\s*$/i.test(sentence.slice(0, m.index))) return null;
  // "and" only joins a window ("between 2 and 5"): "at 2 and 4" is two times
  const window = /^(?:between|entre)\b/.test(lead);
  const joined = m[0].slice(asked.length + a.length, m[0].length - b.length).trim();
  if (/^(?:and|y)\b/i.test(joined) && !window) return null;
  const from = minutesOf(a, said);
  const to = minutesOf(b, halfOf(b) ?? said);
  if (from === null || to === null) return null;
  // "11–1 pm" starts in the morning, and a night that ends at 6 am the evening before
  const half = !halfOf(a) && from > to ? (said === "pm" ? "am" : said === "am" ? "pm" : said) : said;
  // "18:00-08:00", "7am to 7pm": each end says its half, so it's as long as it says
  const plain = (halfOf(a) && halfOf(b)) || (!said && (from >= 13 * 60 || to >= 13 * 60 || /^0\d/.test(clean(a)) || /^0\d/.test(clean(b))));
  const minutes = plain ? (to - from + DAY_MINUTES) % DAY_MINUTES : (to - from + DAY_MINUTES) % (12 * 60) || 12 * 60;
  if (!minutes || minutes > (plain ? LONGEST : 10 * 60)) return null;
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

const WEEKDAY = String.raw`(?:(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?|lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo)`;
/** "Monday 26 at 4 pm, Tuesday 27": a second day after the first one's clock, or a second weekday, is another time */
const NEXT_ONE = new RegExp(String.raw`\d[^\n]*[,;/]\s*(?:${WEEKDAY}|tomorrow|today|hoy|ma[ñn]ana)\b|\b${WEEKDAY}\b.*\b${WEEKDAY}\b`, "iu");

/** "need 3 hrs", "for 2h": how long, no clock (unless preceded by "at"/"a las" or another clock in a list like "10h o 11h") */
const A_LENGTH = /^(?:\d|1[0-2]) ?h(?:rs?)?$/i;
const CLOCK_BEFORE = /(?:\b(?:at|a las?)\s+|\d{1,2}(?::\d{2})?\s?(?:[ap]\.?m\.?|h)\s*(?:,|\bor\b|\bo\b|\band\b|\by\b|\/)\s*)$/i;

/** how many clocks a run holds, by what says each is one: "1pm, 2pm" is two times (plan 523) */
const clocksSaid = (run: string): number => [...run.matchAll(/(?:\b(?:at|las?)\s)?\d{1,2}(?::\d{2})?(?:\s?[ap]\.?\s?m\b)?/giu)].filter(([c]) => /\D/.test(c)).length;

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
      // two clocks are two times, and a time never ends in the next one's "at" (plan 523)
      if (clocksSaid(run) > 1 || /\s(?:at|a|las?)$/i.test(run)) continue;
      const says = phraseSays(run);
      if (!says || (!says.day && !says.clock) || PLAIN_WORD.test(run) || (A_LENGTH.test(run) && !CLOCK_BEFORE.test(text.slice(0, words[i]!.from))) || NEXT_ONE.test(run)) continue;
      found = { from: words[i]!.from, to: words[j]!.to, ...says };
      end = j;
      break;
    }
    if (found) out.push(found);
    i = end + 1;
  }
  return out;
}

const THROUGH = /^\s*(?:to|till?|until|through|thru|-|–|—|a|al|hasta(?: el)?)\s*$/iu;
/** "move it from Thursday at 9 pm to Friday at 9 am" names two */
const CHANGED = /\b(?:mov|push|resched|chang|swap|bump|postpon|shift(?:ed|ing)|shift (?:it|the|our|this)|pas[ae]|cambi|adelant|aplaz)/i;
const OR = /^[\s,;/]*(?:or|and|o|u|y|e)?[\s,;]*(?:on|el|at|a las?|también|also|maybe|quizás)?\s*$/iu;
/** from the last clock of a list to the day that's every one's: "12pm on Friday", "3 PM ET work for you Friday" (Astra's review) */
const ON_IT = /^[\s,(]*(?:[A-Z]{2,4}\b\s*)?(?:(?:works?|suits?|is (?:fine|good|ok)|are (?:fine|good|ok))\b\s*(?:(?:for )?(?:you|me|us|everyone)\b\s*)?)?,?\s*(?:(?:on|for|el|este|esta|del|de)\s+)?(?:the\s+)?$/;
const DEADLINE = /\b(?:before|by|until|till|after|since|antes|hasta|despu[eé]s|desde)\s+(?:de\s+|del\s+|el\s+|the\s+)*$/i;

interface Piece {
  day: string | null;
  clock: string | null;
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
  // "at 3 to review the designs on Thursday": one of each, in whatever order; "4pm, before Friday" isn't one
  if (spans.length === 2 && clocksOnly.length === 1 && daysOnly.length === 1 && !(spans[0]!.clock && DEADLINE.test(text.slice(spans[0]!.to, spans[1]!.from)))) {
    return { pieces: [{ day: words(daysOnly[0]!), clock: words(clocksOnly[0]!), start: spans[0]!.from, from: clocksOnly[0]!.from, end: clocksOnly[0]!.to }], day: words(daysOnly[0]!) };
  }
  // "10am, 11am or 12pm on Friday": the day at the end is every clock's (plan 523); in "3pm or Friday at 2" it's its own
  const end = spans.at(-1);
  if (end?.day && spans.length > 1 && spans.slice(0, -1).every((s, i) => s.clock && !s.day && (i === spans.length - 2 && !end.clock ? ON_IT : OR).test(text.slice(s.to, spans[i + 1]!.from)))) {
    const said = end.clock ? dayWords(words(end)) : words(end);
    if (said && (!end.clock || words(end).endsWith(said))) {
      const clocks = end.clock ? spans : spans.slice(0, -1);
      return { pieces: clocks.map((s) => ({ day: said, clock: s === end ? clockWords(words(s)) : words(s), start: s.from, from: s.from, end: s.to })), day: said };
    }
  }
  for (const s of spans) {
    const between = last ? text.slice(last.to, s.from) : "";
    if (s.day && s.clock) {
      // days waiting for a clock take this one's when a list joins them
      const clock = waiting.length && OR.test(between) ? clockWords(words(s)) : null;
      for (const w of waiting) pieces.push({ day: words(w), clock, start: w.from, from: clock ? s.from : w.from, end: clock ? s.to : w.to });
      waiting = [];
      pieces.push({ day: words(s), clock: null, start: s.from, from: s.from, end: s.to });
      day = dayWords(words(s)) ?? words(s);
    } else if (s.day) {
      if (waiting.length && !OR.test(between)) {
        for (const w of waiting) pieces.push({ day: words(w), clock: null, start: w.from, from: w.from, end: w.to });
        waiting = [];
      }
      waiting.push(s);
      day = words(s);
    } else {
      if (waiting.length) {
        for (const w of waiting) pieces.push({ day: words(w), clock: words(s), start: w.from, from: s.from, end: s.to });
        waiting = [];
      } else if (day ?? carried) pieces.push({ day: day ?? carried, clock: words(s), start: s.from, from: s.from, end: s.to });
    }
    last = s;
  }
  for (const w of waiting) pieces.push({ day: words(w), clock: null, start: w.from, from: w.from, end: w.to });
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
    if (says?.clock && !says.day) return s.join(" ").replace(/(?:\s+(?:on|the|for|is|el|del|de))+$|^(?:(?!at\b|a\s+las?\b|las?\b|\d|noon|midday|mediod)\S+\s+)+/giu, "");
  }
  return null;
}

/** "at 3 or 4", "a las 3 o 4:30": the second one is a clock too, when it ends the list */
const SECOND_CLOCK = /(?<first>\b(?:at|a las?)\s+\d{1,2}(?::\d{2})?(?:\s?[ap]\.?m\b\.?)?)(?<join>\s*(?:,|\bor\b|\bo\b)\s*)(?<next>\d{1,2}(?::\d{2})?)(?=\s*(?:[ap]\.?m\b|[?.!,;)]|$|\b(?:works?|would|on|if|el|te|si|your|my|tu|mi|[A-Z]{2,4}\b)))/gu;

const BARE_CLOCK = /(?<![\d/:.-]|\b(?:at|las?|jan\w*|feb\w*|mar\w*|apr\w*|may|june?|july?|aug\w*|sep\w*|oct\w*|nov\w*|dec\w*)\s)\b\d{1,2}(?:[:.]\d{2})?(?=\s+(?:works?|suits|better|is (?:fine|good|great|perfect|better)|me (?:va|sirve|queda|viene))\b)/giu;

/** "push it back by 15 minutes", "lo atrasamos media hora": how far it moves, not how long it takes */
const MOVED_BY = /\bby\s+$|\b(?:push|mov|shift|bump|delay|bring|put|start|pull|retras|atras|aplaz|adelant|recorr|corr|pas)\p{L}*(?:\s+(?!(?:to|for|a|an|para|at|de|of)\b)[\p{L}']+){0,5}\s+$/iu;

/** How long the mail says it takes, when it says so once; "in 30 minutes" is a moment. */
export function lengthIn(text: string): number | null {
  const said = new Set<number>();
  for (const m of text.slice(0, MAX_TEXT).matchAll(LENGTH)) {
    if (/\b(?:in|within|en|dentro de|every|cada|hace|last|last(?:ed|ing)?)\s+$/i.test(text.slice(0, m.index)) || MOVED_BY.test(text.slice(Math.max(0, m.index - 80), m.index)) || /^\s*(?:ago|early|earlier|late|later|before|after|antes|después|más tarde|away|drive|ride|from)\b/iu.test(text.slice(m.index + m[0].length))) continue;
    const g = m.groups!;
    const n = COUNTS[g.n?.toLowerCase() ?? ""] ?? Number(g.n);
    const hours = !!g.unit;
    const unit = g.unit ?? g.munit ?? "";
    const extra = g.plus && hours && !g.n?.includes(".") ? 30 : 0;
    const minutes = g.half ? 30 : g.quarter ? 15 : g.one ? 60 : g.more ? 90 : n * (hours ? 60 : 1) + extra;
    // "100m" is a distance, and "17h" a clock
    if (minutes >= 5 && minutes <= 8 * 60 && !(/^m$/i.test(unit) && n > 90)) said.add(minutes);
  }
  return said.size === 1 ? [...said][0]! * MINUTE_MS : null;
}

/** What one mail's words mean, each worked out once: a table of times says the same ones over and over. */
function readerOf(o: FindTimesOptions) {
  const once = <K extends string | number, V>(work: (key: K, zone: string) => V) => {
    const known = new Map<string, V>();
    return (key: K, zone: string): V => {
      const at = `${zone}\n${key}`;
      if (!known.has(at)) known.set(at, work(key, zone));
      return known.get(at)!;
    };
  };
  return { when: once((words: string, zone) => parseWhen(words, { now: o.sentAt, timeZone: zone, weekStartsOn: o.weekStartsOn })), twice: once(twice) };
}
type Reader = ReturnType<typeof readerOf>;

export function findTimes(text: string, o: FindTimesOptions, sentences: readonly string[] = sentencesOf(text, sameTimeAs(text, o))): MailTime[] {
  const out: MailTime[] = [];
  const seen = new Set<number>();
  const reader = readerOf(o);
  let carried: string | null = null;
  let carriedAt = -2;
  // a mail that names any day means that one by its clocks, or none
  const borrowed = o.near !== undefined ? isoDay(o.near, o.zone) : (o.day === undefined && !o.today) || sentences.some((s) => DAYISH.test(s)) ? null : o.day === undefined ? "today" : isoDay(o.day, o.zone);
  // said once for the whole mail, above its times or below them
  let all: ZoneSaid | undefined;
  for (const [n, sentence] of sentences.entries()) {
    if (sentence.length > MAX_SENTENCE) continue;
    // a clock alone belongs to the day the sentence before it named, never to one further up
    const before = (carriedAt === n - 1 ? carried : null) ?? borrowed;
    if (!DAYISH.test(sentence) && !(before && /\d|noon|mediod/i.test(sentence))) continue;
    const { text: spoken, ranges, back } = oneClockEach(sentence);
    const { pieces, day } = piecesOf(spoken, before);
    carried = day === borrowed ? null : pieces.length === 1 || day ? day : null;
    carriedAt = carried ? n : -2;
    // "at 3 PM or 4 PM ET" says it once for both
    let shared: ZoneSaid = null;
    const beside = pieces.map((p) => zoneBeside(spoken.slice(p.end), o.own));
    const zones = beside.reduceRight<ZoneSaid[]>((after, z) => [(shared = z ?? shared), ...after], []);
    // "at 3 PM ET or Friday at 2": the rest of a list keeps it
    for (let i = 1; i < pieces.length; i++) if (!zones[i] && zones[i - 1] && /^[^.;:]{0,30}[\s,](?:or|and|o|y)\b/.test(spoken.slice(pieces[i - 1]!.end, pieces[i]!.start + 1))) zones[i] = zones[i - 1]!;
    let previous: { end: number; time: MailTime } | null = null;
    for (const [i, p] of pieces.entries()) {
      if (all === undefined) all = zoneOfAll(sentences, o);
      const time = placed(p, spoken, ranges, o, zones[i] ?? all, reader, sentences[n - 1]);
      if (!time || seen.has(time.startMs)) continue;
      seen.add(time.startMs);
      // "Friday 11 pm to Saturday 7 am": one night, not two times
      const runs = previous && !CHANGED.test(sentence) && time.sure && !time.allDay && previous.time.endMs === null && THROUGH.test(spoken.slice(previous.end, p.start)) ? time.startMs - previous.time.startMs : 0;
      if (runs > 0 && runs <= 14 * 60 * MINUTE_MS) {
        Object.assign(previous!.time, { endMs: time.startMs, limit: false, end: back(p.end) });
        continue;
      }
      const found: MailTime = { ...time, borrowed: p.day !== null && p.day === borrowed, sentence: n, start: back(p.start), clock: back(p.from), end: back(p.end) };
      out.push(found);
      previous = { end: p.end, time: found };
      if (out.length === MAX_TIMES) return out;
    }
  }
  return out;
}

function zoneOfAll(sentences: readonly string[], o: FindTimesOptions): ZoneSaid {
  const said = sentences.reduce<ZoneSaid>((zone, line) => zone ?? zoneLine(line), null);
  if (said) return said;
  // "I'm in New York this week": theirs or the reader's, it doesn't say
  const there = sentences.reduce<string | null>((zone, line) => zone ?? writerZone(line), null);
  const here = regionClock(o.zone)?.(o.sentAt);
  if (there && regionClock(there)?.(o.sentAt) !== here) return "unknown";
  // another clock is named somewhere: a time with none beside it may be that one's, and is never shown as the reader's
  return zonesIn(sentences.join("\n")).some((z) => z === "unknown" || regionClock(z!)?.(o.sentAt) !== here) ? "unknown" : null;
}

const formats = new Map<string, Intl.DateTimeFormat>();
/** a moment's day and clock in a zone: "2026-10-29", 15:00 in minutes */
export function wallOf(ms: number, zone: string): { day: string; minutes: number } {
  let f = formats.get(zone);
  if (!f) {
    if (formats.size >= 16) formats.clear();
    formats.set(zone, (f = new Intl.DateTimeFormat("en-CA", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })));
  }
  const p = Object.fromEntries(f.formatToParts(ms).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, minutes: Number(p.hour) * 60 + Number(p.minute) };
}
const isoDay = (ms: number, zone: string) => wallOf(ms, zone).day;
/** the clock "same time" means, when a time is being talked about: the one it shows in the zone the mail names for it */
export function sameTimeAs(text: string, o: FindTimesOptions): ((after: string) => string) | undefined {
  const { near } = o;
  if (near === undefined) return undefined;
  let all: ZoneSaid | undefined;
  return (after) => {
    const said = zoneBeside(after, o.own) ?? (all === undefined ? (all = zoneOfAll(text.slice(0, MAX_TEXT).split("\n"), o)) : all);
    const { minutes } = wallOf(near, said === null || said === "unknown" || said === "reader" ? o.zone : said);
    return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
  };
}

/** "next week, Thursday October 29": the week only leads to the day that follows it */
const WEEK_LEAD = /^(?:(?:the )?(?:next|this|following) week|(?:la )?(?:pr[oó]xima|siguiente) semana|(?:la )?semana que viene|esta semana)[\s,:]+(?:on\s+|el\s+)?(?=\S)/iu;
/** a weekday and nothing more that places it: not "next Friday", not "Friday 30" */
const bareWeekday = (day: string): boolean => WEEKDAY_IN.test(day) && !PLACED_BY.test(day);
const WEEKDAY_IN = new RegExp(String.raw`(?<!\p{L})${WEEKDAY}(?!\p{L})`, "iu");
const PLACED_BY = /\d|(?<!\p{L})(?:next|this|last|week|today|tomorrow|tonight|of|pr[oó]xim[oa]|este|esta|viene|semana|hoy|ma[ñn]ana)(?!\p{L})/iu;
/** That weekday in the week of the day being talked about, as a date; `same`: it's that very day. */
function weekOf(at: number, near: number, zone: string): { day: string; same: boolean } {
  const noon = Date.parse(`${isoDay(near, zone)}T12:00:00Z`);
  const off = ((new Date(`${isoDay(at, zone)}T12:00:00Z`).getUTCDay() - new Date(noon).getUTCDay() + 10) % 7) - 3;
  return { day: new Date(noon + off * DAY_MS).toISOString().slice(0, 10), same: off === 0 };
}
/** "fri 10": the 10th, or ten o'clock when the 10th is no Friday */
const NEXT = /\bnext (?:mon|tue|wed|thu|fri|sat|sun)|pr[oó]ximo|que viene/iu;
const DAY_NUMBER = /^(\p{L}+) (\d{1,2})$/u;
/** a meal's half of the day: dinner at 8 is no morning */
const EVENING = /\b(?:dinner|supper|drinks|evening|tonight|cena|cenar|cenamos)\b/i;
const MORNING = /\b(?:breakfast|desayuno|desayunar|desayunamos)\b/i;
const WORK = { from: 8 * 60, until: 18 * 60 };

/** The half of the day an hour with none means here: by the meal it's for, else by the time being talked about. */
function halfMeant(hour: number, text: string, o: FindTimesOptions, unsure: boolean): "am" | "pm" | null {
  const meal = EVENING.test(text) ? 20 * 60 : MORNING.test(text) ? 8 * 60 : null;
  const near = o.near === undefined ? null : wallOf(o.near, o.zone).minutes;
  // around a meeting in working hours, an hour that has one reading in them keeps it
  const toward = meal ?? (near !== null && (unsure || near < WORK.from || near >= WORK.until) ? near : null);
  if (toward === null) return null;
  const am = (hour % 12) * 60;
  const half = Math.abs(am - toward) < Math.abs(am + 12 * 60 - toward) ? "am" : "pm";
  // no one means three in the morning
  return half === "am" && am < 6 * 60 ? null : half;
}

function placed(p: Piece, text: string, ranges: readonly Range[], o: FindTimesOptions, beside: ZoneSaid, reader: Reader, previous?: string): Pick<MailTime, "startMs" | "endMs" | "allDay" | "window" | "sure" | "zone" | "limit" | "bare" | "or"> | null {
  let words = [p.day, p.clock].filter(Boolean).join(" ");
  let says = phraseSays(words);
  if (!says) return null;
  const named = beside !== "reader" ? beside : null;
  let zone = !says.clock || named === "unknown" || !named ? o.zone : named;
  const read = (w: string) => reader.when(w, zone);
  let when = read(words);
  const number = when?.kind === "ambiguous" && when.reason === "conflict" ? DAY_NUMBER.exec(words.trim()) : null;
  if (number && Number(number[2]) >= 1 && Number(number[2]) <= 12) {
    words = `${number[1]} at ${number[2]}`;
    says = phraseSays(words) ?? says;
    if (says.clock && named && named !== "unknown") zone = named;
    when = read(words);
  }
  if (when?.kind === "ambiguous" && /\d/.test(words.replace(WEEK_LEAD, ""))) when = read((words = words.replace(WEEK_LEAD, "")));
  const half = says.hour === null ? null : halfMeant(says.hour, text, o, when?.kind === "ambiguous" && when.reason === "hour");
  if (half) when = read(`${words} ${half}`);
  const at = when?.at;
  if (!when || at === undefined) return null;
  if (when.kind === "ambiguous" && when.reason !== "day" && when.reason !== "hour") return null;
  const range = says.clock ? ranges.find((r) => r.at >= p.from && r.at < p.end) : undefined;
  // and the one they're talking about is neither
  const said = o.near !== undefined && when.kind === "ambiguous" && when.reason === "day" ? [0, 7].map((n) => at - n * DAY_MS).find((ms) => isoDay(ms, o.zone) === isoDay(o.near!, o.zone)) : undefined;
  if (said !== undefined) when = { kind: "instant", at: said, allDay: !says.clock };
  const limit = says.clock && !range && (LIMIT_BEFORE.test(fold(text.slice(0, p.from))) || LIMIT_BEFORE.test(fold(text.slice(0, p.start))) || LIMIT_WITHIN.test(fold(text.slice(p.start, p.end))) || LIMIT_AFTER.test(fold(text.slice(p.end))));
  const bare = bareWeekday(dayWords(words) ?? words);
  const timed = (ms: number) => ({
    startMs: says!.clock ? ms : midnight(ms, zone),
    endMs: range ? ms + range.minutes * MINUTE_MS : null,
    allDay: !says!.clock,
    window: range?.window === true,
    zone: says!.clock && named && named !== "unknown" && named !== o.zone ? named : null,
    limit,
    bare,
  });
  // "Friday's walk", of one on a Friday two weeks ahead, is that Friday; another weekday may be that week's or this one's
  const week = o.near !== undefined && bare ? weekOf(at, o.near, zone) : null;
  const meant = week && o.change && says.clock && named !== "unknown" && o.near! > o.sentAt ? daysMeant(weekdayOf(isoDay(at, zone)), isoDay(o.near!, zone), isoDay(o.sentAt, zone), wayTo(text.slice(0, p.start), previous, DAYISH)) : null;
  if (meant) {
    const days = meant.map((day) => read([day, p.clock ?? clockWords(words), half].filter(Boolean).join(" "))).filter((d) => d?.kind === "instant" && !reader.twice(d.at, zone)) as { at: number }[];
    if (days.length === meant.length) return { ...timed(days.at(-1)!.at), sure: days.length === 1, or: days.length === 1 || o.own ? null : days[0]!.at };
  }
  // and within a week of the mail, a weekday is the next one
  const far = o.near !== undefined && isoDay(o.near, zone) > isoDay(o.sentAt + 7 * DAY_MS, zone);
  const theirs = week && far && week.day > isoDay(at, zone) ? (read([week.day, says.clock ? (p.clock ?? clockWords(words)) : null, half].filter(Boolean).join(" ")) ?? null) : null;
  if (theirs?.kind === "instant" && week!.same) return { ...timed(theirs.at), sure: !(says.clock && named === "unknown"), or: null };
  // "Thursday at 5", on a Thursday: today's when it's still ahead or next week's, and only that one when it's gone
  const weekday = when.kind === "ambiguous" && when.reason === "day" && isoDay(at - 7 * DAY_MS, zone) === isoDay(o.sentAt, zone);
  // "next Friday", with this one ahead: either one, the same way
  const nearer = when.kind === "ambiguous" && when.reason === "day" && at - 7 * DAY_MS > o.sentAt && NEXT.test(words);
  const today = (weekday || nearer) && says.clock ? (read(`${isoDay(weekday ? o.sentAt : at - 7 * DAY_MS, zone)} ${[p.clock ?? clockWords(words), half].filter(Boolean).join(" ")}`) ?? null) : null;
  const known = !(says.clock && named === "unknown") && !(says.clock && reader.twice(at, zone));
  if (theirs?.kind === "instant" && says.clock && known) return { ...timed(theirs.at), sure: false, or: o.own ? null : at };
  return {
    ...timed(said ?? at),
    sure: known && (when.kind === "instant" || (today?.kind === "ambiguous" && today.reason === "past")),
    or: known && !o.own && today?.kind === "instant" ? today.at : null,
  };
}
/** in the hour the clocks go back, a time is two */
function twice(at: number, zone: string): boolean {
  const there = regionClock(zone);
  return !!there && instantsAt(there(at), there).length > 1;
}

/** the midnight of an instant's day in a zone (a day alone reads as its 9:00) */
function midnight(at: number, zone: string): number {
  const there = regionClock(zone);
  if (there) {
    const wall = there(at);
    const dayStart = wall - (((wall % DAY_MS) + DAY_MS) % DAY_MS);
    const hit = instantsAt(dayStart, there)[0] ?? instantsAt(dayStart + 3_600_000, there)[0];
    if (hit !== undefined) return hit;
  }
  const p = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", hour: "numeric", minute: "numeric" }).formatToParts(at);
  const v = (t: string) => Number(p.find((x) => x.type === t)?.value ?? 0);
  return at - (v("hour") * 60 + v("minute")) * MINUTE_MS;
}

/** the end (next local midnight) of an all-day start in a zone (23 h on spring-forward, 25 h on fall-back) */
export function dayEndMs(startMs: number, zone: string): number {
  return midnight(startMs + 36 * 3_600_000, zone);
}
