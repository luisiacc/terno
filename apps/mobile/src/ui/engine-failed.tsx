import { t } from "@terno/i18n";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { usePalette } from "../theme";

/**
 * In place of the tabs when the engine didn't open (plan 376 §4): what happened in one sentence, and Try Again, which
 * opens it again on a new connection. Nothing else on the phone works without it, so no tab shows a half-empty screen.
 */
export function EngineFailed({ onRetry }: { onRetry: () => void }) {
  const p = usePalette();
  return (
    <View style={[styles.box, { backgroundColor: p.bg }]}>
      <Text accessibilityRole="alert" style={[styles.text, { color: p.ink2 }]}>{t("mobile.engine.failed")}</Text>
      <Pressable
        accessibilityRole="button"
        onPress={onRetry}
        hitSlop={6}
        style={({ pressed }) => [styles.pill, { borderColor: p.hair, backgroundColor: pressed ? p.fill : "transparent" }]}
      >
        <Text style={[styles.pillText, { color: p.ink }]}>{t("app.tryAgain")}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 32, gap: 18 },
  text: { fontSize: 17, lineHeight: 22, textAlign: "center" },
  pill: { minHeight: 32, paddingHorizontal: 13, justifyContent: "center", borderRadius: 16, borderWidth: StyleSheet.hairlineWidth },
  pillText: { fontSize: 14, lineHeight: 18 },
});
