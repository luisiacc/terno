/**
 * The More sheet's drag, as plain numbers (plan 400, Astra's UI review 11): the gesture's worklets ask these, and the
 * tests do. Down it follows the finger 1:1; up past its rest it gives less and less, as iOS's sheets do. Held from its
 * list, it never rises: the list scrolls instead.
 */

/** how far a pull up past the rest can ever take it */
const STRETCH = 60;
/** letting go past this much of the panel closes it, however slowly */
const SHARE = 0.25;
/** and never needs more than this */
const MOST = 140;
/** a release this fast downward (pt/s) closes it from anywhere below its rest */
const FLICK = 700;
/** below this it's a tap's wobble, never a close */
const MOVED = 6;

/** a pull `over` points up past the rest, as the panel shows it */
export function rubber(over: number): number {
  "worklet";
  return (1 - 1 / ((over * 0.55) / STRETCH + 1)) * STRETCH;
}

/** where the panel sits for a finger `dy` below where it took hold */
export function dragged(dy: number, fromList: boolean): number {
  "worklet";
  if (dy >= 0) return dy;
  return fromList ? 0 : -rubber(-dy);
}

/** whether letting go at `y` (down from its rest), going at `vy`, closes a panel `height` tall */
export function closes(y: number, vy: number, height: number): boolean {
  "worklet";
  if (y < MOVED) return false;
  if (vy >= FLICK) return true;
  // flung back up: it stays, wherever it was
  if (vy <= -FLICK) return false;
  return y >= Math.min(MOST, height * SHARE);
}
