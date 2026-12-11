import { StyleSheet, TextInput, View, type TextInputProps } from "react-native";
import { usePalette } from "../theme";
import { type } from "./type";

/**
 * A text field as a row of the inset grouped list (plan 380 §3): the row's height and inset, its hairline under the text
 * like the rows', the placeholder in the tertiary ink. `code`: a one-time code, large and in even figures.
 */
export function FieldRow({ first, code = false, style, ...props }: TextInputProps & { first: boolean; code?: boolean }) {
  const p = usePalette();
  return (
    <View style={styles.row}>
      {!first && <View style={[styles.hair, { backgroundColor: p.hair }]} />}
      <TextInput placeholderTextColor={p.ink3} selectionColor={p.tab} {...props} style={[code ? styles.code : type.body, styles.input, { color: p.ink }, style]} />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: 52, justifyContent: "center", paddingHorizontal: 16 },
  hair: { position: "absolute", top: 0, left: 16, right: 0, height: StyleSheet.hairlineWidth },
  input: { paddingVertical: 12 },
  code: { fontSize: 28, lineHeight: 34, fontWeight: "600", letterSpacing: 6, fontVariant: ["tabular-nums"], textAlign: "center" },
});
