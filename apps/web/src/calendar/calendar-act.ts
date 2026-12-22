// Plan 535. A change to the calendar the pointer asked for here: what it does to the events drawn is shown moving when it
// comes (event-motion.ts). What a key did is there at once (plan 460), and so is what came from anywhere else.
import { openedByKey } from "~/lib/input-way";

/** a change not drawn by then has lost its act */
const WAIT_MS = 3000;
let until = Number.NEGATIVE_INFINITY;
let act = 0;

export function actBegan(): void {
  act++;
  until = openedByKey() ? Number.NEGATIVE_INFINITY : performance.now() + WAIT_MS;
}

/** An act that takes as long as it takes (a file read in, an address fetched): its change comes as it answers, if it made one. */
export function actWhile<T>(work: Promise<T>, changed: (answer: T) => boolean = () => true): Promise<T> {
  actBegan();
  const [mine, seen] = [act, acting()];
  const answered = (more: boolean) => {
    // another act began since, or its change was drawn already
    if (act !== mine) return;
    until = seen && more ? performance.now() + WAIT_MS : Number.NEGATIVE_INFINITY;
  };
  void work.then((answer) => answered(changed(answer)), () => answered(false));
  return work;
}

export const acting = (): boolean => performance.now() < until;

/** its change was drawn, or read and nothing had to move, or the dates it was on have gone */
export function actOver(): void {
  act++;
  until = Number.NEGATIVE_INFINITY;
}

let drop = false;
/** Plan 536: a drop draws its change before it returns, and only that one is its own. */
export function dropping<T>(run: () => T): T {
  drop = true;
  try {
    return run();
  } finally {
    drop = false;
  }
}
export const dropped = (): boolean => drop;
