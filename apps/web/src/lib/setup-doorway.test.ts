import { expect, test } from "vitest";
import { doorway, doorwayFrames } from "./setup-doorway";

/** Plan 541: the T that setup's opening cuts in its cover, read back from the path it gives the browser. */
type Point = readonly [number, number];
const WINDOWS = [{ width: 1440, height: 900 }, { width: 980, height: 600 }, { width: 3440, height: 1300 }, { width: 700, height: 1400 }];

/** the T's points in a frame (each command's end; its round ends taken flat), after the cover's own four */
function letter(frame: string): Point[] {
  const [, t] = /^path\(evenodd, "M[^Z]*Z(M[^Z]*)Z"\)$/.exec(frame)!;
  return [...t!.matchAll(/[MLA]([^MLA]*)/g)].map(([, args]) => args!.trim().split(" ").map(Number).slice(-2) as unknown as Point);
}
function within(points: Point[], [x, y]: Point): boolean {
  let inside = false;
  points.forEach(([ax, ay], i) => {
    const [bx, by] = points[(i + 1) % points.length]!;
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
  });
  return inside;
}
const span = (points: Point[], axis: 0 | 1) => Math.max(...points.map((p) => p[axis])) - Math.min(...points.map((p) => p[axis]));

test("it opens as the mark's own T, in the middle of the window, and ends with every corner through it, whatever the window's shape", () => {
  for (const window of WINDOWS) {
    const frames = doorwayFrames(window, 111).map(letter);
    const [first, last] = [frames[0]!, frames.at(-1)!];
    const { x, y } = doorway(window, 111);
    // the mark is 72 units wide: its bar 64 of them, its round ends 6 each; from the bar's top to the stem's round end, 40
    expect(span(first, 0)).toBeCloseTo((111 / 72) * 52, 1);
    expect(span(first, 1)).toBeCloseTo((111 / 72) * 40, 1);
    expect(within(first, [x, y])).toBe(true);
    expect(x).toBe(window.width / 2);
    for (const corner of [[0, 0], [window.width, 0], [0, window.height], [window.width, window.height]] as const) {
      expect(within(first, corner)).toBe(false);
      expect(within(last, corner), `${window.width}×${window.height}: ${corner}`).toBe(true);
    }
  }
});

test("it only grows, and its frames are one path: the same commands in each, so the browser has something between two of them", () => {
  const frames = doorwayFrames({ width: 1280, height: 820 }, 111);
  expect(frames).toHaveLength(25);
  expect(new Set(frames.map((f) => f.replace(/-?[\d.]+/g, "").replace(/ +/g, " "))).size).toBe(1);
  const widths = frames.map((f) => span(letter(f), 0));
  expect(widths.every((w, i) => i === 0 || w > widths[i - 1]!)).toBe(true);
  // over the whole window, and nothing but it
  expect(frames.every((f) => f.startsWith('path(evenodd, "M0 0L1280 0L1280 820L0 820Z'))).toBe(true);
});
