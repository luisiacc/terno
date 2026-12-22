import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { usePalette, type Palette } from "../theme";
import { Icon, type IconName } from "./icon";
import { rippleFor, type RippleShape } from "./press";

/** Android's ripple for a Pressable (plan 384 §4, `rippleFor`): spread it on, `{...ripple(p)}`; nothing on iOS */
export const ripple = (p: Pick<Palette, "hair">, shape?: RippleShape) => rippleFor(Platform.OS, p.hair, shape);

/** A pressed fill or fade is iOS's feedback; on Android the ripple is, so a control doesn't show both (plan 384 §4) */
export const showsPressed = (pressed: boolean): boolean => pressed && Platform.OS === "ios";

/**
 * Plan 397 §1: the phone's small controls, drawn once. `Pill` is the quiet outlined pill (What matters' Earlier, Try
 * Again); `filled` is the tinted one (a reader's answer, Go to Inbox); `strong`, the one of two that acts (plan 540). `Loading` is the system's spinner in the middle
 * of a screen, named for VoiceOver, on the page's ground (`ground`: a list's own, plan 454).
 */
export function Pill({ label, icon, onPress, filled = false, strong = false, expanded, disabled = false }: { label: string; icon?: IconName; onPress: () => void; filled?: boolean; strong?: boolean; expanded?: boolean; disabled?: boolean }) {
  const p = usePalette();
  const ink = strong ? p.onAccent : filled ? p.accent : expanded ? p.ink : p.ink2;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ ...(expanded === undefined ? {} : { expanded }), disabled }}
      disabled={disabled}
      onPress={onPress}
      hitSlop={6}
      {...ripple(p)}
      style={({ pressed }) => [
        filled ? styles.filled : styles.pill,
        filled ? { backgroundColor: showsPressed(pressed) ? p.hair : p.fill } : strong ? { borderColor: p.accent, backgroundColor: p.accent, opacity: showsPressed(pressed) ? 0.6 : 1 } : { borderColor: p.hair, backgroundColor: showsPressed(pressed) ? p.fill : "transparent" },
        disabled && styles.disabled,
      ]}
    >
      {icon && <Icon name={icon} size={filled ? 16 : 12} color={ink} />}
      <Text style={[filled ? styles.filledText : styles.text, { color: ink }]}>{label}</Text>
    </Pressable>
  );
}

export function Loading({ label, ground }: { label: string; ground?: string }) {
  const p = usePalette();
  return (
    <View style={[styles.wait, { backgroundColor: ground ?? p.bg }]}>
      <ActivityIndicator accessibilityLabel={label} />
    </View>
  );
}

const styles = StyleSheet.create({
  pill: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 32, paddingHorizontal: 13, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth },
  text: { fontSize: 14, lineHeight: 18 },
  filled: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 44, paddingHorizontal: 20, borderRadius: 22 },
  filledText: { fontSize: 17, fontWeight: "500" },
  disabled: { opacity: 0.5 },
  wait: { flex: 1, alignItems: "center", justifyContent: "center" },
});
