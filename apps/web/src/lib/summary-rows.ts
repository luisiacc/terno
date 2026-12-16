import type { AiSummaryItem } from "@terno/core";
import { calendarWords, datePairs, fold, namesDay } from "@terno/client/summary-rows";
import { contentWords, sharedMeaning, type SaidLine } from "~/lib/reader-items";

/**
 * Plan 476: what the desktop's Summary card needs to say each thing once beside the reader's lines above it. How a row
 * says its own day is both clients' (`@terno/client/summary-rows`, plan 478).
 */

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
 * Plan 478: a reader's line that may stand in for a to-do row (plan 210's word match decides the rest): a dated to-do's
 * line shows its day (Codex's code review 2; re-check 3: an undated line keeps its day inside), and the line gives every
 * time and date the row's words do ("after Dec 17", "by 10 AM": re-check 4). Without it the row's day or time is nowhere.
 */
export function mayStandFor(item: Pick<AiSummaryItem, "due" | "text">, line: SaidLine, now = Date.now()): boolean {
  if (item.due && (line.day !== item.due || !namesDay(line.shown, item.due, now))) return false;
  const due = item.due ?? "";
  const theirs = figuresOf(line.shown, due);
  return figuresOf(item.text, due).every((f) => hasFigure(theirs, f));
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
