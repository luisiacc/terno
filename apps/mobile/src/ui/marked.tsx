import { matchParts, type MatchNeedle, type MatchPart } from "@terno/core";
import type { ReactNode } from "react";
import { Text, type TextStyle } from "react-native";
import type { Palette } from "../theme";

/** the mark's look: the star's warm tint under the ink at semibold, so it isn't told by colour alone */
export const markStyle = (p: Palette): TextStyle => ({ backgroundColor: p.mark, color: p.ink, fontWeight: "600" });

/**
 * Plan 428 (the desktop's plan 158): a text with a search's words marked, for inside the row's own `Text`. No needles, or
 * none found: the text itself, as it was.
 */
export function marked(text: string, needles: readonly MatchNeedle[] | undefined, style: TextStyle): ReactNode {
  return markedParts(text, needles?.length ? matchParts(text, needles) : null, style);
}

/** A text already cut at its marks (the sender's, plan 428); none: the text itself. */
export function markedParts(text: string, parts: readonly MatchPart[] | null, style: TextStyle): ReactNode {
  if (!parts) return text;
  return parts.map((part, i) =>
    part.hit ? (
      <Text key={i} style={style}>
        {part.text}
      </Text>
    ) : (
      part.text
    ),
  );
}
