import { useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { haptic, readyHaptic } from "../lib/haptics";
import { KEY } from "../theme";
import { useReduceMotion } from "./reduce-motion";
import { type } from "./type";

/** how far the key stands off its base, and how far it sinks under a finger */
const LIP = 5;
const SINK = 4;
const DOWN = { duration: 70, easing: Easing.out(Easing.quad) } as const;
const UP = { duration: 100, easing: Easing.bezier(0.34, 1.56, 0.64, 1) } as const;

/**
 * Plan 386: the page's one filled action (the intro's Continue). A key in Terno's blue (the owner: "the buttons look kind
 * of flat … lets make that more fun"): lit from above, standing on a deeper base, it sinks under the finger and springs
 * back, felt as it acts. The same in light and dark, as the brand's blue is.
 */
export function PrimaryButton({ label, a11y, onPress, busy = false, disabled = false, grows }: { label: string; /** its name to VoiceOver, where the label alone says too little */ a11y?: string; onPress: () => void; busy?: boolean; disabled?: boolean; /** how far the label grows with the system's text; none: all the way */ grows?: number }) {
  const reduced = useReduceMotion();
  const sunk = useSharedValue(0);
  const [held, setHeld] = useState(false);
  const face = useAnimatedStyle(() => ({ transform: [{ translateY: sunk.value }] }));
  const to = (down: boolean) => {
    setHeld(down);
    if (!reduced) sunk.value = withTiming(down ? SINK : 0, down ? DOWN : UP);
  };
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={a11y ?? label}
      accessibilityState={{ disabled: disabled || busy, busy }}
      disabled={disabled || busy}
      onPressIn={() => {
        // felt as it acts, not as it lands: a finger here may be starting a scroll (Codex's review)
        readyHaptic("pop");
        to(true);
      }}
      onPressOut={() => to(false)}
      onPress={() => {
        // held as it was turned off: React Native still says it was pressed (Codex's review)
        if (disabled || busy) return;
        haptic.pop();
        onPress();
      }}
      style={[styles.key, disabled && styles.dim]}
    >
      <View style={styles.base} />
      <Animated.View style={[styles.face, face, held && reduced && styles.held]}>
        {busy ? <ActivityIndicator color={KEY.ink} /> : <Text maxFontSizeMultiplier={grows} style={[type.headline, styles.label]}>{label}</Text>}
      </Animated.View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  key: { paddingBottom: LIP },
  // as low as the face sinks, so none of it shows over the face
  base: { position: "absolute", top: LIP, left: 0, right: 0, bottom: 0, borderRadius: 26, backgroundColor: KEY.base, boxShadow: `0 10px 22px ${KEY.glow}` },
  face: { minHeight: 52, borderRadius: 26, paddingHorizontal: 20, paddingVertical: 8, alignItems: "center", justifyContent: "center", backgroundColor: KEY.bottom, backgroundImage: `linear-gradient(180deg, ${KEY.top} 0%, ${KEY.bottom} 100%)`, boxShadow: `inset 0 1.5px 0 ${KEY.light}` },
  held: { opacity: 0.85 },
  label: { fontFamily: KEY.font, fontSize: 18, fontWeight: "700", letterSpacing: 0, textAlign: "center", color: KEY.ink },
  dim: { opacity: 0.6 },
});
