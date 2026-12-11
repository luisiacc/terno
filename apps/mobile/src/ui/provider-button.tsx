import { GOOGLE_MARK, MICROSOFT_MARK, type ProviderMarkShape } from "@terno/ui/brand/shapes";
import { t } from "@terno/i18n";
import type { ReactNode } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import Svg, { Path } from "react-native-svg";
import type { ConnectMethod } from "../lib/sign-in";
import { usePalette } from "../theme";
import { ripple, showsPressed } from "./kit";

const MARKS: Record<ConnectMethod, { mark: ProviderMarkShape; size: number; label: () => string }> = {
  google: { mark: GOOGLE_MARK, size: 20, label: () => t("account.continueGoogle") },
  microsoft: { mark: MICROSOFT_MARK, size: 18, label: () => t("account.continueMicrosoft") },
};

/** The provider's own mark, in its colors in light and dark (plan 276): decorative, the button says the name */
function ProviderMark({ mark, size }: { mark: ProviderMarkShape; size: number }) {
  return (
    <Svg width={size} height={size} viewBox={mark.viewBox} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {mark.shapes.map((s) => (
        <Path key={s.fill} d={s.d} fill={s.fill} />
      ))}
    </Svg>
  );
}

/**
 * Plan 379 §2 (design 12): "Continue with Google / Microsoft", the desktop's Social Button on the phone: a 52 pt capsule on
 * the cell's color with a hairline, the mark, the name. While its sign-in runs the mark gives way to the spinner and
 * the label stays; every button is disabled while any runs.
 */
export function ProviderButton({ method, onPress, busy, disabled }: { method: ConnectMethod; onPress: () => void; busy: boolean; disabled: boolean }) {
  const m = MARKS[method];
  return <ConnectButton lead={<ProviderMark mark={m.mark} size={m.size} />} label={m.label()} onPress={onPress} busy={busy} disabled={disabled} />;
}

function ConnectButton({ lead, label, onPress, busy, disabled }: { lead: ReactNode; label: string; onPress: () => void; busy: boolean; disabled: boolean }) {
  const p = usePalette();
  return (
    <Pressable
      {...ripple(p)}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled, busy }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.button, { backgroundColor: showsPressed(pressed) ? p.fill : p.cell, borderColor: p.hair }, disabled && !busy && styles.dim]}
    >
      <View style={styles.mark}>{busy ? <ActivityIndicator /> : lead}</View>
      <Text style={[styles.label, { color: p.ink }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 10, minHeight: 52, borderRadius: 26, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 20 },
  mark: { width: 20, height: 20, alignItems: "center", justifyContent: "center" },
  label: { fontSize: 17, fontWeight: "600", letterSpacing: -0.43 },
  dim: { opacity: 0.5 },
});
