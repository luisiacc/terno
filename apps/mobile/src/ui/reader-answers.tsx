import type { ReplyAnswerOffer } from "@terno/core";
import { t } from "@terno/i18n";
import { useEffect, useRef } from "react";
import { AccessibilityInfo, Pressable, StyleSheet, Text, View, type HostInstance } from "react-native";
import Animated, { Easing, FadeInDown } from "react-native-reanimated";
import type { ReplyShown } from "../lib/ai-replies";
import { usePalette } from "../theme";
import { Icon } from "./icon";
import { ripple, showsPressed } from "./kit";

/**
 * Plan 462 §5: the reply answers, under the conversation's last message, as quiet chips: a hairline, the pen muted, no
 * card and no lead line (the list is named "Write a reply that says…"). A tap writes that reply in the composer; a reply
 * already written is one chip, Use the reply ready. Nothing while it's being prepared, and nothing while drafting (the
 * reader passes null then).
 *
 * `disabled`: shown but not yet pressable, by touch, keyboard or screen reader (plan 463: the onboarding's sample, until
 * its reel ends). `focus`: the answer a screen reader goes back to as the chips come back (plan 463's Change answer).
 * `arrives` (plan 477 §4): they were prepared while the reader was open (the caller says so, never under Reduce Motion):
 * each comes in, rising a little, a beat after the one before.
 */
export function ReaderAnswers({ reply, onAnswer, disabled = false, focus, arrives = false }: { reply: ReplyShown; onAnswer: (answer: ReplyAnswerOffer | null) => void; disabled?: boolean; focus?: ReplyAnswerOffer["kind"]; arrives?: boolean }) {
  if (reply?.phase !== "ready") return null;
  const { row } = reply;
  if (row.body) {
    return (
      <View style={styles.row}>
        <Animated.View entering={arrives ? chipIn(0) : undefined} style={styles.slot}>
          <Chip label={t("mobile.replies.useReady")} hint={row.body.trim().slice(0, 160)} disabled={disabled} onPress={() => onAnswer(null)} />
        </Animated.View>
      </View>
    );
  }
  if (row.answers.length === 0) return null;
  return (
    <View accessibilityRole="list" accessibilityLabel={t("replies.answersLead")} style={styles.row}>
      {row.answers.map((a, i) => (
        <Animated.View key={a.kind} entering={arrives ? chipIn(i) : undefined} style={styles.slot}>
          <Chip label={a.label} disabled={disabled} focused={a.kind === focus} onPress={() => onAnswer(a)} />
        </Animated.View>
      ))}
    </View>
  );
}

/** plan 460's strong ease-out */
const EASE_OUT = Easing.bezier(0.23, 1, 0.32, 1);
export const CHIP_IN_MS = 180;
export const CHIP_STAGGER_MS = 40;
/** a chip arriving: from 4 pt lower, fading in, the n-th a beat after the one before (a new animation each: a builder's
 * `delay` changes the one it's called on) */
const chipIn = (n: number) => FadeInDown.duration(CHIP_IN_MS).delay(n * CHIP_STAGGER_MS).easing(EASE_OUT).withInitialValues({ opacity: 0, transform: [{ translateY: 4 }] });

function Chip({ label, hint, disabled, focused = false, onPress }: { label: string; hint?: string; disabled: boolean; focused?: boolean; onPress: () => void }) {
  const p = usePalette();
  const self = useRef<HostInstance>(null);
  useEffect(() => {
    const to = self.current;
    if (focused && to) AccessibilityInfo.sendAccessibilityEvent(to, "focus");
  }, [focused]);
  return (
    <Pressable
      ref={self}
      {...ripple(p)}
      disabled={disabled}
      focusable={!disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      onPress={onPress}
      hitSlop={4}
      style={({ pressed }) => [styles.chip, { borderColor: p.hair, backgroundColor: showsPressed(pressed) ? p.fill : "transparent" }]}
    >
      <Icon name="pen" size={12} color={p.ink3} />
      <Text numberOfLines={1} style={[styles.text, { color: p.ink2 }]}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", flexWrap: "wrap", gap: 8, paddingTop: 6, paddingBottom: 6 },
  // a chip's own box in the wrapping row, as wide as its words (the chip's 100 % is the row's)
  slot: { maxWidth: "100%" },
  chip: { flexDirection: "row", alignItems: "center", gap: 6, height: 32, paddingHorizontal: 12, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, maxWidth: "100%" },
  text: { fontSize: 14.5, fontWeight: "500", flexShrink: 1 },
});
