import { useMemo } from "react";
import { Text, type StyleProp, type TextStyle } from "react-native";
import { wordEnds } from "../lib/reel";
import { usePalette } from "../theme";

/**
 * A sample's words, `words` of them written (plans 463, 497): the newest a step fainter, and those still to come in clear
 * ink, so the text has its final layout from the first word and nothing under it moves. Read whole by a screen reader.
 */
export function WrittenWords({ text, words, style }: { text: string; words: number; style?: StyleProp<TextStyle> }) {
  const p = usePalette();
  const ends = useMemo(() => wordEnds(text), [text]);
  const done = words >= ends.length;
  const newest = done ? text.length : (ends[words - 1] ?? 0);
  const settled = done ? text.length : (ends[words - 2] ?? 0);
  return (
    <Text accessibilityLabel={text} style={style}>
      {text.slice(0, settled)}
      {newest > settled ? <Text style={{ color: p.ink3 }}>{text.slice(settled, newest)}</Text> : null}
      <Text style={{ color: "transparent" }}>{text.slice(newest)}</Text>
    </Text>
  );
}
