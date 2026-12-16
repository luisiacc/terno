// @vitest-environment jsdom
import { freeUntil } from "@terno/client/when";
import { t } from "@terno/i18n";
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Plan 424: the phone's clear sky, React Native's views drawn as DOM elements, the screen's being shown given here. */
const h = vi.hoisted(() => ({ shown: true, reduced: false, timings: [] as number[] }));

vi.mock("react-native", () => {
  type P = { children?: ReactNode; testID?: string; accessibilityElementsHidden?: boolean; importantForAccessibility?: string; accessibilityRole?: string };
  return {
    StyleSheet: { create: <T,>(s: T) => s },
    View: (p: P) => createElement("div", { "data-testid": p.testID, "data-ios-hidden": p.accessibilityElementsHidden ? "true" : undefined, "data-android": p.importantForAccessibility }, p.children),
    Text: (p: P) => createElement("p", { role: p.accessibilityRole }, p.children),
  };
});
vi.mock("react-native-svg", () => {
  const el = (tag: string) => (p: { children?: ReactNode; cx?: number; cy?: number; opacity?: number }) => createElement(tag, { "data-cx": p.cx, "data-cy": p.cy, "data-opacity": p.opacity }, p.children);
  return { default: el("svg"), Circle: el("circle"), ClipPath: el("clippath"), Defs: el("defs"), G: el("g"), Path: el("path"), RadialGradient: el("radialgradient"), Rect: el("rect"), Stop: el("stop") };
});
vi.mock("../theme", () => ({ usePalette: () => ({ ink: "#000", star: "#b56439" }), metrics: { gutter: 16 } }));
// plan 477: the sun's animated props drawn as they are at the start (a timing's end only once it's run)
vi.mock("react-native-reanimated", () => {
  type P = { children?: ReactNode; entering?: unknown; animatedProps?: Record<string, unknown> };
  const chain: Record<string, unknown> = {};
  for (const k of ["delay", "duration", "easing"]) chain[k] = () => chain;
  return {
    default: {
      View: (p: P) => createElement("div", { "data-entering": p.entering ? "yes" : undefined }, p.children),
      createAnimatedComponent: (C: (p: object) => ReactNode) => (p: P) => C({ ...p, ...p.animatedProps }),
    },
    Easing: { bezier: () => () => 0 },
    FadeIn: chain,
    useSharedValue: (v: number) => ({ value: v }),
    useAnimatedProps: (f: () => object) => f(),
    withTiming: (v: number) => (h.timings.push(v), 0),
  };
});
vi.mock("./reduce-motion", () => ({ useReduceMotion: () => h.reduced }));
vi.mock("../lib/use-shown", () => ({ useShown: () => h.shown }));

const { ClearSky } = await import("./clear-sky");

let root: Root;
let host: HTMLDivElement;
const NOON = new Date(2026, 11, 12, 12, 0).getTime();
const THREE = new Date(2026, 11, 12, 15, 0).getTime();

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOON);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  h.shown = true;
  h.reduced = false;
  h.timings.length = 0;
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const words = () => host.querySelector("p")?.textContent;
const draw = (moments: { at: number; timed: boolean; day: string }[], rises = false) => act(() => root.render(createElement(ClearSky, { moments, rises })));
const circles = () => [...host.querySelectorAll("circle")].map((c) => ({ cy: Number(c.getAttribute("data-cy")), opacity: c.getAttribute("data-opacity") }));

describe("the phone's clear sky (plan 424)", () => {
  it("says what you're free until in the desktop's words, the horizon hidden from VoiceOver", () => {
    draw([{ at: THREE, timed: true, day: "2026-12-12" }]);
    expect(words()).toBe(freeUntil({ at: THREE, timed: true }, NOON));
    expect(words()).not.toBe(t("today.empty"));
    // decoration, hidden on both platforms; the sentence is the screen's summary (Codex's code review, 4)
    const horizon = host.querySelector('[data-testid="wm-horizon"]')!;
    expect([horizon.getAttribute("data-ios-hidden"), horizon.getAttribute("data-android")]).toEqual(["true", "no-hide-descendants"]);
    expect(host.querySelector("p")?.getAttribute("role")).toBe("summary");
  });

  it("with nothing ahead, says so, the sun on its arc at noon", () => {
    draw([]);
    expect(words()).toBe(t("whatMatters.clear.nothingAhead"));
    const sun = host.querySelectorAll("circle")[1]!;
    // noon: the arc's top, halfway across and up off the line (92): the curve's peak, 22 (Codex's code review, 4)
    expect(Number(sun.getAttribute("data-cx"))).toBeCloseTo(220);
    expect(Number(sun.getAttribute("data-cy"))).toBeCloseTo(22);
  });

  it("reads the clock again when the moment passes, and arms nothing while the screen is hidden", () => {
    const timeouts = vi.spyOn(globalThis, "setTimeout");
    draw([{ at: THREE, timed: true, day: "2026-12-12" }]);
    // one wait, to the moment itself: never a polling one (Codex's code review, 3)
    expect(vi.getTimerCount()).toBe(1);
    expect(timeouts.mock.calls.at(-1)?.[1]).toBe(THREE - NOON);
    const before = words();
    act(() => void vi.advanceTimersByTime(THREE - NOON + 1));
    expect(words()).not.toBe(before);
    expect(words()).toBe(t("whatMatters.clear.nothingAhead"));
    // the screen hidden while mounted (another tab, the app away): the wait goes
    h.shown = false;
    draw([{ at: THREE + 3600_000, timed: true, day: "2026-12-12" }]);
    expect(vi.getTimerCount()).toBe(0);
    h.shown = true;
    act(() => root.unmount());
    root = createRoot(host);
    h.shown = false;
    draw([{ at: THREE + 3600_000, timed: true, day: "2026-12-12" }]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("plan 477: going clear in sight, the sun starts under the horizon and rises, the words after it", () => {
    draw([], true);
    // the glow and the disc, both from under the line (92 + the disc's 8.5), the glow unseen
    expect(circles().map((c) => c.cy)).toEqual([100.5, 100.5]);
    expect(h.timings).toEqual([1]);
    expect(host.querySelector("[data-entering]")).not.toBeNull();
  });

  it("plan 477: at night it fades in where it rests; already clear, or under Reduce Motion, it's simply there", () => {
    vi.setSystemTime(new Date(2026, 11, 12, 21, 0).getTime());
    draw([], true);
    const night = circles();
    expect(night[1]!.cy).not.toBe(100.5);
    expect(h.timings).toEqual([1]);
    act(() => root.unmount());
    root = createRoot(host);
    vi.setSystemTime(NOON);
    h.timings.length = 0;
    draw([]);
    expect(circles().map((c) => c.cy)).toEqual([22, 22]);
    expect([h.timings.length, host.querySelector("[data-entering]")]).toEqual([0, null]);
    act(() => root.unmount());
    root = createRoot(host);
    h.reduced = true;
    draw([], true);
    expect(circles().map((c) => c.cy)).toEqual([22, 22]);
    expect(h.timings).toEqual([]);
  });
});
