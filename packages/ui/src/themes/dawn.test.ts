import { expect, test } from "vitest";
import { contrast, mixOklab, parseColor } from "./color";
import { DAWN, DAWN_LEFT } from "./dawn";
import { THEMES } from "./registry";

/** the dawn's color at a point of the window (0–1 across and down) */
function dawnAt(dawn: string, x: number, y: number) {
  const [, rx, ry, cx, cy] = /\((\d+)% (\d+)% at (-?\d+)% (-?\d+)%/.exec(dawn)!.map(Number);
  const at = 100 * Math.hypot((x * 100 - cx!) / rx!, (y * 100 - cy!) / ry!);
  const stops = [...dawn.matchAll(/(#\w{6}) (\d+)%/g)].map(([, color, offset]) => ({ color: parseColor(color!), offset: Number(offset) }));
  const [a, b] = stops.slice(stops.findIndex((s) => s.offset >= at) - 1) as [(typeof stops)[0], (typeof stops)[0]];
  return mixOklab(a.color, b.color, (at - a.offset) / (b.offset - a.offset));
}

// plan 541: Windows draws its caption buttons over setup's opening, in the theme's text and with nothing behind them. It plays
// on a new install, which is in Atelier's own colors (plan 358)
test.each(["atelier-light", "atelier-dark"])("Windows' caption buttons are seen on the opening in %s", (id) => {
  const ink = parseColor(THEMES.find((t) => t.id === id)!.tokens.foreground);
  const worst = (dawn: string) => Math.min(...[0.9, 0.95, 0.99].map((x) => contrast(ink, dawnAt(dawn, x, 0.02))));
  expect(worst(DAWN_LEFT)).toBeGreaterThanOrEqual(2.5);
  // the light corner is what hides them in the dark one
  if (id === "atelier-dark") expect(worst(DAWN)).toBeLessThan(1.5);
});
