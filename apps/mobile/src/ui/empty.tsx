import { ScrollView, StyleSheet, Text } from "react-native";
import { usePalette } from "../theme";

/** A quiet empty screen under a large title: one sentence, centered in the space left. */
export function Empty({ text }: { text: string }) {
  const p = usePalette();
  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" style={{ backgroundColor: p.bg }} contentContainerStyle={styles.box}>
      <Text style={[styles.text, { color: p.ink2 }]}>{text}</Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  box: { flexGrow: 1, alignItems: "center", justifyContent: "center", padding: 32 },
  text: { fontSize: 17, lineHeight: 22, textAlign: "center" },
});
