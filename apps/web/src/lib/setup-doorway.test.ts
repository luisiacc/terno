import { expect, test } from "vitest";
import { doorway, doorwayFrames } from "./setup-doorway";

/** Plan 541: the T that setup's opening cuts in its cover. Whether it covers a corner is the T's own geometry, in px. */
const inside = (window: { width: number; height: number }, k: number, x: number, y: number) => {
  const at = doorway(window, 111);
  const [dx, dy] = [(x - at.x) / k, (y - at.y) / k];
  const bar = Math.abs(dy) <= 6 && Math.abs(dx) <= 26;
  const stem = Math.abs(dx) <= 6 && dy >= -6 && dy <= 34;
  return bar || stem;
};

test("it starts as the mark's own T, in the middle of the window, and ends with every corner through it, whatever the window's shape", () => {
  for (const window of [{ width: 1440, height: 900 }, { width: 980, height: 600 }, { width: 3440, height: 1300 }, { width: 700, height: 1400 }]) {
    const { from, to, x } = doorway(window, 111);
    expect(from).toBeCloseTo(111 / 72);
    expect(x).toBe(window.width / 2);
    const corners = [[0, 0], [window.width, 0], [0, window.height], [window.width, window.height]] as const;
    for (const [cx, cy] of corners) {
      expect(inside(window, from, cx, cy)).toBe(false);
      expect(inside(window, to, cx, cy), `${window.width}×${window.height}: ${cx},${cy}`).toBe(true);
    }
  }
});

test("its frames are one path at growing sizes: the same commands in each, so the browser has something between two of them", () => {
  const frames = doorwayFrames({ width: 1280, height: 820 }, 111);
  expect(frames).toHaveLength(25);
  expect(new Set(frames.map((f) => f.replace(/-?[\d.]+/g, "").replace(/ +/g, " "))).size).toBe(1);
  expect(frames[0]).toMatch(/^path\(evenodd, "M0 0L1280 0L1280 820L0 820Z/);
});
