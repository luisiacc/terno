import { useSyncExternalStore } from "react";
import { AccessibilityInfo } from "react-native";
import { useReducedMotion } from "react-native-reanimated";

/**
 * A system accessibility setting as the system says it now, kept current while the app runs: one listener for every
 * user, while any (Astra's review of plan 380 steps 3 and 4, 13: Reanimated's `useReducedMotion` is read once, at launch).
 */
function systemSetting(event: "reduceMotionChanged" | "screenReaderChanged", read: () => Promise<boolean>) {
  let known: boolean | null = null;
  const listeners = new Set<() => void>();
  let sub: { remove: () => void } | null = null;
  const tell = (on: boolean): void => {
    known = on;
    for (const l of listeners) l();
  };
  const subscribe = (listener: () => void): (() => void) => {
    listeners.add(listener);
    if (!sub) {
      let heard = false;
      sub = AccessibilityInfo.addEventListener(event, (on: boolean) => {
        heard = true;
        tell(on);
      });
      // what it is now (it may have changed while nobody listened); a change heard meanwhile is newer
      void read().then((on) => !heard && sub && tell(on), () => {});
    }
    return () => {
      listeners.delete(listener);
      if (listeners.size) return;
      sub?.remove();
      sub = null;
    };
  };
  return { subscribe, known: () => known };
}

const reduceMotion = systemSetting("reduceMotionChanged", () => AccessibilityInfo.isReduceMotionEnabled());
const screenReader = systemSetting("screenReaderChanged", () => AccessibilityInfo.isScreenReaderEnabled());

export function useReduceMotion(): boolean {
  const atLaunch = useReducedMotion();
  return useSyncExternalStore(reduceMotion.subscribe, () => reduceMotion.known() ?? atLaunch);
}

/** VoiceOver or TalkBack is on (plan 396: the reel stays still and silent, so it never talks over them) */
export function useScreenReader(): boolean {
  return useSyncExternalStore(screenReader.subscribe, () => screenReader.known() ?? false);
}
