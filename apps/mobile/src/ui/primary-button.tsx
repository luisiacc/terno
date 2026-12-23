import { ActivityIndicator, Pressable, StyleSheet, Text } from "react-native";
import { usePalette } from "../theme";
import { ripple, showsPressed } from "./kit";

/**
 * Plan 386: the page's one filled action (the intro's Continue), a 52 pt capsule in the accent, as tall as the provider
 * buttons it leads to. Pressed dims it on iOS; Android ripples.
 */
export function PrimaryButton({ label, onPress, busy = false, disabled = false, grows }: { label: string; onPress: () => void; busy?: boolean; disabled?: boolean; /** how far the label grows with the system's text; none: all the way */ grows?: number }) {
  const p = usePalette();
  return (
    <Pressable
      {...ripple(p)}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: disabled || busy, busy }}
      disabled={disabled || busy}
      onPress={onPress}
      style={({ pressed }) => [styles.button, { backgroundColor: p.accent }, (showsPressed(pressed) || disabled) && styles.dim]}
    >
      {busy ? <ActivityIndicator color={p.onAccent} /> : <Text maxFontSizeMultiplier={grows} style={[styles.label, { color: p.onAccent }]}>{label}</Text>}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: { minHeight: 52, borderRadius: 26, paddingHorizontal: 20, paddingVertical: 8, alignItems: "center", justifyContent: "center" },
  label: { fontSize: 17, fontWeight: "600", letterSpacing: -0.43, textAlign: "center" },
  dim: { opacity: 0.6 },
});
