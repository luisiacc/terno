import { useEffect, useRef, useState } from "react";
import { cancelAnimation, Easing, ReduceMotion, useAnimatedReaction, useSharedValue, withTiming, type SharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { reelCues } from "../host/reel-cues";
import { LATE_CUE, reelRunner, type ReelCue } from "../lib/reel";

/**
 * An onboarding picture's clock (plan 398; plan 497: What matters' and Ask's alike): milliseconds on the UI thread, from
 * 0 to `end`, run from the start each time `active` becomes true, stopped and silenced when it isn't; `still` (Reduce
 * Motion, a screen reader) is the end at once. `layout` names the places it lands on: a change mid-run starts it again.
 * `ended` once the run is over (at once, still); `onStart` as each run begins; `times`, how many have, keys what holds
 * state by the clock (`useSteps`), so a new run never shows a frame of the last one.
 */
export function useReel({ cues, end, active, still, layout, onStart }: { cues: readonly ReelCue[]; end: number; active: boolean; still: boolean; layout: string; onStart?: () => void }): { clock: SharedValue<number>; ended: boolean; times: number } {
  const [ended, setEnded] = useState(still);
  const [times, setTimes] = useState(0);
  const clock = useSharedValue<number>(still ? end : 0);
  const run = useSharedValue(0);
  const now = useRef({ cues, end, onStart });
  useEffect(() => {
    now.current = { cues, end, onStart };
  });
  const [runner] = useState(() =>
    reelRunner(
      reelCues(),
      {
        start(r) {
          setEnded(false);
          setTimes((n) => n + 1);
          now.current.onStart?.();
          run.value = r;
          clock.value = 0;
          const to = now.current.end;
          // the reel decides for itself (still under Reduce Motion), so the clock never jumps to the end on its own
          clock.value = withTiming(to, { duration: to, easing: Easing.linear, reduceMotion: ReduceMotion.Never });
        },
        finish() {
          cancelAnimation(clock);
          clock.value = now.current.end;
        },
        cancel: () => cancelAnimation(clock),
      },
      () => now.current.cues,
      () => setEnded(true),
    ),
  );
  useEffect(() => () => runner.release(), [runner]);
  // a screen reader found off (it's assumed on until asked): the scene goes back to its start, so the page never slides
  // in on the end and snaps back (Codex's review of plan 463, 2). Before the runner hears of it, which starts a run.
  useEffect(() => {
    if (still) return;
    cancelAnimation(clock);
    clock.value = 0;
    setEnded(false);
  }, [still, clock]);
  useEffect(() => runner.set({ active: active && !still, still, layout }), [runner, active, still, layout]);
  // how late a cue arrives on this thread is measured here, after the hop, not on the UI thread before it
  const fire = (r: number, i: number, sent: number) => runner.cue(r, i, Date.now() - sent);

  // the cues on the picture's own clock: each fires as the clock crosses its mark, never late, never twice
  const marks = cues.map((c) => c.at);
  useAnimatedReaction(
    () => clock.value,
    (at, before) => {
      if (before === null || at <= before) return;
      for (let i = 0; i < marks.length; i++) {
        const mark = marks[i]!;
        if (before < mark && at >= mark && at - mark <= LATE_CUE) scheduleOnRN(fire, run.value, i, Date.now());
      }
    },
  );
  return { clock, ended, times };
}

/**
 * How many of `steps` the clock has taken from `from` to `to` (0 before, all of them after): letters typed, words
 * written. State, for text (which can't be drawn in part on the UI thread): set only when the number changes, so it
 * belongs in a leaf. `still`: all of them, from the first draw.
 */
export function useSteps(clock: SharedValue<number>, [from, to]: readonly [number, number], steps: number, still = false): number {
  const [n, setN] = useState(still ? steps : 0);
  useAnimatedReaction(
    () => Math.floor(clamp01((clock.value - from) / Math.max(1, to - from)) * steps),
    (at, before) => {
      if (at !== before) scheduleOnRN(setN, at);
    },
    [from, to, steps],
  );
  return still ? steps : Math.min(n, steps);
}

/** whether the clock has reached `at` */
export const useReached = (clock: SharedValue<number>, at: number, still = false): boolean => useSteps(clock, [at - 1, at], 1, still) > 0;

// ── curves, on the UI thread ────────────────────────────────────────────────────────────────────────────────────────

export function clamp01(u: number): number {
  "worklet";
  return u < 0 ? 0 : u > 1 ? 1 : u;
}
/** the rush's brake: fast, then a long settle */
export function outQuint(u: number): number {
  "worklet";
  return 1 - (1 - u) ** 5;
}
export function outQuart(u: number): number {
  "worklet";
  return 1 - (1 - u) ** 4;
}
export function outCubic(u: number): number {
  "worklet";
  return 1 - (1 - u) ** 3;
}
export function inQuad(u: number): number {
  "worklet";
  return u * u;
}
/** how far the clock is from `a` to `b`, 0 to 1 */
export function through(clock: number, a: number, b: number): number {
  "worklet";
  return clamp01((clock - a) / (b - a));
}
/**
 * The same, eased. Below the curves it calls: a worklet takes what it calls when it's defined, and in a release bundle a
 * curve defined later is still undefined then (plan 463).
 */
export function span(clock: number, a: number, b: number): number {
  "worklet";
  return outCubic(through(clock, a, b));
}
