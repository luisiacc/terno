/** A soft light's strength from its middle (0) to its reach (1), as gradient stops: eased, so no ring shows where it ends */
export const FALLOFF = [[0, 1], [0.25, 0.78], [0.5, 0.4], [0.75, 0.12], [1, 0]] as const;

/** the strength at `d` of the reach, as the gradient draws it (straight between the stops) */
export function falloff(d: number): number {
  const i = FALLOFF.findIndex(([at]) => d <= at);
  if (i < 0) return 0;
  if (i === 0) return 1;
  const [[a, from], [b, to]] = [FALLOFF[i - 1]!, FALLOFF[i]!];
  return from + ((to - from) * (d - a)) / (b - a);
}

/** how warm the field is for this many late things: none at 0, plain to see at 1, full from 4 */
export const warmthOf = (late: number): number => (late <= 0 ? 0 : Math.min(1, 0.4 + (late - 1) * 0.2));

/** what the field last showed: how many were late (null: no answer yet), and in which space */
export interface Lit {
  late: number | null;
  space: string;
}

/** whether the warm light eases to `now`: only a change in one space, between two answers */
export const warms = (was: Lit | null, now: Lit): boolean => was !== null && was.space === now.space && was.late !== null && now.late !== null && was.late !== now.late;

/** the points under a flat bar the light comes in over (Android, iOS before its glass) */
export const FLAT_BAR_FADE = 96;
