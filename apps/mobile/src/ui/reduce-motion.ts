import { useSyncExternalStore } from "react";
import { AccessibilityInfo, Platform } from "react-native";
import { useReducedMotion } from "react-native-reanimated";

/**
 * A system accessibility setting as the system says it now, kept current while the app runs: one listener for every
 * user, while any (Astra's review of plan 380 steps 3 and 4, 13: Reanimated's `useReducedMotion` is read once, at launch).
 */
export function systemSetting(event: "reduceMotionChanged" | "screenReaderChanged" | "reduceTransparencyChanged" | "darkerSystemColorsChanged" | "highTextContrastChanged", read: () => Promise<boolean>) {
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
      const mine = AccessibilityInfo.addEventListener(event, (on: boolean) => {
        heard = true;
        tell(on);
      });
      sub = mine;
      // what it is now (it may have changed while nobody listened); a change heard meanwhile is newer, and a read from a
      // subscription since replaced counts for nothing (plan 398, Astra's code review, 4)
      void read().then((on) => !heard && sub === mine && tell(on), () => {});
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
const reduceTransparency = systemSetting("reduceTransparencyChanged", () => AccessibilityInfo.isReduceTransparencyEnabled());
/** iOS's Increase Contrast; Android's High contrast text */
const moreContrast =
  Platform.OS === "ios"
    ? systemSetting("darkerSystemColorsChanged", () => AccessibilityInfo.isDarkerSystemColorsEnabled())
    : systemSetting("highTextContrastChanged", () => AccessibilityInfo.isHighTextContrastEnabled());

/**
 * Reduce Motion as the system says it now, for code outside a component (a list's next change): kept current by one
 * listener held from the first ask, for the app's life (an event, never a poll).
 */
let held = false;
export function reducedNow(): boolean {
  if (!held) {
    held = true;
    reduceMotion.subscribe(() => {});
  }
  return reduceMotion.known() ?? false;
}

export function useReduceMotion(): boolean {
  const atLaunch = useReducedMotion();
  return useSyncExternalStore(reduceMotion.subscribe, () => reduceMotion.known() ?? atLaunch);
}

/**
 * VoiceOver or TalkBack is on (plan 398: the reel stays still and silent, so it never talks over them). Until the system
 * has said, it counts as on: the reel waits the moment it takes rather than start over a screen reader.
 */
export function useScreenReader(): boolean {
  return useSyncExternalStore(screenReader.subscribe, () => screenReader.known() ?? true);
}

/** The person asked the system for solid grounds (Reduce Transparency) or more contrast: nothing see-through (plan 530). Until it has said, it counts as asked */
export function useSolidGrounds(): boolean {
  const solid = useSyncExternalStore(reduceTransparency.subscribe, () => reduceTransparency.known() ?? true);
  const contrast = useSyncExternalStore(moreContrast.subscribe, () => moreContrast.known() ?? true);
  return solid || contrast;
}
