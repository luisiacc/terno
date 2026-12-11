import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Easing, FadeOut, LinearTransition } from "react-native-reanimated";

/**
 * Rows that leave at once (plan 399 §3). What matters' acts (Done, Later, Remove) go to the backend and the list comes
 * back with the next `todayChanged`: waiting for that, a swiped row sprang back and then vanished, and the rows below
 * jumped. A screen that lists such rows keeps the keys of the ones acted on and leaves them out while the act runs; a
 * failed act brings its row back. A done one stays out until the list next comes back (it isn't in it then, or it is
 * somewhere else: Later's Coming up; an Undo brings it back). The rows that stay glide into the gap (`ROW_MOVE`) and one
 * leaving without a swipe (from its menu) fades (`ROW_OUT`).
 */
export type Leave = (key: string, work: Promise<boolean>) => void;

/** rows moving into a gap, or making room: on-screen movement, eased in and out */
export const ROW_MOVE = LinearTransition.duration(220).easing(Easing.bezier(0.77, 0, 0.175, 1));
/** a row leaving without a swipe (its menu's Done) */
export const ROW_OUT = FadeOut.duration(140);

const LeaveContext = createContext<Leave | null>(null);
export const LeaveProvider = LeaveContext.Provider;
/** how a row in a leaving list leaves it (null outside one: the act alone) */
export const useLeave = (): Leave | null => useContext(LeaveContext);

type State = "running" | "done";
export type Acted = ReadonlyMap<string, State>;

/** the act on `key` began: its row is out */
export const began = (was: Acted, key: string): Acted => new Map(was).set(key, "running");

/** the act ended: done with no answer since, out until the next one; failed, or answered meanwhile (the answer has it), back */
export function ended(was: Acted, key: string, holdOut: boolean): Acted {
  if (!was.has(key)) return was;
  const next = new Map(was);
  if (holdOut) next.set(key, "done");
  else next.delete(key);
  return next;
}

/** a new answer has what was done in it (or not): only what's still running stays out */
export function answered(was: Acted): Acted {
  const next = new Map([...was].filter(([, s]) => s === "running"));
  return next.size === was.size ? was : next;
}

/**
 * `data` is the list as last answered (a new object each answer). The keys to leave out now, and `leave`, which takes a
 * row's key and its act's outcome (true when done).
 */
export function useLeaving(data: unknown): { gone: ReadonlySet<string>; leave: Leave } {
  const [acted, setActed] = useState<Acted>(() => new Map());
  const answer = useRef(data);
  useEffect(() => {
    answer.current = data;
    setActed(answered);
  }, [data]);
  const leave = useCallback<Leave>((key, work) => {
    const asked = answer.current;
    setActed((was) => began(was, key));
    void work.then(
      (ok) => setActed((was) => ended(was, key, ok && answer.current === asked)),
      () => setActed((was) => ended(was, key, false)),
    );
  }, []);
  const gone = useMemo(() => new Set(acted.keys()), [acted]);
  return { gone, leave };
}
