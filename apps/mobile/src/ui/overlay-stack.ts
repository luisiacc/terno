/**
 * Plan 400, Astra's UI review 17: the overlays at the foot, stacked by their measured heights, bottom up: the snack, then
 * Undo Send's pill above it. A snack of two lines, or in larger text, lifts the pill by what it really takes, never a fixed
 * 60 pt that let them overlap. Each view measures itself into this store (`onLayout`) and reads its place from `offsets`.
 */

/**
 * the stack, bottom up. `foot`: a page's own field over the tab bar (Ask's question, plan 431), measured above the bar
 * while the page is shown; it isn't drawn by the overlays, only lifts them.
 */
export const LAYERS = ["foot", "snack", "held"] as const;
export type Layer = (typeof LAYERS)[number];
export type Heights = Readonly<Partial<Record<Layer, number>>>;

/** between one overlay and the next */
export const GAP = 12;

/** how far each layer sits above the stack's foot: the heights of those shown under it, each with its gap */
export function offsets(heights: Heights): Record<Layer, number> {
  const out = {} as Record<Layer, number>;
  let at = 0;
  for (const layer of LAYERS) {
    out[layer] = at;
    const h = heights[layer] ?? 0;
    if (h > 0) at += h + GAP;
  }
  return out;
}

/**
 * Whether the tab bar is in sight under the overlays: on the tabs' screens, never under a page over them (Settings,
 * Show Setup Again, Welcome, the composer), whose foot is the screen's own. A screen that puts the tab bar away (the
 * reader) puts its own bar in its place, so the room stays for that (`useHidesTabBar`).
 */
export function tabFootInSight(top: string | undefined, composing: boolean): boolean {
  return top === "(tabs)" && !composing;
}

let heights: Heights = {};
const listeners = new Set<() => void>();

export const overlayStack = {
  /** a layer's height as laid out; 0 when it's gone */
  measure(layer: Layer, height: number): void {
    // a sub-point change (a layout's rounding) moves nothing
    if (Math.abs((heights[layer] ?? 0) - height) < 0.5) return;
    heights = { ...heights, [layer]: height };
    for (const l of listeners) l();
  },
  heights: (): Heights => heights,
  subscribe(l: () => void): () => void {
    listeners.add(l);
    return () => listeners.delete(l);
  },
};
