// @vitest-environment jsdom
import { act, createElement, useContext, useState, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Plan 530: when Fun mode draws, when its warm light eases, and a panel's cells keeping their size. */
type Style = Record<string, unknown>;
const h = vi.hoisted(() => ({ fun: undefined as boolean | undefined, solid: false, setReduced: null as ((on: boolean) => void) | null, stuck: false, eases: [] as { to: number; ms: number; reduce: string | undefined }[], warm: [] as { value: number | string }[], cells: [] as unknown[] }));
vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  StyleSheet: { create: <T,>(s: T) => s, hairlineWidth: 1, absoluteFill: { position: "absolute" } },
  useColorScheme: () => "light",
  useWindowDimensions: () => ({ width: 400, height: 800 }),
  View: (p: { style?: unknown; children?: ReactNode }) => (h.cells.push(p.style), createElement("div", { "data-ground": Object.assign({}, ...([p.style].flat(4).filter(Boolean) as Style[])).backgroundColor }, p.children)),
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
vi.mock("../theme", async (actual) => ({ ...(await actual<typeof import("../theme")>()), usePalette: () => ({}), fieldOf: () => ({ base: "base", blue: [{ x: 0, y: 0, r: 1 }], ask: [{ x: 0, y: 0, r: 1 }], warm: [{ x: 0, y: 0, r: 0.5 }], panel: "panel", edge: "edge" }), metrics: { gutter: 20 } }));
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
const { OffField, OnField } = await import("../theme");

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  root = createRoot(host);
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

it("a page on the field takes the see-through palette, plain again inside OffField; turned on and off, it keeps its state and leaves no field", () => {
  const seen: { words: unknown; plain: unknown } = { words: null, plain: null };
  let mounts = 0;
  const Words = () => {
    useState(() => mounts++);
    seen.words = useContext(OnField);
    return null;
  };
  const Plain = () => ((seen.plain = useContext(OnField)), null);
  const show = (fun: boolean) => {
    h.fun = fun;
    act(() => root.render(createElement(FieldPage, { glow: "ask", children: [createElement(Words, { key: "w" }), createElement(OffField, { key: "p", children: createElement(Plain) })] })));
    return { ...seen, fields: host.querySelectorAll("[data-ground=base]").length };
  };
  expect(show(false)).toEqual({ words: false, plain: false, fields: 0 });
  expect(show(true)).toEqual({ words: true, plain: false, fields: 1 });
  expect(show(false)).toEqual({ words: false, plain: false, fields: 0 });
  expect(mounts).toBe(1);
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
