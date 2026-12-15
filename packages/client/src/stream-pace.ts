/**
 * Plan 462 §4: a model's words shown at a reading pace rather than as they arrive. A stream comes in bursts (a dozen
 * words, then nothing), so painting what came jumps and stalls; this lets the text out steadily, a word at a time, as
 * fast as the backlog needs to stay under `LAG_S` behind, and runs out the rest quickly once the stream has ended.
 *
 * Pure: a host calls `paceStep` once a frame with the time since the last and draws `shownOf`.
 */

/** characters a second at rest: unhurried reading */
export const BASE_CPS = 45;
/** never more than this far behind what has arrived, in seconds of the current rate */
export const LAG_S = 0.4;
/** once the stream has ended, what's left runs out in about this long */
export const DRAIN_S = 0.12;
/** ...and never slower than this, so a long tail finishes within ~300 ms */
const DRAIN_MIN_CPS = 900;

export interface Pace {
  /** how many characters may be shown, fractional (a frame's allowance is often under one) */
  budget: number;
}

export const PACE_START: Pace = { budget: 0 };

/** One frame: `target` is everything arrived so far, `ended` once the stream is done (`target` is then the final text). */
export function paceStep(pace: Pace, target: string, dtMs: number, ended: boolean): Pace {
  const dt = Math.max(0, Math.min(dtMs, 100)) / 1000;
  const backlog = Math.max(0, target.length - pace.budget);
  if (backlog === 0) return pace.budget > target.length ? { budget: target.length } : pace;
  let rate = Math.max(BASE_CPS, backlog / LAG_S);
  if (ended) rate = Math.max(rate, DRAIN_MIN_CPS, backlog / DRAIN_S);
  return { budget: Math.min(target.length, pace.budget + rate * dt) };
}

/**
 * What to draw: up to the last word end the budget has reached, so a word never shows half-made. A word still arriving
 * (no space after it yet) waits for its end, unless the stream has ended. Leading spaces and line breaks go with the word
 * after them, so a new paragraph doesn't open before its first word.
 */
export function shownOf(pace: Pace, target: string, ended: boolean): string {
  const at = Math.floor(pace.budget);
  if (at >= target.length) return ended ? target : target.slice(0, lastBoundary(target, target.length));
  return target.slice(0, lastBoundary(target, at + 1));
}

/** the end of the last whole word at or before `limit` (a word ends where whitespace follows it) */
function lastBoundary(text: string, limit: number): number {
  for (let i = Math.min(limit, text.length - 1); i > 0; i--) if (isSpace(text.charCodeAt(i)) && !isSpace(text.charCodeAt(i - 1))) return i;
  return 0;
}

const isSpace = (c: number): boolean => c === 32 || c === 10 || c === 13 || c === 9 || c === 0xa0;

/** done: everything in the final text is shown */
export const paceDone = (pace: Pace, target: string, ended: boolean): boolean => ended && pace.budget >= target.length;
