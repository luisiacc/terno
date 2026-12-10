import type { ReactNode } from "react";
import { ScrollView, StyleSheet, Text } from "react-native";
import { usePalette } from "../theme";

/** A quiet empty screen under a large title: one sentence, centered in the space left, and what to do next if any. */
export function Empty({ text, children }: { text: string; children?: ReactNode }) {
  const p = usePalette();
  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" style={{ backgroundColor: p.bg }} contentContainerStyle={styles.box}>
      <Text style={[styles.text, { color: p.ink2 }]}>{text}</Text>
      {children}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  box: { flexGrow: 1, alignItems: "center", justifyContent: "center", padding: 32 },
  text: { fontSize: 17, lineHeight: 22, textAlign: "center" },
});
