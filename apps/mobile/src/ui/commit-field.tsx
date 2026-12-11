import { useEffect, useState } from "react";
import { StyleSheet } from "react-native";
import { FieldRow } from "./field-row";
import { Row } from "./grouped";
import { snack } from "./snack-store";

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * A field saved when you're done with it (Done, or leaving it), not on every key; unchanged, nothing is asked. A refusal
 * keeps what you typed, with why under it; an empty one that must have words says so instead of saving.
 */
export function CommitField({ first, initial, save, label, empty, said, multiline = false, maxLength, placeholder }: { first: boolean; initial: string; save: (value: string) => Promise<unknown>; label: string; empty?: string; said?: (value: string) => string; multiline?: boolean; maxLength?: number; placeholder?: string }) {
  const [value, setValue] = useState(initial);
  const [saved, setSaved] = useState(initial);
  const [problem, setProblem] = useState<string | null>(null);
  // changed elsewhere while untouched here: the field follows
  useEffect(() => {
    setValue((v) => (v === saved ? initial : v));
    setSaved(initial);
    // only the saved value from outside
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [initial]);
  const commit = () => {
    const next = value.trim();
    if (next === saved.trim()) return setProblem(null);
    if (!next && empty) return setProblem(empty);
    void save(next).then(
      () => {
        setProblem(null);
        setSaved(next);
        if (said) snack.show(said(next));
      },
      (e: unknown) => setProblem(errorText(e)),
    );
  };
  return (
    <>
      <FieldRow
        first={first}
        value={value}
        onChangeText={setValue}
        onEndEditing={commit}
        onSubmitEditing={multiline ? undefined : commit}
        returnKeyType={multiline ? "default" : "done"}
        multiline={multiline}
        maxLength={maxLength}
        placeholder={placeholder}
        accessibilityLabel={label}
        accessibilityHint={problem ?? undefined}
        style={multiline ? styles.multiline : undefined}
      />
      {problem && <Row first={false} label={problem} tone="danger" />}
    </>
  );
}

const styles = StyleSheet.create({ multiline: { minHeight: 96, textAlignVertical: "top" } });
