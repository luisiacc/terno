import { T_OUTLINE } from "@terno/ui/brand/dawn";

/** Plan 541: the opening's doorway, the T of Terno's mark cut out of a cover and grown until the window is through it. */

/** The T, `k` px to a unit of the mark, its crossing point at `x`, `y`. The same commands at every size, so a path animates. */
function letter(x: number, y: number, k: number): string {
  const { bar, stem, radius, cross } = T_OUTLINE;
  const at = (ux: number, uy: number) => `${(x + (ux - cross.x) * k).toFixed(2)} ${(y + (uy - cross.y) * k).toFixed(2)}`;
  const r = (radius * k).toFixed(2);
  const [left, right] = [bar.left + radius, bar.right - radius];
  return `M${at(left, bar.top)}L${at(right, bar.top)}A${r} ${r} 0 0 1 ${at(right, bar.bottom)}L${at(stem.right, bar.bottom)}L${at(stem.right, stem.bottom - radius)}A${r} ${r} 0 0 1 ${at(stem.left, stem.bottom - radius)}L${at(stem.left, bar.bottom)}L${at(left, bar.bottom)}A${r} ${r} 0 0 1 ${at(left, bar.top)}Z`;
}

/** Where the T of a mark `size` px wide, centred in the window, crosses; and how big it grows for the window to be inside it. */
export function doorway(window: { width: number; height: number }, size: number) {
  const { bar, cross, centre, side } = T_OUTLINE;
  const from = size / side;
  const x = window.width / 2;
  const y = window.height / 2 + (cross.y - centre.y) * from;
  // the lower corners end inside the stem, the upper ones inside where it meets the bar: half of either's thickness, in both directions
  const half = (bar.bottom - bar.top) / 2;
  const to = (Math.max(x, y) / half) * 1.05;
  return { x, y, from, to };
}

/**
 * The cover's clip, `steps` frames of the T growing: evenly in ratio, not in size, so it comes at the eye steadily, a little
 * slower at first.
 */
export function doorwayFrames(window: { width: number; height: number }, size: number, steps = 24): string[] {
  const { x, y, from, to } = doorway(window, size);
  const { width: w, height: h } = window;
  return Array.from({ length: steps + 1 }, (_, i) => `path(evenodd, "M0 0L${w} 0L${w} ${h}L0 ${h}Z${letter(x, y, from * (to / from) ** ((i / steps) ** 1.5))}")`);
}
