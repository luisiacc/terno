import { useState } from "react";

/**
 * Plan 477 §2: whether What matters' sky comes up, rising. Only when an answer that came while the list was in sight says
 * it's clear, after the one drawn before it said it wasn't: never on its first answer, in another space, or when it was
 * clear already. An answer that came out of sight only sets where it stands (nobody saw it change). Coming back, the
 * answer drawn as it returns is where it stands, so whatever changes it next in sight rises: the person's own Done, or
 * the catch-up a return asks when something happened meanwhile, which empties the rows you see (Codex's code review,
 * 4: forgetting it on return lost the sunrise of the first Done after a quiet return, which asks nothing). Once rising,
 * it stays so while it stays clear (the sky reads it once, as it mounts).
 */
export interface Clearing {
  space: string;
  /** the answer last seen (by identity): a new one is what can change things */
  answer: unknown;
  /** what the last answer said; null when there's none to go by yet */
  clear: boolean | null;
  rising: boolean;
}

export interface ClearingNow {
  space: string;
  /** the screen's answer as it is (null: none yet), and whether it says clear */
  answer: unknown;
  clear: boolean;
  shown: boolean;
}

export function clearing(was: Clearing | null, now: ClearingNow): Clearing {
  const here = { space: now.space, answer: now.answer };
  // the first answer sets where it stands
  if (!was || was.space !== now.space) return { ...here, clear: now.answer !== null ? now.clear : null, rising: false };
  if (now.answer === was.answer || now.answer === null) return was;
  // a new answer out of sight, or the first: where it stands, unseen
  if (!now.shown || was.clear === null) return { ...here, clear: now.clear, rising: false };
  return { ...here, clear: now.clear, rising: now.clear && (was.rising || was.clear === false) };
}

const same = (a: Clearing | null, b: Clearing) => !!a && a.space === b.space && a.answer === b.answer && a.clear === b.clear && a.rising === b.rising;
export function useClearing(now: ClearingNow): boolean {
  const [held, setHeld] = useState<Clearing | null>(null);
  const next = clearing(held, now);
  // derived from what it was, and kept for the next render (React draws again at once, from the same answer)
  if (!same(held, next)) setHeld(next);
  return next.rising;
}
