import type { AiSummaryItem } from "@terno/core";
import { getLocale } from "@terno/i18n";
import { contentWords, fold, saysNothingMore, sharedMeaning, type SaidLine } from "~/lib/reader-items";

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

/** The near days' words, in the summary's languages ("mañana" is also "morning": a day named twice is still that day). */
const NEAR: Record<number, readonly string[]> = { 0: ["today", "hoy"], 1: ["tomorrow", "manana"], [-1]: ["yesterday", "ayer"] };

/**
 * Plan 476 (Codex's critique 4): the text names this day (`YYYY-MM-DD`) as a date: its number beside its month's name
 * ("17 December", "17 de diciembre", "Dec 17", "December 17th"), or near, its own word ("today", "tomorrow"), or within
 * six days either way, its weekday's name ("by Friday"). A number elsewhere isn't the day: "Pay the $17 December invoice",
 * "December 3 and January 17".
 */
export function namesDay(text: string, due: string, now = Date.now()): boolean {
  const at = new Date(`${due}T12:00:00`);
  if (Number.isNaN(at.getTime())) return false;
  const { months, weekdays } = calendarNames();
  const month = months[at.getMonth()]!;
  const day = String(at.getDate());
  const words = wordsOf(text);
  const dated = words.some((w, i) => (w === day && (month.includes(words[i + 1] ?? "") || (words[i + 1] === "de" && month.includes(words[i + 2] ?? "")))) || (month.includes(w) && words[i + 1] === day));
  if (dated) return true;
  const away = daysFrom(at, now);
  if (NEAR[away]?.some((w) => words.includes(w))) return true;
  return Math.abs(away) < 7 && words.some((w) => weekdays[at.getDay()]!.includes(w));
}

/**
 * Plan 476: a date row the screen already shows, hidden in this view (it stays in the summary and in Copy).
 * - A line above the card shows its day and the two share two meaning words (Codex's critique 1: "Board meeting" and
 *   "Dentist meeting" share one), or every one the shorter has when it has only one ("Dentist", "Dentist appointment").
 * - Or every text the card can show (the summary, and a since's) names its day, and the row says nothing more than it
 *   does but names and numbers (critique 3: "Lease signing at the notary at 10" stays beside "The signing moved to 19
 *   March"; critique 10: the rows are the same in both views).
 * Two things on one day both stay unless their words meet; a line that doesn't show the day never hides one.
 */
export function shownElsewhere(item: Pick<AiSummaryItem, "kind" | "due" | "text">, said: readonly SaidLine[], texts: readonly string[], now = Date.now()): boolean {
  if (item.kind !== "date" || !item.due) return false;
  const due = item.due;
  const calendar = calendarWords();
  const rowWords = contentWords(item.text, calendar).length;
  const byLine = said.some((s) => {
    if (!namesDay(s.shown, due, now)) return false;
    const need = Math.min(2, rowWords, contentWords(s.shown, calendar).length);
    return need > 0 && sharedMeaning(s.shown, item.text, calendar) >= need;
  });
  if (byLine) return true;
  return texts.length > 0 && texts.every((text) => namesDay(text, due, now) && saysNothingMore(item.text, text, calendar) && numbersIn(item.text, due).every((n) => digitsOf(text).includes(n)));
}

const digitsOf = (text: string): string[] => text.match(/\d+/g) ?? [];

/** The row's numbers but its day's: a time, an amount, a room ("at 10", "3–3:30") that the text must also give. */
function numbersIn(text: string, due: string): string[] {
  const day = String(Number(due.slice(8, 10)));
  return digitsOf(text).filter((n) => n !== day);
}

/**
 * Plan 476: where the card's one Reply goes. One answerable row: on that row. Two or more: once, after the list (each
 * opened the same reply). None: nowhere.
 */
export function replyPlace(answerable: number): "row" | "list" | null {
  return answerable === 0 ? null : answerable === 1 ? "row" : "list";
}
