import { useState, type ReactNode } from "react";
import { Platform, Pressable, StyleSheet, View, type AccessibilityActionEvent, type StyleProp, type ViewStyle } from "react-native";
import { readyHaptic } from "../lib/haptics";
import { fieldOf, metrics, usePalette, type Palette } from "../theme";
import { ripple, showsPressed } from "./kit";

/**
 * A list row's surface: one control for the screen reader, opaque (a swipe's actions show only where the row has moved
 * off them), filled while a finger is on it, with its hairline above unless it's first. Styled without a function: `Link
 * asChild` drops a function style (Astra's Stage 0 review; the swipe actions then showed through every row), so pressed is
 * the row's own state. A finger landing readies the opening's haptic (plan 437 §11): most rows open a conversation, and a
 * readying nothing uses lapses on its own. `hair`: the hairline's look, past the face by default (`RowHair`). `glass`: a row of What matters' panel (field.tsx), which is its ground.
 */
export function RowSurface({ label, style, actions, onAction, onLongPress, onPress, first, hair = "face", busy = false, card = false, glass = false, children }: { label: string; style?: StyleProp<ViewStyle>; actions?: { name: string; label: string }[]; onAction?: (e: AccessibilityActionEvent) => void; onLongPress?: () => void; onPress?: () => void; first: boolean; hair?: RowHair; busy?: boolean; card?: boolean; glass?: boolean; children: ReactNode }) {
  const p = usePalette();
  const [pressed, setPressed] = useState(false);
  return (
    <Pressable
      {...(glass || p.field ? ripple({ hair: fieldOf(p).pressed }, "under") : ripple(p))}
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
      style={[style, { backgroundColor: glass ? (showsPressed(pressed) ? fieldOf(p).pressed : "transparent") : showsPressed(pressed) ? (card ? p.pressed : p.fill) : card ? p.card : p.bg }]}
    >
      {!first && !card && (glass ? <View style={[styles.hair, styles.hairGlass, { backgroundColor: fieldOf(p).hair }]} /> : hairline(hair, p))}
      {children}
    </Pressable>
  );
}

/**
 * A row's surface as a picture (plan 386's onboarding previews): the same ground and hairline (a card's, plan 454),
 * nothing to press, and hidden from screen readers (the page's words carry the meaning).
 */
export function RowStill({ style, first, hair = "face", card = false, children }: { style?: StyleProp<ViewStyle>; first: boolean; hair?: RowHair; card?: boolean; children: ReactNode }) {
  const p = usePalette();
  return (
    <View style={[style, { backgroundColor: card ? p.card : p.bg }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {!first && !card && hairline(hair, p)}
      {children}
    </View>
  );
}

/**
 * The card's lift: a box shadow, which Android draws from API 28; below it an elevation of 1, its nearest (Codex's code
 * review of plan 454, 3)
 */
const lift = (color: string): ViewStyle => (Platform.OS === "android" && Number(Platform.Version) < 28 ? { elevation: 1 } : { boxShadow: `0 1px 3px ${color}` });

/** a card's corners, and the room between two cards */
const CARD_RADIUS = 18;
const CARD_GAP = 8;

/**
 * Plan 454: a row drawn as a card (the phone's setting, Settings → Appearance): rounded, on the page's margins, a gap under it instead of a hairline, and a
 * faint lift in light (a box shadow: iOS and Android alike). The inner frame clips what's inside (a swipe's buttons, the
 * pressed fill) to the card's corners; the lift sits on the outer one, which a clip would cut. `margin`: from the page's
 * edge, the screen's gutter in a list (Settings' picture, already inside its group, takes less).
 */
export function RowCard({ margin = metrics.gutter, children }: { margin?: number; children: ReactNode }) {
  const p = usePalette();
  return (
    <View style={[styles.card, { marginHorizontal: margin, backgroundColor: p.card }, p.cardShadow ? lift(p.cardShadow) : null]}>
      <View style={styles.cardClip}>{children}</View>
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
  card: { marginBottom: CARD_GAP, borderRadius: CARD_RADIUS, borderCurve: "continuous" },
  cardClip: { borderRadius: CARD_RADIUS, borderCurve: "continuous", overflow: "hidden" },
  // past the face on the panel's own margin
  hairGlass: { left: metrics.cardInset + metrics.face + 12, right: metrics.cardInset },
  hair: { position: "absolute", top: 0, left: metrics.hairInset, right: 0, height: StyleSheet.hairlineWidth },
});
