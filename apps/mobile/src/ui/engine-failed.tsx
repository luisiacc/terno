import { t } from "@terno/i18n";
import { StyleSheet, Text, View } from "react-native";
import { usePalette } from "../theme";
import { Pill } from "./kit";

/**
 * In place of the tabs when the engine didn't open (plan 376 §4): what happened in one sentence, and Try Again, which
 * opens it again on a new connection. Nothing else on the phone works without it, so no tab shows a half-empty screen.
 */
export function EngineFailed({ onRetry }: { onRetry: () => void }) {
  const p = usePalette();
  return (
    <View style={[styles.box, { backgroundColor: p.bg }]}>
      <Text accessibilityRole="alert" style={[styles.text, { color: p.ink2 }]}>{t("mobile.engine.failed")}</Text>
      <Pill label={t("app.tryAgain")} onPress={onRetry} />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 32, gap: 18 },
  text: { fontSize: 17, lineHeight: 22, textAlign: "center" },
});
