import type { AiSummaryItem } from "@terno/core";
import { getLocale, t } from "@terno/i18n";
import { calendarDay, dayDate } from "./format";
import { datedDay } from "./when";

/**
 * Plan 476, moved here by plan 478 (the phone draws the rows too): how a Summary row says its day, in both clients. A
 * row's words may already name its day; the app prints it from `due` otherwise. Read in the summary's languages: the
 * UI's, English and Spanish (a summary is written in its mail's language, which needn't be the UI's).
 */

/** A word without its accents or case: "Mañana" is "manana". */
export const fold = (w: string): string => w.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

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
export function datePairs(tokens: readonly string[]): { at: number; day: number; month: number }[] {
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

/** The text gives this day as a date ("Dec 17", "17 de diciembre"), which stays true on any day it's read. */
function namesDate(text: string, due: string): boolean {
  const at = new Date(`${due}T12:00:00`);
  return !Number.isNaN(at.getTime()) && datePairs(wordsOf(text)).some((d) => d.day === at.getDate() && d.month === at.getMonth());
}

/** Plan 279's panel: a day (YYYY-MM-DD) before today's, in the reader's own calendar. */
export function overdue(due: string | undefined, now = Date.now()): boolean {
  if (!due) return false;
  const d = new Date(now);
  const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  return due < today;
}

/**
 * Plan 279's panel, round 2; plan 476: a row's day in the reader's line's words (`datedDay`): "by today", "by tomorrow",
 * "by Friday" within six days, further "by Dec 17"; a date's day alone ("Thursday"); a to-do past its day "overdue,
 * Tuesday". Nothing when the row's own words already name the day as a date ("Thursday 17 December"), except that an
 * overdue to-do still says it is ("overdue"): the only word that does (Codex's critique 5).
 */
export function dueWords(item: Pick<AiSummaryItem, "kind" | "due" | "text">, now = Date.now()): string | null {
  if (!item.due) return null;
  const at = new Date(`${item.due}T12:00:00`);
  if (Number.isNaN(at.getTime())) return null;
  const late = item.kind === "action" && overdue(item.due, now);
  if (namesDay(item.text, item.due, now)) return late ? t("summary.row.overdueBare") : null;
  const day = datedDay(at.getTime(), now);
  // a past day beyond yesterday by its date: its weekday reads as the next one ("by Friday" for last Friday: code review 8)
  const past = calendarDay(at.getTime(), now);
  const words = day.near ? t(`summary.row.${day.near}`) : overdue(item.due, now) && "date" in past ? past.date : day.text;
  if (late) return t("summary.row.overdue", { date: words });
  if (item.kind !== "action" && item.kind !== "question") return words;
  // Spanish: "para hoy", "para mañana", but "para el jueves", "para el 17 dic" (critique 6)
  return t(day.near ? "summary.row.byNear" : "summary.row.by", { date: words });
}

/**
 * Plan 279 (the owner: "list first only"): with a since, the rows citing a message from where it starts come first, each
 * group in its own order; no word or mark says so. The rows are the whole conversation's in both views, and don't move.
 * Both clients (Codex's critique of plan 478, 10).
 */
export function newFirst<I extends Pick<AiSummaryItem, "messageId">>(items: readonly I[], messages: readonly { id: number }[], from: number | null): I[] {
  const start = from === null ? -1 : messages.findIndex((m) => m.id === from);
  if (start < 0) return [...items];
  const isNew = (i: I) => messages.findIndex((m) => m.id === i.messageId) >= start;
  return [...items.filter(isNew), ...items.filter((i) => !isNew(i))];
}

/**
 * Plan 478 (Codex's critique 3): a row's day for text that leaves the card, as a date that stays true ("Dec 17"), never
 * "by Friday"; none when the row's words already give it as a date ("by Thursday" doesn't: pasted next week it means
 * another day, Codex's code review 9). The day lives in `due` alone once prompt 12 leaves it out of the words.
 */
export function dueDate(item: Pick<AiSummaryItem, "due" | "text">, now = Date.now()): string | null {
  if (!item.due) return null;
  const at = new Date(`${item.due}T12:00:00`);
  if (Number.isNaN(at.getTime()) || namesDate(item.text, item.due)) return null;
  return dayDate(at.getTime(), now);
}

/** Plan 476: the reader's asks are the card's second read, in medium; a day to keep, what's owed and what's settled aren't. */
export const asksOfReader = (kind: AiSummaryItem["kind"]): boolean => kind === "action" || kind === "question";

/**
 * Plan 478: a digest's lines (the prompt's two or three, one per line), or the one paragraph a summary is otherwise. A
 * card made before version 12 is one paragraph, and so is one whose breaks aren't lines of their own.
 */
export function summaryLines(text: string): string[] {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  return lines.length >= 2 ? lines : [text.trim()];
}
