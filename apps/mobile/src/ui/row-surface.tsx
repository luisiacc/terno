import { useState, type ReactNode } from "react";
import { Pressable, StyleSheet, View, type AccessibilityActionEvent, type StyleProp, type ViewStyle } from "react-native";
import { readyHaptic } from "../lib/haptics";
import { metrics, usePalette, type Palette } from "../theme";
import { ripple, showsPressed } from "./kit";

/**
 * A list row's surface: one control for the screen reader, opaque (a swipe's actions show only where the row has moved
 * off them), filled while a finger is on it, with its hairline above unless it's first. Styled without a function: `Link
 * asChild` drops a function style (Astra's Stage 0 review; the swipe actions then showed through every row), so pressed is
 * the row's own state. A finger landing readies the opening's haptic (plan 437 §11): most rows open a conversation, and a
 * readying nothing uses lapses on its own. `hair`: the hairline's look, past the face by default (`RowHair`).
 */
export function RowSurface({ label, style, actions, onAction, onLongPress, onPress, first, hair = "face", busy = false, children }: { label: string; style?: StyleProp<ViewStyle>; actions?: { name: string; label: string }[]; onAction?: (e: AccessibilityActionEvent) => void; onLongPress?: () => void; onPress?: () => void; first: boolean; hair?: RowHair; busy?: boolean; children: ReactNode }) {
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
      {!first && hairline(hair, p)}
      {children}
    </Pressable>
  );
}

/**
 * A row's surface as a picture (plan 386's onboarding previews): the same ground and hairline, nothing to press, and hidden
 * from screen readers (the page's words carry the meaning).
 */
export function RowStill({ style, first, hair = "face", children }: { style?: StyleProp<ViewStyle>; first: boolean; hair?: RowHair; children: ReactNode }) {
  const p = usePalette();
  return (
    <View style={[style, { backgroundColor: p.bg }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {!first && hairline(hair, p)}
      {children}
    </View>
  );
}

/**
 * A row's hairline: `face`, from past a list face (people, drafts, What matters); `text`, a conversation's (the owner,
 * 2026-12-13), fainter and from the gutter, where its sender, subject and preview start.
 */
export type RowHair = "face" | "text";

function hairline(kind: RowHair, p: Palette) {
  return <View style={[styles.hair, kind === "text" ? { left: metrics.gutter, backgroundColor: p.rowHair } : { backgroundColor: p.hair }]} />;
}

const styles = StyleSheet.create({
  hair: { position: "absolute", top: 0, left: metrics.hairInset, right: 0, height: StyleSheet.hairlineWidth },
});
