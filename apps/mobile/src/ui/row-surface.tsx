import { useState, type ReactNode } from "react";
import { Pressable, StyleSheet, View, type AccessibilityActionEvent, type StyleProp, type ViewStyle } from "react-native";
import { readyHaptic } from "../lib/haptics";
import { metrics, usePalette } from "../theme";
import { ripple, showsPressed } from "./kit";

/**
 * A list row's surface: one control for the screen reader, opaque (a swipe's actions show only where the row has moved
 * off them), filled while a finger is on it, with its hairline above unless it's first. Styled without a function: `Link
 * asChild` drops a function style (Astra's Stage 0 review; the swipe actions then showed through every row), so pressed is
 * the row's own state. A finger landing readies the opening's haptic (plan 437 §11): most rows open a conversation, and a
 * readying nothing uses lapses on its own.
 */
export function RowSurface({ label, style, actions, onAction, onLongPress, onPress, first, busy = false, children }: { label: string; style?: StyleProp<ViewStyle>; actions?: { name: string; label: string }[]; onAction?: (e: AccessibilityActionEvent) => void; onLongPress?: () => void; onPress?: () => void; first: boolean; busy?: boolean; children: ReactNode }) {
  const p = usePalette();
  const [pressed, setPressed] = useState(false);
  return (
    <Pressable
      {...ripple(p)}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={busy ? { busy } : undefined}
      accessibilityActions={actions}
      onAccessibilityAction={onAction}
      onPress={onPress}
      onLongPress={onLongPress}
      onPressIn={() => {
        setPressed(true);
        readyHaptic("open");
      }}
      onPressOut={() => setPressed(false)}
      style={[style, { backgroundColor: showsPressed(pressed) ? p.fill : p.bg }]}
    >
      {!first && <View style={[styles.hair, { backgroundColor: p.hair }]} />}
      {children}
    </Pressable>
  );
}

/**
 * A row's surface as a picture (plan 386's onboarding previews): the same ground and hairline, nothing to press, and hidden
 * from screen readers (the page's words carry the meaning).
 */
export function RowStill({ style, first, children }: { style?: StyleProp<ViewStyle>; first: boolean; children: ReactNode }) {
  const p = usePalette();
  return (
    <View style={[style, { backgroundColor: p.bg }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {!first && <View style={[styles.hair, { backgroundColor: p.hair }]} />}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  hair: { position: "absolute", top: 0, left: metrics.hairInset, right: 0, height: StyleSheet.hairlineWidth },
});
