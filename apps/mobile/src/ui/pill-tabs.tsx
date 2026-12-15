import { formatNumber } from "@terno/i18n";
import { GlassView, isLiquidGlassAvailable } from "expo-glass-effect";
import { useRef } from "react";
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withSequence, withTiming } from "react-native-reanimated";
import { haptic, readyHaptic } from "../lib/haptics";
import { metrics, usePalette } from "../theme";
import { useReduceMotion } from "./reduce-motion";
import { type } from "./type";

export interface PillTab<K extends string> {
  key: K;
  label: string;
  /** unread, inside the pill; none at 0 */
  count: number;
}

/**
 * Plan 419 §2: soft pills choosing among a screen's peers (the Inbox's Inbox · Newsletters · Promotions · All): the
 * chosen one on the accent's tint in accent ink, the others on the quiet fill in secondary ink, each with its unread
 * inside, no line under the row (owner, 2026-12-12). Where iOS draws Liquid Glass (26 on) the chosen one is its own glass,
 * tinted the same, as the bar's buttons are (the owner, 2026-12-13: "more native when active"); the glass gives way to its
 * frosted fallback by itself under Reduce Transparency. The row scrolls sideways when it doesn't fit (large type, longer
 * words). The list under it swaps without motion: peers, not a push.
 */
export function PillTabs<K extends string>({ tabs, chosen, onChoose, label, cards = false }: { tabs: readonly PillTab<K>[]; chosen: K; onChoose: (key: K) => void; label: string; cards?: boolean }) {
  const p = usePalette();
  return (
    <View style={[styles.bar, { backgroundColor: cards ? p.canvas : p.bg }]}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row} accessibilityRole="tablist" accessibilityLabel={label}>
        {tabs.map((tab) => (
          <Pill key={tab.key} tab={tab} on={tab.key === chosen} onChoose={() => onChoose(tab.key)} cards={cards} />
        ))}
      </ScrollView>
    </View>
  );
}

/** pressed in: a quick squish */
const SQUISH = { duration: 90, easing: Easing.out(Easing.quad) } as const;
/**
 * let go: past full size and home, the bubble's bounce, done within the 100 ms motion cap (a spring's tail rings for
 * hundreds of ms: Astra's code review, 4)
 */
export const RELEASE = [
  { to: 1.02, duration: 55, easing: Easing.out(Easing.quad) },
  { to: 1, duration: 45, easing: Easing.inOut(Easing.quad) },
] as const;

/**
 * Plan 437 §4: a pill that feels like a bubble (the owner: "the touch needs to feel more bubbly"). Soft down, crisp up: a
 * finger landing on another pill gives the soft `press` and squishes it to 0.94 (dimmed too, as before); letting go
 * springs it back, and a press that chose it gives the `pop` (VoiceOver's activation too, which never presses in). The
 * pill already chosen does nothing. Reduce Motion: the dim without the squish, the haptics stay.
 *
 * What squished bounces back, once: on the press that chooses it, with its pop, or as the finger leaves without choosing.
 * Never by whether it's chosen by then: a quick tap's press-out comes up to 130 ms after its press (React Native's
 * shortest press), when the pill is already the chosen one (Codex's review of §11, 11).
 *
 * `role`: a tab among a screen's peers, or a radio among answers (plan 466's Accept, Maybe, Decline: checked to VoiceOver,
 * and `disabled` while one is on its way); `hint`: what VoiceOver adds after a pause (what the choice is of).
 */
export function Pill({ tab, on, onChoose, cards = false, role = "tab", disabled = false, hint }: { tab: PillTab<string>; on: boolean; onChoose: () => void; cards?: boolean; role?: "tab" | "radio"; disabled?: boolean; hint?: string }) {
  const p = usePalette();
  const reduced = useReduceMotion();
  const scale = useSharedValue(1);
  const down = useRef(false);
  const release = () => {
    if (!down.current) return;
    down.current = false;
    scale.value = withSequence(...RELEASE.map(({ to, ...timing }) => withTiming(to, timing)));
  };
  const squished = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));
  const said = tab.count > 0 ? `${tab.label}, ${formatNumber(tab.count)}` : tab.label;
  return (
    // a 44 pt target round a 32 pt pill (Astra's review of plan 419, 13): the ScrollView would clip a hitSlop
    <Pressable
      accessibilityRole={role}
      accessibilityLabel={said}
      accessibilityHint={hint}
      accessibilityState={role === "radio" ? { checked: on, selected: on, disabled } : { selected: on }}
      disabled={disabled}
      onPressIn={() => {
        if (on) return;
        haptic.press();
        // its release pops: the engine readied now, as the finger lands (plan 437 §11)
        readyHaptic("pop");
        if (reduced) return;
        down.current = true;
        scale.value = withTiming(0.94, SQUISH);
      }}
      onPressOut={release}
      onPress={() => {
        if (on) return;
        release();
        haptic.pop();
        onChoose();
      }}
      style={styles.target}
    >
      {({ pressed }) => {
        const words = (
          <Text numberOfLines={1} style={[type.subhead, styles.text, { color: on ? p.accent : p.ink2 }, on && styles.on]}>
            {tab.label}
            {tab.count > 0 && <Text style={styles.count}>{`  ${formatNumber(tab.count)}`}</Text>}
          </Text>
        );
        return (
          // plan 454: on the cards' canvas a pressed pill's fill steps down and its words stay whole (dimmed, they fell
          // under AA there: Codex's critique, 5)
          <Animated.View style={[{ opacity: pressed && !on && !cards ? 0.7 : 1 }, squished]}>
            {on && GLASS ? (
              <GlassView glassEffectStyle="regular" tintColor={p.pill} style={styles.pill}>
                {words}
              </GlassView>
            ) : (
              <View style={[styles.pill, { backgroundColor: on ? p.pill : cards ? (pressed ? p.fill : p.card) : p.fill }]}>{words}</View>
            )}
          </Animated.View>
        );
      }}
    </Pressable>
  );
}

/** iOS 26's glass, once: false on Android and on older iOS, where the chosen pill keeps its flat tint */
const GLASS = Platform.OS === "ios" && isLiquidGlassAvailable();

const styles = StyleSheet.create({
  bar: { paddingBottom: 2 },
  row: { gap: 8, paddingHorizontal: metrics.gutter },
  target: { minHeight: 44, paddingVertical: 6, justifyContent: "center" },
  // grows with large text rather than clipping it
  pill: { minHeight: 32, borderRadius: 16, paddingHorizontal: 13, paddingVertical: 4, justifyContent: "center" },
  text: { fontWeight: "500" },
  on: { fontWeight: "600" },
  count: { fontWeight: "400" },
});
