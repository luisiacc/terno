/**
 * Where a swiped row goes, as plain numbers (plan 399 §2): the gesture's worklets ask these, and the tests do. The line
 * that does an act is the row's own displacement, never a guess from the release's speed: a short flick opens the
 * buttons, never deletes (Astra's UI review, 4), and each side's line clears its own buttons.
 */

/** a swipe's sides: each one's buttons' width (0 when it has none), and the row's width */
export interface SwipeSides {
  left: number;
  right: number;
  width: number;
}

/** the screen's leading edge belongs to Back: a swipe that starts this close to it is the stack's */
export const EDGE = 24;

/**
 * The row's gesture's left exclusion: Back's edge measured from the screen's, so a row `inset` from it (a card's margin,
 * plan 454) gives up only what's left of the edge, never its own first 24 pt as well (Codex's critique, 1)
 */
export const backEdge = (inset: number): number => -Math.max(0, EDGE - inset);

/** the pan's start: 14 pt across either way it can go; a way with no buttons never starts it, and fails it so the list keeps the
 * finger (plan 455: Swipe left or right set to None, Codex's code review, 1) */
export const START = 14;
const NEVER = 1e5;
export function panOffsets(s: Pick<SwipeSides, "left" | "right">): { activeOffsetX: [number, number]; failOffsetX?: [number, number] } {
  const activeOffsetX: [number, number] = [s.right ? -START : -NEVER, s.left ? START : NEVER];
  if (s.left && s.right) return { activeOffsetX };
  return { activeOffsetX, failOffsetX: [s.right ? -NEVER : -START, s.left ? NEVER : START] };
}

/** past this share of the row, letting go does the act */
export const FULL = 0.5;
/** the act's line clears that side's buttons by at least this much */
const CLEAR = 40;
/** once past the line, coming back this far undoes it: a finger's tremble at the line never flickers it */
export const HYSTERESIS = 14;
/** a release this fast (pt/s) carries a half-open row the way it was going */
const FLING = 400;

/** where letting go on `side` (1 leading, -1 trailing) does its act */
export function actLine(side: 1 | -1, s: SwipeSides): number {
  "worklet";
  return Math.max(s.width * FULL, (side === 1 ? s.left : s.right) + CLEAR);
}

/** which side's act a row at `x` does if let go: 1, -1 or 0; `was` is what it was a frame ago */
export function armedAt(x: number, s: SwipeSides, was: 1 | -1 | 0): 1 | -1 | 0 {
  "worklet";
  if (s.left && x > 0 && x >= actLine(1, s) - (was === 1 ? HYSTERESIS : 0)) return 1;
  if (s.right && x < 0 && -x >= actLine(-1, s) - (was === -1 ? HYSTERESIS : 0)) return -1;
  return 0;
}

/**
 * Letting go: the act it does (only when armed: the person saw the act take the side) and where the row rests. A
 * cancelled gesture (the system took it: a scroll, a call) puts the row back where it began and does nothing.
 */
export function released(x: number, velocity: number, s: SwipeSides, armed: 1 | -1 | 0, canceled: boolean, from: number): { act: 1 | -1 | 0; to: number } {
  "worklet";
  if (canceled) return { act: 0, to: from };
  if (armed) return { act: armed, to: 0 };
  // short of the line: open when past half its buttons, or flung open; shut when flung back
  if (s.left && x > 0) return { act: 0, to: velocity < -FLING ? 0 : x > s.left / 2 || velocity > FLING ? s.left : 0 };
  if (s.right && x < 0) return { act: 0, to: velocity > FLING ? 0 : -x > s.right / 2 || velocity < -FLING ? -s.right : 0 };
  return { act: 0, to: 0 };
}
