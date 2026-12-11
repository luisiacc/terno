import { t } from "@terno/i18n";
import { useEffect, useSyncExternalStore } from "react";
import { AccessibilityInfo, Pressable, StyleSheet, Text, View } from "react-native";
import Animated, { Easing, withTiming, type EntryExitAnimationFunction } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { haptic } from "../lib/haptics";
import { metrics, usePalette } from "../theme";
import { ripple, showsPressed } from "./kit";
import { animateNextListChange } from "./list-motion";
import { useReduceMotion } from "./reduce-motion";
import { snack } from "./snack-store";

/**
 * The snack's view (its store, what every act calls, is `snack-store`): over the tab bar, gone by itself after a few
 * seconds. It rises into place as it fades in and sinks a little as it goes (plan 399 §7); under Reduce Motion it's
 * simply there, and gone.
 */

const OUT = Easing.bezier(0.23, 1, 0.32, 1);
const rise: EntryExitAnimationFunction = () => {
  "worklet";
  const go = { duration: 220, easing: OUT };
  return {
    initialValues: { opacity: 0, transform: [{ translateY: 14 }, { scale: 0.97 }] },
    animations: { opacity: withTiming(1, go), transform: [{ translateY: withTiming(0, go) }, { scale: withTiming(1, go) }] },
  };
};
const sink: EntryExitAnimationFunction = () => {
  "worklet";
  const go = { duration: 160, easing: OUT };
  return {
    initialValues: { opacity: 1, transform: [{ translateY: 0 }] },
    animations: { opacity: withTiming(0, go), transform: [{ translateY: withTiming(8, go) }] },
  };
};

const SHOWN_MS = 5_000;

snack.announceWith((text) => AccessibilityInfo.announceForAccessibility(text));

export function Snack() {
  const p = usePalette();
  const { bottom } = useSafeAreaInsets();
  const shown = useSyncExternalStore(snack.subscribe, snack.current);
  const reduced = useReduceMotion();
  // gone after a while; a newer snack starts its own wait
  useEffect(() => {
    if (!shown) return;
    const timer = setTimeout(() => snack.dismiss(shown.id), SHOWN_MS);
    return () => clearTimeout(timer);
  }, [shown]);
  // the place stays, so the last snack's way out plays
  return (
    <View pointerEvents="box-none" style={[styles.place, { bottom: bottom + metrics.tabBar + 12 }]}>
      {shown && (
        <Animated.View key={shown.id} entering={reduced ? undefined : rise} exiting={reduced ? undefined : sink} style={[styles.box, { backgroundColor: p.ink }]}>
          <Text numberOfLines={2} style={[styles.text, { color: p.bg }]}>
            {shown.text}
          </Text>
          {shown.undo && (
            <Pressable
              {...ripple(p)}
              accessibilityRole="button"
              accessibilityLabel={shown.action ?? t(shown.retry ? "snack.retryUndo" : "common.undo")}
              hitSlop={8}
              style={({ pressed }) => showsPressed(pressed) && styles.pressed}
              onPress={() => {
                // what the act took comes back into its list: the rows make room for it
                haptic.act();
                animateNextListChange();
                snack.undo(shown);
              }}
            >
              <Text style={[styles.undo, { color: p.bg }]}>{shown.action ?? t(shown.retry ? "common.retry" : "common.undo")}</Text>
            </Pressable>
          )}
        </Animated.View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  place: { position: "absolute", left: 16, right: 16, alignItems: "center" },
  // one over the other while a new snack replaces the last (the old one sinking as the new one rises)
  box: { position: "absolute", bottom: 0, flexDirection: "row", alignItems: "center", gap: 16, minHeight: 48, maxWidth: 520, width: "100%", paddingHorizontal: 18, paddingVertical: 12, borderRadius: 24 },
  text: { flex: 1, fontSize: 15, lineHeight: 20 },
  undo: { fontSize: 15, lineHeight: 20, fontWeight: "600" },
  pressed: { opacity: 0.6 },
});
