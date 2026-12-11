import { useState, type ReactNode } from "react";
import { Pressable, StyleSheet, View, type AccessibilityActionEvent, type StyleProp, type ViewStyle } from "react-native";
import { metrics, usePalette } from "../theme";
import { ripple, showsPressed } from "./kit";

/**
 * A list row's surface: one control for the screen reader, opaque (a swipe's actions show only where the row has moved
 * off them), filled while a finger is on it, with its hairline above unless it's first. Styled without a function: `Link
 * asChild` drops a function style (Astra's Stage 0 review; the swipe actions then showed through every row), so pressed is
 * the row's own state.
 */
export function RowSurface({ label, style, actions, onAction, onLongPress, onPress, first, children }: { label: string; style?: StyleProp<ViewStyle>; actions?: { name: string; label: string }[]; onAction?: (e: AccessibilityActionEvent) => void; onLongPress?: () => void; onPress?: () => void; first: boolean; children: ReactNode }) {
  const p = usePalette();
  const [pressed, setPressed] = useState(false);
  return (
    <Pressable
      {...ripple(p)}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityActions={actions}
      onAccessibilityAction={onAction}
      onPress={onPress}
      onLongPress={onLongPress}
      onPressIn={() => setPressed(true)}
      onPressOut={() => setPressed(false)}
      style={[style, { backgroundColor: showsPressed(pressed) ? p.fill : p.bg }]}
    >
      {!first && <View style={[styles.hair, { backgroundColor: p.hair }]} />}
      {children}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  hair: { position: "absolute", top: 0, left: metrics.hairInset, right: 0, height: StyleSheet.hairlineWidth },
});
