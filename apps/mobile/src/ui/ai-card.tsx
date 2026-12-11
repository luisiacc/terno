import type { ReactNode } from "react";
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { usePalette } from "../theme";

/**
 * Plan 380: a model's words on their card, the desktop's "Whisper" (plan 181, the owner's pick): no edge and no shadow, a
 * breath of fill (the palette's `aiCard`), kit.css's ai-card radius and padding. Ask's answer and the reader's follow-ups.
 */
export function AiCard({ children, label, style }: { children: ReactNode; label?: string; style?: StyleProp<ViewStyle> }) {
  const p = usePalette();
  return (
    <View accessibilityLabel={label} style={[styles.card, { backgroundColor: p.aiCard }, style]}>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({ card: { borderRadius: 22, paddingHorizontal: 16, paddingTop: 14, paddingBottom: 15 } });
