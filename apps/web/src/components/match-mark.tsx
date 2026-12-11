import { matchParts, type MatchNeedle, type MatchPart } from "@terno/core";
import { cn } from "@terno/ui/lib/utils";

/**
 * Plan 158: why a result is here. Weight as well as the tint (the tint alone would be color alone); on the cursor and
 * on a checked row, the row's own ink on a lighter tint (contrast.ts holds it).
 */
const MARK = "rounded-xs bg-star/25 px-px font-semibold text-foreground group-data-opened/row:bg-star/14 group-data-opened/row:text-row-selected-foreground group-data-checked/row:bg-star/14 group-data-checked/row:text-row-selected-foreground";

type Split = MatchPart & { group?: string; first?: boolean };

/** A text with its matches marked; `body` marks count as the reader's (its next and previous step through them). */
export function Marked({ text, needles, parts = needles ? matchParts(text, needles) : null, testId = "row-match", body = false, className }: { text: string; needles: readonly MatchNeedle[] | undefined; /** already found (a body's, under its budget) */ parts?: readonly MatchPart[] | null; testId?: string; body?: boolean; /** where it sits: a deeper fill's lighter wash (plan 331, the palette's chosen row) */ className?: string }) {
  if (!parts) return text;
  // (a body's match split across pieces, plan 394: its first piece counts, the rest follow its group, as an HTML mail's)
  return parts.map((p, i) => (p.hit ? <mark key={i} data-testid={testId} data-reader-match={(body && (p as Split).first !== false) || undefined} data-reader-part={(body && (p as Split).first === false) || undefined} data-reader-group={body ? (p as Split).group : undefined} className={cn(MARK, body && "data-reader-current:outline-[1.5px] data-reader-current:outline-star", className)}>{p.text}</mark> : p.text));
}
