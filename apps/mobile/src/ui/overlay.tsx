import { useSegments } from "expo-router";
import { useEffect, useSyncExternalStore, type ReactNode } from "react";
import { Platform, StyleSheet, View } from "react-native";
import { Easing, useAnimatedStyle, useSharedValue, withTiming, type EntryExitAnimationFunction } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { FullWindowOverlay } from "react-native-screens";
import { composer } from "../lib/composer";
import { metrics } from "../theme";
import { offsets, overlayStack, tabFootInSight, type Layer } from "./overlay-stack";
import { useReduceMotion } from "./reduce-motion";

/**
 * What must stay in sight whatever is presented (Astra's step 6 review, 3): the snack and the held send's pill. On iOS a
 * native sheet (Settings) is a controller of its own over the app's views, so they go in a window above it; on Android
 * the root's views already draw over a modal screen. Touches pass through except on what's drawn.
 */
export function Overlay({ children }: { children: ReactNode }) {
  const layer = (
    <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
      {children}
    </View>
  );
  return Platform.OS === "ios" ? <FullWindowOverlay>{layer}</FullWindowOverlay> : layer;
}

const composing = () => composer.current() !== null;

/** Where the overlays' stack stands: over the home indicator, and over the tab bar only where it's in sight (plan 400, Astra's UI review 17) */
export function useOverlayFoot(): number {
  const { bottom } = useSafeAreaInsets();
  const top = useSegments()[0];
  const over = useSyncExternalStore(composer.subscribe, composing);
  return bottom + (tabFootInSight(top, over) ? metrics.tabBar : 0) + 12;
}

/** the move to a new place in the stack: within the 100 ms cap */
const SHIFT = { duration: 100, easing: Easing.out(Easing.quad) } as const;

/** a layer's lift above those shown under it, gliding as they come, go or change height; at once under Reduce Motion */
export function useStackLift(layer: Layer) {
  const lift = offsets(useSyncExternalStore(overlayStack.subscribe, overlayStack.heights))[layer];
  const reduced = useReduceMotion();
  const y = useSharedValue(lift);
  useEffect(() => {
    y.value = reduced ? lift : withTiming(lift, SHIFT);
  }, [lift, reduced, y]);
  return useAnimatedStyle(() => ({ transform: [{ translateY: -y.value }] }));
}

/** iOS's strong ease-out */
const OUT = Easing.bezier(0.23, 1, 0.32, 1);
/** an overlay's way in: it rises into place as it fades in (plan 399 §7) */
export const rise: EntryExitAnimationFunction = () => {
  "worklet";
  const go = { duration: 220, easing: OUT };
  return {
    initialValues: { opacity: 0, transform: [{ translateY: 14 }, { scale: 0.97 }] },
    animations: { opacity: withTiming(1, go), transform: [{ translateY: withTiming(0, go) }, { scale: withTiming(1, go) }] },
  };
};
/** how long `sink` takes: a layer going keeps its room in the stack until then */
export const SINK_MS = 160;

/** and out: it sinks a little as it goes */
export const sink: EntryExitAnimationFunction = () => {
  "worklet";
  const go = { duration: SINK_MS, easing: OUT };
  return {
    initialValues: { opacity: 1, transform: [{ translateY: 0 }] },
    animations: { opacity: withTiming(0, go), transform: [{ translateY: withTiming(8, go) }] },
  };
};
