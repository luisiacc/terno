import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { Easing, FadeIn, FadeOut, LinearTransition } from "react-native-reanimated";

/**
 * Rows that leave at once (plan 399 §3). What matters' acts (Done, Later, Remove) go to the backend and the list comes
 * back with the next `todayChanged`: waiting for that, a swiped row sprang back and then vanished, and the rows below
 * jumped. A screen that lists such rows keeps the keys of the ones acted on and leaves them out while the act runs; a
 * failed act brings its row back. A done one stays out until the list's first answer after it was done (it isn't in it
 * then, or it is somewhere else: Later's Coming up; an Undo brings it back). An answer that came while the act ran may
 * predate it (another row's refresh), so it never lets the row back (Astra's code review of plan 399, 3). The rows that stay glide into the gap (`ROW_MOVE`) and one
 * leaving without a swipe (from its menu) fades (`ROW_OUT`).
 */
export type Leave = (key: string, work: Promise<boolean>) => void;

/** rows moving into a gap, or making room: on-screen movement, eased in and out */
export const ROW_MOVE = LinearTransition.duration(220).easing(Easing.bezier(0.77, 0, 0.175, 1));
/** a row leaving without a swipe (its menu's Done) */
export const ROW_OUT = FadeOut.duration(140);
/**
 * a row a pill opened (Earlier, Coming up): it fades in once the rows above have nearly made room (`ROW_MOVE`), so the
 * rows gliding into place never pass over it. Eased gently: a strong ease-out put most of the fade in its first frame,
 * and it read as a pop
 */
export const ROW_IN = FadeIn.duration(180).delay(120).easing(Easing.bezier(0.25, 0.1, 0.25, 1));

const LeaveContext = createContext<Leave | null>(null);
export const LeaveProvider = LeaveContext.Provider;
/** how a row in a leaving list leaves it (null outside one: the act alone) */
export const useLeave = (): Leave | null => useContext(LeaveContext);

type State = "running" | "done";
export type Acted = ReadonlyMap<string, State>;

/** the act on `key` began: its row is out */
export const began = (was: Acted, key: string): Acted => new Map(was).set(key, "running");

/** the act ended: done, out until the list's next answer; failed, back at once */
export function ended(was: Acted, key: string, done: boolean): Acted {
  if (!was.has(key)) return was;
  const next = new Map(was);
  if (done) next.set(key, "done");
  else next.delete(key);
  return next;
}

/** a new answer has what was done in it (or not): only what's still running stays out */
export function answered(was: Acted): Acted {
  const next = new Map([...was].filter(([, s]) => s === "running"));
  return next.size === was.size ? was : next;
}

/**
 * `data` is the list as last answered (a new object each answer). The keys to leave out now, `leave`, which takes a
 * row's key and its act's outcome (true when done), and `release`, which lets a row back at once (its act's Undo: the
 * list's answer after it may be the same as the last, and none comes: plan 466, Codex's code review 1).
 */
export function useLeaving(data: unknown): { gone: ReadonlySet<string>; leave: Leave; release: (key: string) => void } {
  const [acted, setActed] = useState<Acted>(() => new Map());
  useEffect(() => setActed(answered), [data]);
  const leave = useCallback<Leave>((key, work) => {
    setActed((was) => began(was, key));
    void work.then(
      (ok) => setActed((was) => ended(was, key, ok)),
      () => setActed((was) => ended(was, key, false)),
    );
  }, []);
  const release = useCallback((key: string) => setActed((was) => ended(was, key, false)), []);
  const gone = useMemo(() => new Set(acted.keys()), [acted]);
  return { gone, leave, release };
}
