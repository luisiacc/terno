import { t } from "@terno/i18n";
import { StyleSheet, Text, View } from "react-native";
import { usePalette } from "../theme";
import { Empty } from "./empty";
import { Pill } from "./kit";
import { type } from "./type";

/**
 * What failed, in words, with Retry (plan 400, Astra's review 12, 21): below a list's rows, as its empty state (`list`)
 * when there are none, or as a screen's (`screen`, before it has anything), so a failure is never a sentence with nothing
 * to do.
 */
export function FailedLine({ text, onRetry, where = "below" }: { text: string; onRetry: () => void; where?: "below" | "list" | "screen" }) {
  const p = usePalette();
  const retry = <Pill label={t("common.retry")} onPress={onRetry} />;
  if (where !== "below")
    return (
      <Empty inList={where === "list"} text={text}>
        <View style={styles.under}>{retry}</View>
      </Empty>
    );
  return (
    <View style={styles.failed}>
      <Text style={[type.footnote, styles.text, { color: p.ink2 }]}>{text}</Text>
      {retry}
    </View>
  );
}

const styles = StyleSheet.create({
  under: { marginTop: 14 },
  failed: { alignItems: "center", gap: 10, paddingVertical: 24, paddingHorizontal: 20 },
  text: { textAlign: "center" },
});
