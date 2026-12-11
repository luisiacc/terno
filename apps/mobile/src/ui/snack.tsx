import { t } from "@terno/i18n";
import { useEffect, useSyncExternalStore } from "react";
import { AccessibilityInfo, Pressable, StyleSheet, Text, View } from "react-native";
import Animated, { FadeIn, FadeOut } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { usePalette } from "../theme";

/**
 * The phone's snack (plan 375): what an act did, in words, with its Undo, over the tab bar. One at a time: a new one
 * replaces the last (its Undo stays the snack's until then). It goes by itself after a few seconds; VoiceOver hears it.
 */

export interface SnackShown {
  id: number;
  text: string;
  /** an error says what failed; it has no Undo */
  error?: boolean;
  undo?: () => Promise<unknown>;
}

const SHOWN_MS = 5_000;
/** UIKit's tab bar content height; the floating iOS 26 bar sits on the safe area's bottom inset */
const TAB_BAR = 49;

let current: SnackShown | null = null;
let nextId = 1;
const listeners = new Set<() => void>();
const publish = (s: SnackShown | null) => {
  current = s;
  for (const l of listeners) l();
};

export const snack = {
  show(text: string, undo?: () => Promise<unknown>): void {
    publish({ id: nextId++, text, ...(undo ? { undo } : {}) });
    AccessibilityInfo.announceForAccessibility(text);
  },
  error(text: string): void {
    publish({ id: nextId++, text, error: true });
    AccessibilityInfo.announceForAccessibility(text);
  },
  dismiss(id: number): void {
    if (current?.id === id) publish(null);
  },
};

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function Snack() {
  const p = usePalette();
  const { bottom } = useSafeAreaInsets();
  const shown = useSyncExternalStore(subscribe, () => current);
  // gone after a while; a newer snack starts its own wait
  useEffect(() => {
    if (!shown) return;
    const timer = setTimeout(() => snack.dismiss(shown.id), SHOWN_MS);
    return () => clearTimeout(timer);
  }, [shown]);
  if (!shown) return null;
  const undo = shown.undo;
  return (
    <View pointerEvents="box-none" style={[styles.place, { bottom: bottom + TAB_BAR + 12 }]}>
      <Animated.View key={shown.id} entering={FadeIn.duration(100)} exiting={FadeOut.duration(100)} accessibilityLiveRegion="polite" style={[styles.box, { backgroundColor: p.ink }]}>
        <Text numberOfLines={2} style={[styles.text, { color: p.bg }]}>
          {shown.text}
        </Text>
        {undo && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("common.undo")}
            hitSlop={8}
            onPress={() => {
              snack.dismiss(shown.id);
              undo().catch((error: unknown) => snack.error(error instanceof Error ? error.message : String(error)));
            }}
          >
            <Text style={[styles.undo, { color: p.bg }]}>{t("common.undo")}</Text>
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
