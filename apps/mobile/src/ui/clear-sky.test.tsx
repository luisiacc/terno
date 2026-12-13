// @vitest-environment jsdom
import { freeUntil } from "@terno/client/when";
import { t } from "@terno/i18n";
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Plan 424: the phone's clear sky, React Native's views drawn as DOM elements, the screen's being shown given here. */
const h = vi.hoisted(() => ({ shown: true }));

vi.mock("react-native", () => {
  type P = { children?: ReactNode; testID?: string; accessibilityElementsHidden?: boolean; importantForAccessibility?: string; accessibilityRole?: string };
  return {
    StyleSheet: { create: <T,>(s: T) => s },
    View: (p: P) => createElement("div", { "data-testid": p.testID, "data-ios-hidden": p.accessibilityElementsHidden ? "true" : undefined, "data-android": p.importantForAccessibility }, p.children),
    Text: (p: P) => createElement("p", { role: p.accessibilityRole }, p.children),
  };
});
vi.mock("react-native-svg", () => {
  const el = (tag: string) => (p: { children?: ReactNode; cx?: number; cy?: number }) => createElement(tag, { "data-cx": p.cx, "data-cy": p.cy }, p.children);
  return { default: el("svg"), Circle: el("circle"), ClipPath: el("clippath"), Defs: el("defs"), G: el("g"), Path: el("path"), RadialGradient: el("radialgradient"), Rect: el("rect"), Stop: el("stop") };
});
vi.mock("../theme", () => ({ usePalette: () => ({ ink: "#000", star: "#b56439" }), metrics: { gutter: 16 } }));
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
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const words = () => host.querySelector("p")?.textContent;
const draw = (moments: { at: number; timed: boolean; day: string }[]) => act(() => root.render(createElement(ClearSky, { moments })));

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
});
