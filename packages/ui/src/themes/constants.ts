/** What the registry derives with and contrast.ts checks with: on its own, so neither loads the other (plan 584) */

export const CAT_NAMES = ["rose", "amber", "lime", "emerald", "cyan", "brown", "violet", "slate"] as const;

/** The text tokens drawn on a translucent menu. */
export const GLASS_TEXT = ["popover-foreground", "muted-foreground", "destructive"] as const;
/** Worst-case backdrops behind a translucent menu: anything may be under it (HTML mail, images). */
export const GLASS_BACKDROPS = ["0 0 0", "1 0 0"] as const;

/** the filled field's wash of ink (plan 118), the same in every palette (the owner's decision in plan 160) */
export const FIELD_WASH = 0.07;
/**
 * Plan 160's floors for boundaries that repeat a cue shown another way (contrast.ts BOUNDARY_STEPS): a tint (a
 * selection) and a hairline (a composer's ring and dividers). A field and the segmented control drawn in it are held at
 * contrast.ts FIELD_FLOOR instead (the owner's decision)
 */
export const TINT_FLOOR = 1.35;
export const HAIRLINE_FLOOR = 1.5;
