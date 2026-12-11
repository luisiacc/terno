import { useRef, useState } from "react";
import { StyleSheet, Text, TextInput, View, type TextInputProps } from "react-native";
import { SAVED_IDLE, savedAnswered, savedEnd, savedShown, savedTyped, type SavedState } from "../lib/saved-field";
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
 * Plan 383 §3: a labelled field whose text is saved when it's done (Return, or leaving it), never per keystroke, and only
 * when something was typed (`lib/saved-field`). What's typed stays while it's typed and saved; `save` says whether it
 * went in (a refusal keeps it, to try again, and the caller says why). A value changed elsewhere shows unless something
 * is being typed over it.
 */
export function SavedField({ first, label, value, save, hint, ...props }: Omit<TextInputProps, "value" | "onChangeText" | "onEndEditing"> & { first: boolean; label: string; value: string; save: (text: string) => Promise<boolean>; hint?: string }) {
  // the state as the last event left it: a save's answer reads it when it comes, not as this render saw it
  const now = useRef<SavedState>(SAVED_IDLE);
  const [state, setState] = useState<SavedState>(SAVED_IDLE);
  const go = (next: SavedState) => {
    now.current = next;
    setState(next);
  };
  const done = () => {
    const r = savedEnd(now.current, value);
    go(r.state);
    if (!r.save) return;
    const { id, text } = r.save;
    void save(text).then(
      (ok) => go(savedAnswered(now.current, id, ok)),
      () => go(savedAnswered(now.current, id, false)),
    );
  };
  return (
    <FieldRow
      first={first}
      label={label}
      value={savedShown(state, value)}
      accessibilityHint={hint}
      onChangeText={(next) => go(savedTyped(now.current, next))}
      onEndEditing={done}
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
