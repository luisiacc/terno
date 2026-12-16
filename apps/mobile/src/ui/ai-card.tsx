import type { ReactNode } from "react";
import { StyleSheet, type StyleProp, type ViewStyle } from "react-native";
import Animated, { type LinearTransition } from "react-native-reanimated";
import { metrics, usePalette } from "../theme";

/** the card's edge from the screen's: its words then start on the page's text line (the gutter) */
const CARD_IN = 8;

/**
 * Plan 380: a model's words on their card, the desktop's "Whisper" (plan 181, the owner's pick): no edge and no shadow, a
 * breath of fill (the palette's `aiCard`). The reader's summary and reply answers, its follow-ups, and Ask's answer.
 *
 * The card sits wider than the page's text by its padding, so its words start on the conversation's line (AGENTS: a
 * filled box may sit wider to keep text on one line). `within` says where it's placed: inside the page's gutter (the
 * reader's padded page) or on a full-width list (Ask).
 *
 * `layout` (plan 477 §3): a transition its size takes, the reader's summary growing into its words; the card clips what
 * it holds, so words laid out at the new size never show past its edge as it grows.
 */
export function AiCard({ children, label, within = "gutter", style, layout }: { children: ReactNode; label?: string; within?: "gutter" | "edge"; style?: StyleProp<ViewStyle>; layout?: LinearTransition | undefined }) {
  const p = usePalette();
  return (
    <Animated.View accessibilityLabel={label} layout={layout} style={[styles.card, within === "gutter" ? styles.inGutter : styles.atEdge, { backgroundColor: p.aiCard }, style]}>
      {children}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  card: { overflow: "hidden", borderRadius: 20, paddingTop: 13, paddingBottom: 14, paddingHorizontal: metrics.gutter - CARD_IN },
  inGutter: { marginHorizontal: CARD_IN - metrics.gutter },
  atEdge: { marginHorizontal: CARD_IN },
});
