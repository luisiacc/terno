// @vitest-environment jsdom
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Plan 530: under a see-through row a side's buttons are cut to what the row has uncovered; an opaque row's are as they were. */
interface Shared { value: number }
const h = vi.hoisted(() => ({ field: null as object | null, x: null as { value: number } | null, shared: 0, animated: [] as (() => Record<string, unknown>)[] }));
vi.mock("react-native", () => ({ Pressable: () => null, Text: () => null, View: (p: { children?: ReactNode }) => createElement("div", {}, p.children), StyleSheet: { create: <T,>(s: T) => s, absoluteFill: {} } }));
vi.mock("react-native-gesture-handler", () => ({ GestureDetector: (p: { children: ReactNode }) => p.children, usePanGesture: (c: object) => c }));
vi.mock("react-native-reanimated", () => ({
  default: { View: (p: { children?: ReactNode; style?: unknown; accessibilityElementsHidden?: boolean }) => createElement("div", { "data-hidden": p.accessibilityElementsHidden ? "yes" : undefined, "data-style": JSON.stringify(Object.assign({}, ...([p.style].flat(4).filter(Boolean) as object[]))) }, p.children) },
  cancelAnimation() {},
  Easing: { bezier: () => 0 },
  interpolate: () => 0,
  // the row's place is its first shared value
  useSharedValue: (v: number): Shared => {
    const s = { value: v };
    if (h.shared++ === 0) h.x = Object.assign(s, { value: h.x?.value ?? v });
    return s;
  },
  useAnimatedStyle: (f: () => Record<string, unknown>) => (h.animated.push(f), f()),
  withSpring: (v: number) => v,
  withTiming: (v: number) => v,
}));
vi.mock("react-native-worklets", () => ({ scheduleOnRN() {} }));
vi.mock("../lib/haptics", () => ({ haptic: {} }));
vi.mock("../theme", () => ({ metrics: { onFill: "white" }, usePalette: () => ({ bg: "bg", field: h.field, swipe: { more: "grey" } }) }));
vi.mock("./icon", () => ({ Icon: () => null }));
vi.mock("./kit", () => ({ ripple: () => ({}), showsPressed: (p: boolean) => p }));
vi.mock("./reduce-motion", () => ({ reducedNow: () => false, useReduceMotion: () => false }));

const { SwipeRow, BUTTON, GAP } = await import("./swipe-row");

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  root = createRoot(host);
});
afterEach(() => act(() => root.unmount()));

const act1 = { color: "green", icon: "check", label: "Done", run() {} } as const;
/** the row drawn with its face at `x`: its styled views, outermost first */
function at(x: number, glass: boolean) {
  Object.assign(h, { x: { value: x }, shared: 0, animated: [] });
  act(() => root.render(createElement(SwipeRow, { id: `${x}${glass}`, leading: act1, trailing: act1, more: () => {}, glass, children: "words" })));
  const views = [...host.querySelectorAll<HTMLElement>("[data-style]")];
  const style = (e: HTMLElement) => JSON.parse(e.dataset.style!) as Record<string, unknown>;
  const hidden = views.filter((e) => e.dataset.hidden);
  return { sides: hidden.map(style), cuts: hidden.map((e) => e.parentElement!).filter((e) => e.dataset.style).map(style), face: style(views.at(-1)!), animated: h.animated.length };
}

describe("a row's swipe on glass", () => {
  it("draws exactly what's uncovered at every place, on the side it's uncovering, back to nothing when it closes", () => {
    for (const x of [0, 30, BUTTON + GAP, 200, 362, -30, -(BUTTON * 2 + GAP), -200, -362, 0]) {
      const { cuts, sides, face } = at(x, true);
      expect(cuts.map((c) => c.width)).toEqual([Math.max(0, x), Math.max(0, -x)]);
      // each cut and its buttons held at the same edge: the one the row moves off
      for (const held of [cuts, sides]) expect(held.map((s) => [s.left, s.right])).toEqual([[0, undefined], [undefined, 0]]);
      expect(cuts.every((c) => c.overflow === "hidden")).toBe(true);
      // the buttons themselves keep their size, held at their edge, and are hidden from the screen reader
      expect(sides.map((s) => s.width)).toEqual([Math.max(BUTTON + GAP, x), Math.max(BUTTON * 2 + GAP, -x)]);
      expect(face).not.toHaveProperty("backgroundColor");
    }
  });
  it("a page on the field cuts its rows' too, without being told", () => {
    h.field = {};
    const lit = at(30, false);
    h.field = null;
    expect(lit).toEqual(at(30, true));
    expect(lit.cuts).toHaveLength(2);
  });
  it("an opaque row has no cut, and no style more to work out", () => {
    const [plain, glass] = [at(30, false), at(30, true)];
    expect([plain.cuts, plain.face.backgroundColor]).toEqual([[], "bg"]);
    expect(glass.animated - plain.animated).toBe(2);
  });
});
