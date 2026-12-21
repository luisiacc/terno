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
