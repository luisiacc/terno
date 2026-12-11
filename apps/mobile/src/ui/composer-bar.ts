/**
 * The composer's bar (plan 400, Astra's review 16): Close, the title centred on the sheet, then its tools and Send. Write
 * and Attach share a capsule where the title keeps its room; on a narrow phone (375 pt left the title 79) they go under
 * More, a round button like Attach alone. Without Write, Attach stays: More would save it nothing.
 */
export type ComposerTools = "pair" | "more" | "attach";

/** the bar's side margin, a round button, the gap between them, Write's pair and the title's breath beyond them */
const MARGIN = 16;
const ROUND = 40;
const GAP = 10;
const PAIR = 76;
const BREATH = 6;
/** the least the title is given: "New Message", "Mensaje nuevo" at the headline's size */
export const TITLE_MIN = 120;

/** how far the title keeps from each side: clear of Close on one, of the tools and Send on the other */
export const titleInset = (tools: ComposerTools): number => MARGIN + (tools === "pair" ? PAIR : ROUND) + GAP + ROUND + BREATH;

export function composerTools(width: number, offered: boolean): ComposerTools {
  if (!offered) return "attach";
  return width - 2 * titleInset("pair") >= TITLE_MIN ? "pair" : "more";
}
