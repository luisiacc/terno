// @vitest-environment jsdom
import { setLocale, t } from "@terno/i18n";
import es from "@terno/i18n/locales/es";
import { act, createElement, useRef, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ToolsActs } from "./composer-tools";

const h = vi.hoisted(() => ({ reduced: false, renders: 0, path: (): string => "", opacity: (): number => 1 }));
type Children = { children?: ReactNode };

vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  StyleSheet: { create: (s: object) => s },
  View: (p: Children & { accessibilityLabel?: string; accessibilityElementsHidden?: boolean }) =>
    createElement("div", { "aria-label": p.accessibilityLabel, "aria-hidden": p.accessibilityElementsHidden }, p.children),
  Pressable: (p: Children & { accessibilityLabel?: string; disabled: boolean; onPress: () => void }) =>
    createElement("button", { "aria-label": p.accessibilityLabel, disabled: p.disabled, onClick: p.onPress }, p.children),
  Text: (p: Children) => createElement("span", null, p.children),
}));
vi.mock("react-native-svg", () => ({
  default: (p: Children) => createElement("svg", null, p.children),
  Defs: () => null, LinearGradient: () => null, Stop: () => null, Path: () => null,
}));
// Drive the real worklet functions with the end value of each timing, independently of React renders.
vi.mock("react-native-reanimated", () => ({
  default: {
    Text: (p: Children) => createElement("span", null, p.children),
    createAnimatedComponent: () => () => { h.renders++; return null; },
  },
  Easing: { linear: () => 0 },
  useSharedValue: (initial: number[]) => {
    const ref = useRef(initial);
    return useRef({ get: () => ref.current, set: (next: number[]) => { ref.current = next; } }).current;
  },
  useAnimatedProps: (f: () => { d: string }) => { h.path = () => f().d; },
  useAnimatedStyle: (f: () => { opacity: number }) => { h.opacity = () => f().opacity; },
  withTiming: (next: number[]) => next,
}));
vi.mock("./ai-mark", () => ({ AiMark: () => null }));
vi.mock("./icon", () => ({ Icon: () => null }));
vi.mock("./reduce-motion", () => ({ useReduceMotion: () => h.reduced }));
vi.mock("./type", () => ({ type: {} }));
vi.mock("../theme", () => ({ usePalette: () => ({}) }));

const { ComposerTools } = await import("./composer-tools");
let host: HTMLElement;
let root: Root;
const stopListening = vi.fn();
const unused = () => { throw new Error("Unexpected tool while dictating"); };
const acts: ToolsActs = {
  attach: unused, photos: unused, snippets: unused, mic: unused, press: unused, stop: unused, undo: unused, refine: unused,
  fillAgain: unused, close: unused, undoSnippet: unused, stopListening,
};
const meters = new Set<(level: number) => void>();
const subscribe = (meter: (level: number) => void) => {
  meters.add(meter);
  return () => meters.delete(meter);
};
const sample = (value: number) => { for (const meter of meters) meter(value); };
const draw = (phase: "starting" | "listening" | "finishing") =>
  act(() => root.render(<ComposerTools mode={{ kind: "listening", phase, subscribe }} disabled={false} acts={acts} />));

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  setLocale("es", es);
  h.reduced = false;
  h.renders = 0;
  stopListening.mockClear();
  host = document.createElement("div");
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  expect(meters.size).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
  vi.useRealTimers();
});

describe("the phone's dictation bar", () => {
  it("rolls actual samples across one bounded path, with dots at rest and text if the signal stops", () => {
    draw("listening");
    expect(h.opacity()).toBe(1);
    expect(host.querySelector('div[aria-label="Escuchando…"]')).toBeTruthy();
    expect(host.querySelector('[aria-hidden="true"] svg')).toBeTruthy();
    sample(0);
    const quiet = h.path();
    expect(quiet.match(/M/g)).toHaveLength(40);
    expect(h.opacity()).toBe(0);
    sample(1);
    expect(h.path()).toMatch(/M237 3V29$/);
    sample(0);
    expect(h.path()).toContain("M231 3V29");
    for (let i = 0; i < 39; i++) sample(0);
    expect(h.path()).toBe(quiet);
    sample(0.5);
    expect(h.renders).toBe(1);
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(1000);
    expect(h.path()).toBe("");
    expect(h.opacity()).toBe(1);
    sample(0);
    expect(h.path()).toBe(quiet);
  });

  it("distinguishes startup, offers both stop actions, then releases the meter while finishing", () => {
    draw("starting");
    expect(host.textContent).toContain("Preparando…");
    expect(meters.size).toBe(0);
    draw("listening");
    sample(0.8);
    const [mic, done] = host.querySelectorAll("button");
    expect(mic!.getAttribute("aria-label")).toBe(t("mobile.compose.dictate.stop"));
    expect(done!.textContent).toBe("Listo");
    mic!.click();
    done!.click();
    expect(stopListening).toHaveBeenCalledTimes(2);
    draw("finishing");
    expect(host.textContent).toContain("Terminando…");
    expect([...host.querySelectorAll("button")].every((b) => b.disabled)).toBe(true);
    expect(meters.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("switches to a still status the moment Reduce Motion is enabled", () => {
    draw("listening");
    sample(0.7);
    h.reduced = true;
    draw("listening");
    expect(host.textContent).toContain("Escuchando…");
    expect(host.querySelector("svg")).toBeNull();
    expect(meters.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});
