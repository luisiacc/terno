import type { AskSession, AskState } from "@terno/client/ask-session";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { askSession } from "./ask";
import { useClient } from "../client-context";

/**
 * Plan 380 §6: the phone's Ask conversation for a screen, its state read once a frame however fast the answer streams
 * (the perf rule: streams paint by words, batched to the frame).
 */
export function useAsk(): { session: AskSession; state: AskState } {
  const session = askSession(useClient());
  const state = useSyncExternalStore(
    (changed) => {
      let frame: number | null = null;
      const off = session.subscribe(() => {
        frame ??= requestAnimationFrame(() => {
          frame = null;
          changed();
        });
      });
      return () => {
        off();
        if (frame !== null) cancelAnimationFrame(frame);
      };
    },
    session.state,
  );
  return { session, state };
}

/** how long new words take to come in: within the motion cap (AGENTS.md: ≤ 100 ms) */
export const FADE_MS = 100;
const STEPS = [0.35, 0.7, 1] as const;

/**
 * Plan 162's word fade-in on the phone: the text that's settled, and the words that came in the last 100 ms with how far in
 * they are (0…1), stepped three times rather than every frame. With Reduce Motion, everything is settled at once.
 */
export function useFadeTail(text: string, reduced: boolean): { settled: string; fresh: string; alpha: number } {
  const [shown, setShown] = useState({ settled: text, step: STEPS.length - 1 });
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (reduced || text.length < shown.settled.length || !text.startsWith(shown.settled)) {
      setShown({ settled: text, step: STEPS.length - 1 });
      return;
    }
    if (text === shown.settled || timer.current !== null) return;
    // new words: they come in over the steps, then settle; words that came meanwhile join the next
    setShown((s) => ({ ...s, step: 0 }));
    let step = 0;
    const tick = () => {
      step++;
      if (step >= STEPS.length) {
        timer.current = null;
        setShown({ settled: text, step: STEPS.length - 1 });
        return;
      }
      setShown((s) => ({ ...s, step }));
      timer.current = setTimeout(tick, FADE_MS / STEPS.length);
    };
    timer.current = setTimeout(tick, FADE_MS / STEPS.length);
  }, [text, reduced, shown.settled]);
  useEffect(() => () => void (timer.current !== null && clearTimeout(timer.current)), []);
  const fresh = text.startsWith(shown.settled) ? text.slice(shown.settled.length) : "";
  return { settled: fresh ? shown.settled : text, fresh, alpha: STEPS[shown.step]! };
}
