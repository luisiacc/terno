import { t } from "@terno/i18n";
import { useEffect, useSyncExternalStore } from "react";
import { AccessibilityInfo, Pressable, StyleSheet, Text, type LayoutChangeEvent } from "react-native";
import Animated from "react-native-reanimated";
import { haptic } from "../lib/haptics";
import { usePalette } from "../theme";
import { ripple, showsPressed } from "./kit";
import { rise, sink, SINK_MS, useOverlayFoot, useStackLift } from "./overlay";
import { overlayStack } from "./overlay-stack";
import { useReduceMotion } from "./reduce-motion";
import { snack } from "./snack-store";

/**
 * The snack's view (its store, what every act calls, is `snack-store`): the foot of the overlays' stack, gone by itself
 * after a few seconds. It rises into place as it fades in and sinks a little as it goes (plan 399 §7); under Reduce
 * Motion it's simply there, and gone. Its measured height is what Undo Send's pill stands on (plan 400, Astra's UI
 * review 17).
 */

const SHOWN_MS = 5_000;

snack.announceWith((text) => AccessibilityInfo.announceForAccessibility(text));

export function Snack() {
  const p = usePalette();
  const foot = useOverlayFoot();
  // over what stands under it in the stack: a page's field at the foot (Ask's, plan 431)
  const lift = useStackLift("snack");
  const shown = useSyncExternalStore(snack.subscribe, snack.current);
  const reduced = useReduceMotion();
  // gone after a while; a newer snack starts its own wait
  useEffect(() => {
    if (!shown) return;
    const timer = setTimeout(() => snack.dismiss(shown.id), SHOWN_MS);
    return () => clearTimeout(timer);
  }, [shown]);
  // gone, it takes no room in the stack once its way out has played, so Undo Send never settles over a snack still
  // sinking (Astra's code review of plan 400, 10); a new one meanwhile keeps it (a shown one measures itself)
  useEffect(() => {
    if (shown) return;
    if (reduced) return void overlayStack.measure("snack", 0);
    const timer = setTimeout(() => overlayStack.measure("snack", 0), SINK_MS);
    return () => clearTimeout(timer);
  }, [shown, reduced]);
  const measured = (e: LayoutChangeEvent) => overlayStack.measure("snack", e.nativeEvent.layout.height);
  // the place stays, so the last snack's way out plays
  return (
    <Animated.View pointerEvents="box-none" style={[styles.place, { bottom: foot }, lift]}>
      {shown && (
        <Animated.View key={shown.id} onLayout={measured} entering={reduced ? undefined : rise} exiting={reduced ? undefined : sink} style={[styles.box, { backgroundColor: p.ink }]}>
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
                haptic.act();
                snack.undo(shown);
              }}
            >
              <Text style={[styles.undo, { color: p.bg }]}>{shown.action ?? t(shown.retry ? "common.retry" : "common.undo")}</Text>
            </Pressable>
          )}
        </Animated.View>
      )}
    </Animated.View>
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
