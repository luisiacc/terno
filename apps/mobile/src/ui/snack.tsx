import { t } from "@terno/i18n";
import { useEffect, useSyncExternalStore } from "react";
import { AccessibilityInfo, Pressable, StyleSheet, Text, View } from "react-native";
import Animated, { FadeIn, FadeOut } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { metrics, usePalette } from "../theme";
import { snack } from "./snack-store";
import { ripple } from "./kit";

/** The snack's view (its store, what every act calls, is `snack-store`): over the tab bar, gone by itself after a few seconds. */

const SHOWN_MS = 5_000;

snack.announceWith((text) => AccessibilityInfo.announceForAccessibility(text));

export function Snack() {
  const p = usePalette();
  const { bottom } = useSafeAreaInsets();
  const shown = useSyncExternalStore(snack.subscribe, snack.current);
  // gone after a while; a newer snack starts its own wait
  useEffect(() => {
    if (!shown) return;
    const timer = setTimeout(() => snack.dismiss(shown.id), SHOWN_MS);
    return () => clearTimeout(timer);
  }, [shown]);
  if (!shown) return null;
  return (
    <View pointerEvents="box-none" style={[styles.place, { bottom: bottom + metrics.tabBar + 12 }]}>
      <Animated.View key={shown.id} entering={FadeIn.duration(100)} exiting={FadeOut.duration(100)} style={[styles.box, { backgroundColor: p.ink }]}>
        <Text numberOfLines={2} style={[styles.text, { color: p.bg }]}>
          {shown.text}
        </Text>
        {shown.undo && (
          <Pressable
            {...ripple(p)}
            accessibilityRole="button"
            accessibilityLabel={shown.action ?? t(shown.retry ? "snack.retryUndo" : "common.undo")}
            hitSlop={8}
            onPress={() => snack.undo(shown)}
          >
            <Text style={[styles.undo, { color: p.bg }]}>{shown.action ?? t(shown.retry ? "common.retry" : "common.undo")}</Text>
          </Pressable>
        )}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  place: { position: "absolute", left: 16, right: 16, alignItems: "center" },
  box: { flexDirection: "row", alignItems: "center", gap: 16, minHeight: 48, maxWidth: 520, width: "100%", paddingHorizontal: 18, paddingVertical: 12, borderRadius: 24 },
  text: { flex: 1, fontSize: 15, lineHeight: 20 },
  undo: { fontSize: 15, lineHeight: 20, fontWeight: "600" },
});
