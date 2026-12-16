import type { AiSummaryItem } from "@terno/core";
import { getLocale } from "@terno/i18n";
import { contentWords, fold, sharedMeaning, type SaidLine } from "~/lib/reader-items";

/**
 * Plan 476: what the Summary card's rows need to say each thing once. A row's words may already name its day; a date row
 * may repeat a line above the card or the card's own text. Read in the summary's languages: the UI's, English and Spanish
 * (a summary is written in its mail's language, which needn't be the UI's).
 */

const cache = new Map<string, { months: string[][]; weekdays: string[][]; all: Set<string> }>();

/** Month and weekday names, long and short, folded: per month (0–11) and weekday (0 = Sunday), and all of them. */
function calendarNames(): { months: string[][]; weekdays: string[][]; all: Set<string> } {
  const locales = [...new Set([getLocale(), "en", "es"])];
  const key = locales.join(",");
  const hit = cache.get(key);
  if (hit) return hit;
  const months: string[][] = Array.from({ length: 12 }, () => []);
  const weekdays: string[][] = Array.from({ length: 7 }, () => []);
  for (const locale of locales) {
    for (const style of ["long", "short"] as const) {
      const m = new Intl.DateTimeFormat(locale, { month: style, timeZone: "UTC" });
      const w = new Intl.DateTimeFormat(locale, { weekday: style, timeZone: "UTC" });
      for (let i = 0; i < 12; i++) months[i]!.push(fold(m.format(Date.UTC(2026, i, 15))).replace(/\.$/, ""));
      // 2026-03-01 was a Sunday
      for (let i = 0; i < 7; i++) weekdays[i]!.push(fold(w.format(Date.UTC(2026, 2, 1 + i))).replace(/\.$/, ""));
    }
  }
  const names = { months, weekdays, all: new Set([...months.flat(), ...weekdays.flat()]) };
  cache.set(key, names);
  return names;
}

/** The words a day is said with: a month's or a weekday's name, which never makes two things the same thing. */
export const calendarWords = (): ReadonlySet<string> => calendarNames().all;

/** A text's words in order, folded; a currency stays on its amount ("$17" isn't the 17th), an ordinal loses its "th". */
const wordsOf = (text: string): string[] =>
  text
    .split(/[^\p{L}\p{N}$€£]+/u)
    .filter(Boolean)
    .map((w) => fold(w).replace(/^(\d{1,2})(?:st|nd|rd|th)$/, "$1"));

/** Calendar days from today to `day` (both the reader's), negative when past. */
function daysFrom(day: Date, now: number): number {
  const today = new Date(now);
  return Math.round((Date.UTC(day.getFullYear(), day.getMonth(), day.getDate()) - Date.UTC(today.getFullYear(), today.getMonth(), today.getDate())) / 86_400_000);
}

/** "Mañana" is tomorrow, except as the morning ("esta mañana", "por la mañana": Codex's code review 6). */
const MORNING = new Set(["la", "esta", "por", "de", "en"]);

/**
 * Where a text gives a day as a date: each month's name takes one number, the one before it first ("17 December", "17 de
 * diciembre"), else the one after it ("Dec 17"): "17 December, 3" is the 17th (at 3), never the 3rd too.
 */
function datePairs(tokens: readonly string[]): { at: number; day: number; month: number }[] {
  const { months } = calendarNames();
  const monthOf = (w: string | undefined) => (w === undefined ? -1 : months.findIndex((names) => names.includes(w)));
  const isDay = (w: string | undefined) => w !== undefined && /^\d{1,2}$/.test(w);
  const pairs: { at: number; day: number; month: number }[] = [];
  const used = new Set<number>();
  tokens.forEach((w, i) => {
    const after = tokens[i + 1] === "de" ? i + 2 : i + 1;
    if (isDay(w) && monthOf(tokens[after]) >= 0) {
      pairs.push({ at: i, day: Number(w), month: monthOf(tokens[after]) });
      used.add(after);
    }
  });
  tokens.forEach((w, i) => {
    if (monthOf(w) >= 0 && !used.has(i) && isDay(tokens[i + 1]) && !pairs.some((p) => p.at === i + 1)) pairs.push({ at: i + 1, day: Number(tokens[i + 1]), month: monthOf(w) });
  });
  return pairs;
}

/**
 * Plan 476: the text names this day (`YYYY-MM-DD`). As a date: its number beside its month's name ("17 December", "17
 * de diciembre", "Dec 17", "December 17th"); a text that gives another date instead doesn't name it ("Board meeting on
 * Thursday 24 December" isn't the 17th, code review 1). A number elsewhere isn't a day: "Pay the $17 December invoice",
 * "December 3 and January 17". Near, by its own word ("today", "tomorrow"); ahead within six days, by its weekday's name
 * ("by Friday"); never a past day by its weekday, which reads as the next one (code review 1).
 */
export function namesDay(text: string, due: string, now = Date.now()): boolean {
  const at = new Date(`${due}T12:00:00`);
  if (Number.isNaN(at.getTime())) return false;
  const words = wordsOf(text);
  const dates = datePairs(words);
  if (dates.length) return dates.some((d) => d.day === at.getDate() && d.month === at.getMonth());
  const away = daysFrom(at, now);
  if (away === 0) return words.some((w) => w === "today" || w === "hoy");
  if (away === -1) return words.some((w) => w === "yesterday" || w === "ayer");
  if (away === 1 && words.some((w, i) => w === "tomorrow" || (w === "manana" && !MORNING.has(words[i - 1] ?? "")))) return true;
  return away >= 1 && away < 7 && words.some((w) => calendarNames().weekdays[at.getDay()]!.includes(w));
}

/**
 * Plan 476: a date row a line above the card already shows, hidden in this view (it stays in the summary and in Copy).
 * All of: the line is that day's (its own day, and its words say so, as the reader sees it); the two tasks share two
 * meaning words, or every one the shorter has when it has only one (Codex's critique 1: "Board meeting" and "Dentist
 * meeting" share one; code review 7: the tasks' words, never the line's "Due"); and the row gives no time, amount or
 * figure the line doesn't (code review 2, re-check 1–4: "Board meeting at 2 PM" beside "9:00 AM · Board meeting" stays). When unsure,
 * it shows: the card's own text never hides a row (code review 3–5: a date and an event from two sentences, a duration's
 * digits read as a time, a place read as a name).
 */
export function shownElsewhere(item: Pick<AiSummaryItem, "kind" | "due" | "text">, said: readonly SaidLine[], now = Date.now()): boolean {
  if (item.kind !== "date" || !item.due) return false;
  const due = item.due;
  const calendar = calendarWords();
  const rowWords = contentWords(item.text, calendar).length;
  const figures = figuresOf(item.text, due);
  return said.some((s) => {
    if (s.day !== due || !namesDay(s.shown, due, now)) return false;
    const need = Math.min(2, rowWords, contentWords(s.text, calendar).length);
    if (need === 0 || sharedMeaning(s.text, item.text, calendar) < need) return false;
    const theirs = figuresOf(s.shown, due);
    return figures.every((f) => hasFigure(theirs, f));
  });
}

/**
 * What a text says in figures, beside its date (re-check 1–4, 6–7): times ("t:3pm", "t:9:30am", and "t:9" for "at 9"
 * with no half of the day; a range by its start, "3–3:30pm" is 3 pm), amounts whole with their currency ("$100.50"),
 * other dates ("d:12-18": "Dec 17–18" says the 18th too), other numbers as written ("n:2", a room). The day's own number
 * beside its month is the date, left out.
 */
export function figuresOf(text: string, due: string): string[] {
  const at = new Date(`${due}T12:00:00`);
  const out: string[] = [];
  let rest = fold(text);
  // amounts first, whole: "$100.50" isn't "$100" and "50"
  rest = rest.replace(/[$€£]\s?\d+(?:[.,]\d+)?/gu, (m) => { out.push(`a:${m.replace(/\s/g, "")}`); return " "; });
  // times: with a half of the day or minutes, or after "at" / "a las"; a range keeps its start, its end's half of the day
  const time = /(?:\b(at|a las|a la)\s+)?(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)?(?:\s*[–-]\s*\d{1,2}(?::\d{2})?\s*(a\.?m\.?|p\.?m\.?)?)?(?![\d:])/gu;
  rest = rest.replace(time, (m, lead: string | undefined, h: string, min: string | undefined, half: string | undefined, endHalf: string | undefined) => {
    const ampm = (half ?? endHalf)?.replace(/\./g, "");
    if (!lead && !min && !ampm) return m;
    out.push(`t:${Number(h)}${min && min !== "00" ? `:${min}` : ""}${ampm ?? ""}`);
    return " ";
  });
  const tokens = rest.split(/[^\p{L}\p{N}]+/u).filter(Boolean).map((w) => w.replace(/^(\d{1,2})(?:st|nd|rd|th)$/, "$1"));
  const pairs = datePairs(tokens);
  const dates = new Set(pairs.map((p) => p.at));
  for (const p of pairs) if (p.day !== at.getDate() || p.month !== at.getMonth()) out.push(`d:${p.month + 1}-${p.day}`);
  tokens.forEach((w, i) => {
    if (!/^\d+$/.test(w) || dates.has(i)) return;
    // "Dec 17–18": a number right after a date's day is another day of that month
    const prev = pairs.find((p) => p.at === i - 1);
    out.push(prev ? `d:${prev.month + 1}-${Number(w)}` : `n:${w}`);
  });
  return out;
}

/** A row's figure is in the line's: the same, or a time with no half of the day matching that hour on either half. */
const hasFigure = (theirs: readonly string[], f: string): boolean =>
  theirs.includes(f) || (/^t:[\d:]+$/.test(f) && theirs.some((x) => x === `${f}am` || x === `${f}pm`));

/**
 * Plan 476: where the card's one Reply goes. One answerable row: on that row. Two or more: once, after the list (each
 * opened the same reply). None: nowhere.
 */
export function replyPlace(answerable: number): "row" | "list" | null {
  return answerable === 0 ? null : answerable === 1 ? "row" : "list";
}
