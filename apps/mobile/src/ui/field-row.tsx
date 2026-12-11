import { useState } from "react";
import { StyleSheet, Text, TextInput, View, type TextInputProps } from "react-native";
import { usePalette } from "../theme";
import { type } from "./type";

/**
 * A text field as a row of the inset grouped list (plan 380 §3): the row's height and inset, its hairline under the text
 * like the rows', the placeholder in the tertiary ink. `code`: a one-time code, large and in even figures. `label`
 * (plan 383): its name at the start, as iOS's Settings has it, so a filled field still says what it is.
 */
export function FieldRow({ first, code = false, label, style, ...props }: TextInputProps & { first: boolean; code?: boolean; label?: string }) {
  const p = usePalette();
  return (
    <View style={[styles.row, label ? styles.labelled : null]}>
      {!first && <View style={[styles.hair, { backgroundColor: p.hair }]} />}
      {label ? (
        <Text style={[type.body, styles.label, { color: p.ink }]} importantForAccessibility="no" accessibilityElementsHidden>
          {label}
        </Text>
      ) : null}
      <TextInput placeholderTextColor={p.ink3} selectionColor={p.tab} accessibilityLabel={label} {...props} style={[code ? styles.code : type.body, styles.input, label ? styles.grow : null, { color: label ? p.ink2 : p.ink }, style]} />
    </View>
  );
}

/**
 * Plan 383 §3: a labelled field whose text is saved when it's done (Return, or leaving it), never per keystroke. What's
 * typed stays while it's typed; `save` says whether it went in (a refusal puts back the value, and the caller says why).
 * A value changed elsewhere shows unless something is being typed over it.
 */
export function SavedField({ first, label, value, save, hint, ...props }: Omit<TextInputProps, "value" | "onChangeText" | "onEndEditing"> & { first: boolean; label: string; value: string; save: (text: string) => Promise<boolean>; hint?: string }) {
  const [text, setText] = useState(value);
  const [typing, setTyping] = useState(false);
  const shown = typing ? text : value;
  // what was typed stays shown while it's saved; then the value as it now is
  const done = async () => {
    if (text !== value && !(await save(text))) setText(value);
    setTyping(false);
  };
  return (
    <FieldRow
      first={first}
      label={label}
      value={shown}
      accessibilityHint={hint}
      onChangeText={(next) => {
        setTyping(true);
        setText(next);
      }}
      onFocus={() => setText(value)}
      onEndEditing={() => void done()}
      returnKeyType="done"
      {...props}
    />
  );
}

const styles = StyleSheet.create({
  row: { minHeight: 52, justifyContent: "center", paddingHorizontal: 16 },
  labelled: { flexDirection: "row", alignItems: "center", gap: 12 },
  hair: { position: "absolute", top: 0, left: 16, right: 0, height: StyleSheet.hairlineWidth },
  label: { minWidth: 96 },
  input: { paddingVertical: 12 },
  grow: { flex: 1, textAlign: "right" },
  code: { fontSize: 28, lineHeight: 34, fontWeight: "600", letterSpacing: 6, fontVariant: ["tabular-nums"], textAlign: "center" },
});
