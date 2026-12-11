import type { ReactNode } from "react";
import { StyleSheet } from "react-native";
import Animated, { useAnimatedKeyboard, useAnimatedStyle } from "react-native-reanimated";
import { metrics, usePalette } from "../theme";

/**
 * Plan 382 §5: a bar riding on the keyboard while the message is being written (Snippets, and the Undo of one just put
 * in), on the composer's ground with a hairline above, as the system's own accessory rows are. It follows the keyboard
 * frame by frame (no motion of its own).
 */
export function KeyboardBar({ children }: { children: ReactNode }) {
  const p = usePalette();
  const keyboard = useAnimatedKeyboard();
  const lifted = useAnimatedStyle(() => ({ bottom: keyboard.height.value }));
  return <Animated.View style={[styles.bar, { backgroundColor: p.cell, borderTopColor: p.hair }, lifted]}>{children}</Animated.View>;
}

/** what the bar takes of the page's foot, so the last lines aren't under it */
export const KEYBOARD_BAR_HEIGHT = 52;

const styles = StyleSheet.create({
  bar: { position: "absolute", left: 0, right: 0, height: KEYBOARD_BAR_HEIGHT, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: metrics.gutter, borderTopWidth: StyleSheet.hairlineWidth },
});
