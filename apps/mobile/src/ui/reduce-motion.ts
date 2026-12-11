import { useSyncExternalStore } from "react";
import { AccessibilityInfo } from "react-native";
import { useReducedMotion } from "react-native-reanimated";

/**
 * Reduce Motion as the system says it now (Reanimated's `useReducedMotion` is read once, at launch: turned on while the
 * app runs, motion went on; Astra's review of plan 380 steps 3 and 4, 13). One listener for every user, while any.
 */
let known: boolean | null = null;
const listeners = new Set<() => void>();
let sub: { remove: () => void } | null = null;

const tell = (on: boolean): void => {
  known = on;
  for (const l of listeners) l();
};

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (!sub) {
    let heard = false;
    sub = AccessibilityInfo.addEventListener("reduceMotionChanged", (on) => {
      heard = true;
      tell(on);
    });
    // what it is now (it may have changed while nobody listened); a change heard meanwhile is newer
    void AccessibilityInfo.isReduceMotionEnabled().then((on) => !heard && sub && tell(on), () => {});
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size) return;
    sub?.remove();
    sub = null;
  };
}

export function useReduceMotion(): boolean {
  const atLaunch = useReducedMotion();
  return useSyncExternalStore(subscribe, () => known ?? atLaunch);
}
