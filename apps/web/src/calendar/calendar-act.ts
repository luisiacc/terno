// Plan 535. A change to the calendar the pointer asked for here: what it does to the events drawn is shown moving when it
// comes (event-motion.ts). What a key did is there at once (plan 460), and so is what came from anywhere else.
import { openedByKey } from "~/lib/input-way";

/** a change not drawn by then has lost its act */
const WAIT_MS = 3000;
let until = Number.NEGATIVE_INFINITY;

export function actBegan(): void {
  until = openedByKey() ? Number.NEGATIVE_INFINITY : performance.now() + WAIT_MS;
}

export const acting = (): boolean => performance.now() < until;

/** its change was drawn, or read and nothing had to move, or the dates it was on have gone */
export function actOver(): void {
  until = Number.NEGATIVE_INFINITY;
}
