// @vitest-environment jsdom
import { act, createElement, useContext, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Plan 530: when Fun mode draws, when its warm light eases, and a panel's cells keeping their size. */
type Style = Record<string, unknown>;
const h = vi.hoisted(() => ({ fun: undefined as boolean | undefined, solid: false, setReduced: null as ((on: boolean) => void) | null, stuck: false, eases: [] as { to: number; ms: number; reduce: string | undefined }[], warm: [] as { value: number | string }[], cells: [] as unknown[] }));
vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  StyleSheet: { create: <T,>(s: T) => s, hairlineWidth: 1, absoluteFill: { position: "absolute" } },
  useWindowDimensions: () => ({ width: 400, height: 800 }),
  View: (p: { style?: unknown; children?: ReactNode }) => (h.cells.push(p.style), createElement("div", {}, p.children)),
}));
vi.mock("react-native-reanimated", async () => {
  const { useRef } = await import("react");
  return {
    default: { View: (p: { children?: ReactNode }) => createElement("div", {}, p.children) },
    useSharedValue: (v: number) => {
      const ref = useRef({ value: v });
      h.warm[0] = ref.current;
      return ref.current;
    },
    useAnimatedStyle: () => ({}),
    ReduceMotion: { Never: "never" },
    // `stuck`: a fade still on its way
    withTiming: (to: number, o: { duration: number; reduceMotion?: string }) => (h.eases.push({ to, ms: o.duration, reduce: o.reduceMotion }), h.stuck ? `easing to ${to}` : to),
  };
});
vi.mock("react-native-svg", () => ({ default: () => null, Defs: () => null, LinearGradient: () => null, RadialGradient: () => null, Rect: () => null, Stop: () => null }));
vi.mock("../lib/boot", () => ({ useBoot: () => (h.fun === undefined ? null : { settings: { phoneFunMode: h.fun } }) }));
vi.mock("../theme", async () => ({ OnField: (await import("react")).createContext(false), usePalette: () => ({}), fieldOf: () => ({ base: "base", blue: [{ x: 0, y: 0, r: 1 }], ask: [{ x: 0, y: 0, r: 1 }], warm: [{ x: 0, y: 0, r: 0.5 }], panel: "panel", edge: "edge" }), metrics: { gutter: 20 } }));
vi.mock("./glass", () => ({ GLASS: true }));
vi.mock("./reduce-motion", async () => {
  const { useState } = await import("react");
  const useReduceMotion = () => {
    const [on, set] = useState(false);
    h.setReduced = set;
    return on;
  };
  return { useReduceMotion, useSolidGrounds: () => h.solid };
});

const { FieldPage, LightField, PanelCell, useFunMode } = await import("./field");
const { OnField } = await import("../theme");

let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  root = createRoot(document.createElement("div"));
  Object.assign(h, { fun: undefined, solid: false, stuck: false, eases: [], cells: [] });
});
afterEach(() => act(() => root.unmount()));

describe("useFunMode", () => {
  const read = () => {
    let on: boolean | null = null;
    const Probe = () => ((on = useFunMode()), null);
    act(() => root.render(createElement(Probe)));
    return on;
  };
  it("is off until the bootstrap says otherwise, and while the system asks for solid grounds, the choice kept", () => {
    expect(read()).toBe(false);
    h.fun = false;
    expect(read()).toBe(false);
    h.fun = true;
    expect(read()).toBe(true);
    h.solid = true;
    expect(read()).toBe(false);
    h.solid = false;
    expect(read()).toBe(true);
  });
});

it("a page on the field: its words take the field's palette and the light comes after them; off, neither", () => {
  let lit: boolean | null = null;
  const Words = () => ((lit = useContext(OnField)), null);
  const page = () => act(() => root.render(createElement(FieldPage, { glow: "ask", children: createElement(Words) })));
  const grounds = () => h.cells.filter((s) => Object.assign({}, ...([s].flat(4).filter(Boolean) as Style[])).backgroundColor === "base").length;
  h.fun = false;
  page();
  expect([lit, grounds()]).toEqual([false, 0]);
  h.fun = true;
  page();
  expect([lit, grounds() > 0]).toEqual([true, true]);
});

describe("the warm light", () => {
  const show = (late: number | null, space = "a", moves = true) => act(() => root.render(createElement(LightField, { late, space, moves })));
  it("eases a change you see, within the motion cap; a first answer, another space and one out of sight are just there", () => {
    show(null);
    show(3);
    expect([h.eases, Number(h.warm[0]!.value).toFixed(1)]).toEqual([[], "0.8"]);
    show(0);
    expect(h.eases).toEqual([{ to: 0, ms: 100, reduce: "never" }]);
    show(4, "b");
    show(1, "b", false);
    show(1, "b", true);
    expect(h.eases).toHaveLength(1);
    expect(h.warm[0]!.value).toBe(0.4);
  });
  it("Reduce Motion turned on mid-fade puts it where it was going, at once", () => {
    show(3);
    h.stuck = true;
    show(0);
    expect(h.warm[0]!.value).toBe("easing to 0");
    act(() => h.setReduced!(true));
    expect(h.warm[0]!.value).toBe(0);
  });
});

it("a panel's cell is the same size wherever it is in its run: only the rim over it takes the borders", () => {
  for (const [first, last] of [[true, true], [true, false], [false, true], [false, false]] as const) {
    h.cells.length = 0;
    act(() => root.render(createElement(PanelCell, { first, last, children: null })));
    const [cell, rim] = h.cells.map((s) => Object.assign({}, ...([s].flat(4).filter(Boolean) as Style[])) as Style);
    expect(Object.keys(cell!).filter((k) => /Width$|padding/.test(k))).toEqual([]);
    expect(rim).toMatchObject({ position: "absolute", borderLeftWidth: 1, ...(first ? { borderTopWidth: 1, borderTopLeftRadius: 24 } : {}), ...(last ? { borderBottomWidth: 1, borderBottomLeftRadius: 24 } : {}) });
  }
});
