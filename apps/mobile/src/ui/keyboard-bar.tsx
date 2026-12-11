import type { ReactNode } from "react";
import { Platform, StyleSheet } from "react-native";
import Animated, { useAnimatedKeyboard, useAnimatedStyle } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { metrics, usePalette } from "../theme";
import { sheetBottom } from "./sheet-inset";

/**
 * Plan 382 §5: a bar riding on the keyboard while the message is being written (Snippets, and the Undo of one just put
 * in), on the composer's ground with a hairline above, as the system's own accessory rows are. It follows the keyboard
 * frame by frame (no motion of its own), an interactive dismissal too, by a transform rather than a new layout each
 * frame (plan 400, Astra's review 16); clear of the keyboard as Write's sheet is (on Android only the keyboard, the page
 * owning the navigation bar).
 */
export function KeyboardBar({ children }: { children: ReactNode }) {
  const p = usePalette();
  const keyboard = useAnimatedKeyboard();
  const insets = useSafeAreaInsets();
  const os = Platform.OS;
  const lifted = useAnimatedStyle(() => ({ transform: [{ translateY: -sheetBottom(os, keyboard.height.value, insets.bottom) }] }));
  return <Animated.View style={[styles.bar, { backgroundColor: p.cell, borderTopColor: p.hair }, lifted]}>{children}</Animated.View>;
}

/** what the bar takes of the page's foot, so the last lines aren't under it */
export const KEYBOARD_BAR_HEIGHT = 52;

const styles = StyleSheet.create({
  bar: { position: "absolute", left: 0, right: 0, bottom: 0, height: KEYBOARD_BAR_HEIGHT, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: metrics.gutter, borderTopWidth: StyleSheet.hairlineWidth },
});
