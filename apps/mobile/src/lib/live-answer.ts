import { answerBlocks } from "@terno/client/ask-citations";
import { cleanAnswer } from "@terno/core";

/**
 * Plan 438 (streaming, Astra's and Neon's council): an answer as it streams, drawn as it will stand when done. The model's
 * words come in bursts (a line at once, then a pause), so they're let out at an even pace, a step each `LIVE_TICK_MS`:
 * half of what waits, and at least all that was already there at the step before, so no word waits past the next step
 * (`LIVE_CATCH_MS`), each step ending after a word. Each step's words come in faint and reach the ink in three steps
 * (55, 75, 90 %, then the ink: under the 100 ms motion cap). Words shown never fade again.
 */

/** a step: about two frames */
export const LIVE_TICK_MS = 32;
/** the longest words wait to be shown once they've come: until the step after the next (Astra's code review, 3) */
export const LIVE_CATCH_MS = 2 * LIVE_TICK_MS;
/** the ink's stages for a step's words, by how many steps ago they came; then the ink */
export const LIVE_INKS = ["8c", "bf", "e6"] as const;

/** words let out in one step, `age` steps ago (`from`/`to`: offsets in the text) */
export interface Reveal {
  from: number;
  to: number;
  age: number;
}

/** `seen`: how much of the text had come at the last step, all of it shown by this one */
export interface Live {
  shown: number;
  seen: number;
  reveals: readonly Reveal[];
}

/** all of a text shown, nothing fading: where a stream already under way starts, and what Reduce Motion shows */
export const liveDone = (text: string): Live => ({ shown: text.length, seen: text.length, reveals: [] });

/**
 * The streamed text as it's drawn: the finished answer's cleaning, less what can't be drawn yet: a lone "*" that may be
 * half of bold's "**", and a list's mark on a line of its own before the item's words (or it shows as a paragraph a moment).
 */
export function liveText(raw: string): string {
  let text = cleanAnswer(raw);
  if (/(^|[^*])\*$/.test(text)) text = text.slice(0, -1);
  return text.replace(/(^|\n)[^\S\n]*(?:[-*•]|\d{1,3}[.)])[^\S\n]*$/, "$1");
}

/** how far the next step shows: half of what waits, and at least what had come by the last step, ending after a word and its space */
export function nextShown(text: string, shown: number, seen: number): number {
  if (shown >= text.length) return text.length;
  const want = Math.max(shown + Math.ceil((text.length - shown) / 2), Math.min(seen, text.length));
  if (want >= text.length) return text.length;
  const gap = /\s+/.exec(text.slice(want));
  return gap ? want + gap.index + gap[0].length : text.length;
}

/**
 * A step: what was let out ages a stage, and more is let out. A text that's no longer what was shown (rare: a working note
 * taken back) keeps what it can, never fading again what stays.
 */
export function liveStep(was: Live, text: string): Live {
  let shown = Math.min(was.shown, text.length);
  const reveals = was.reveals.map((r) => ({ ...r, age: r.age + 1 })).filter((r) => r.age < LIVE_INKS.length && r.from < shown);
  const next = nextShown(text, shown, was.seen);
  if (next > shown) reveals.push({ from: shown, to: next, age: 0 });
  shown = next;
  return { shown, seen: text.length, reveals: reveals.map((r) => (r.to > shown ? { ...r, to: shown } : r)) };
}

/** still moving: words wait, or some are still fading */
export const liveMoving = (live: Live, text: string): boolean => live.shown < text.length || live.reveals.length > 0;

/** a paragraph, or a list's items, each with where its words start in the text (to find their steps' ink) */
export type LiveBlock = { kind: "p"; text: string; at: number } | { kind: "ul" | "ol"; items: { text: string; at: number }[] };

/** the answer's blocks (`answerBlocks`, as the finished answer draws them), each line's words found in the text */
export function liveBlocks(text: string): LiveBlock[] {
  let cursor = 0;
  const find = (words: string) => {
    const at = text.indexOf(words, cursor);
    if (at < 0) return -1;
    cursor = at + words.length;
    return at;
  };
  return answerBlocks(text).map((b) => (b.kind === "p" ? { kind: "p", text: b.text, at: find(b.text) } : { kind: b.kind, items: b.items.map((item) => ({ text: item, at: find(item) })) }));
}

/** the steps still fading over a line at `at` of `length` (none, the same array each time, for a line done fading) */
export const NO_REVEALS: readonly Reveal[] = [];
export function revealsIn(reveals: readonly Reveal[], at: number, length: number): readonly Reveal[] {
  if (at < 0) return NO_REVEALS;
  const over = reveals.filter((r) => r.to > at && r.from < at + length);
  return over.length ? over : NO_REVEALS;
}

/** a piece of a line being written: words (bold or not, faint or in the ink) or its citation marks */
export type LivePiece = { text: string; bold: boolean; ink?: string } | { cites: number[] };

/**
 * A line (a paragraph or a list item) of the answer being written, `start` its offset in the text, as the finished answer
 * draws it: bold while it's open, each citation group held to the word before by a narrow no-break space, and each
 * step's words at their stage of the ink.
 */
export function livePieces(line: string, start: number, reveals: readonly Reveal[]): LivePiece[] {
  const pieces: LivePiece[] = [];
  let bold = false;
  const words = (from: number, to: number) => {
    // split where a step's words start and end
    const cuts = new Set([from, to]);
    for (const r of reveals) for (const at of [r.from - start, r.to - start]) if (at > from && at < to) cuts.add(at);
    const marks = [...cuts].sort((a, b) => a - b);
    for (let i = 0; i < marks.length - 1; i++) {
      const [a, b] = [marks[i]!, marks[i + 1]!];
      const reveal = reveals.find((r) => r.from - start <= a && r.to - start >= b);
      pieces.push({ text: line.slice(a, b), bold, ...(reveal ? { ink: LIVE_INKS[reveal.age] } : {}) });
    }
  };
  let at = 0;
  for (const m of line.matchAll(/\*\*|[^\S\n]*((?:\[\d+\])+)/g)) {
    words(at, m.index);
    if (m[0] === "**") bold = !bold;
    else {
      pieces.push({ text: " ", bold: false });
      pieces.push({ cites: [...m[1]!.matchAll(/\d+/g)].map((n) => Number(n[0])) });
    }
    at = m.index + m[0].length;
  }
  words(at, line.length);
  return pieces.filter((p) => !("text" in p) || p.text);
}

/**
 * A finished answer's line, drawn by the same reading as while it streamed (Astra's code review, 4: bold before a mark
 * kept its weight only while streaming): a lone "**" left by the model goes, and a mark with no source (a model's slip)
 * goes with the space that held it to its word.
 */
export function answerPieces(line: string, count: number): LivePiece[] {
  const last = line.lastIndexOf("**");
  const even = (line.split("**").length - 1) % 2 ? line.slice(0, last) + line.slice(last + 2) : line;
  const pieces: LivePiece[] = [];
  for (const piece of livePieces(even, 0, NO_REVEALS)) {
    if (!("cites" in piece)) {
      pieces.push(piece);
      continue;
    }
    const cites = piece.cites.filter((n) => n >= 1 && n <= count);
    if (cites.length) pieces.push({ cites });
    else if (pieces.at(-1) && "text" in pieces.at(-1)! && (pieces.at(-1) as { text: string }).text === "\u202f") pieces.pop();
  }
  return pieces;
}
