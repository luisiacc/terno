// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SummaryShown } from "../lib/ai-summary";

/** Plan 477 §3: the summary card grows into words written while it shows, its glide armed a frame before they land. */
const h = vi.hoisted(() => ({ reduced: false }));
vi.mock("react-native", () => ({ AccessibilityInfo: {}, ActivityIndicator: () => null, StyleSheet: { create: <T,>(s: T) => s }, Text: () => null, View: () => null }));
vi.mock("react-native-reanimated", () => {
  const chain: Record<string, () => unknown> = {};
  for (const k of ["duration", "easing"]) chain[k] = () => chain;
  return { default: { View: () => null }, Easing: { bezier: () => () => 0 }, LinearTransition: chain };
});
vi.mock("expo-router", () => ({ useFocusEffect: () => {} }));
vi.mock("../client-context", () => ({ useClient: () => ({}) }));
vi.mock("../lib/boot", () => ({ useBoot: () => null }));
vi.mock("../theme", () => ({ usePalette: () => ({}) }));
vi.mock("./reduce-motion", () => ({ reducedNow: () => h.reduced, useReduceMotion: () => h.reduced }));
vi.mock("./fade-words", () => ({ FadeWords: () => null }));
vi.mock("./ai-card", () => ({ AiCard: () => null }));
vi.mock("./kit", () => ({ Pill: () => null }));
vi.mock("./snack-store", () => ({ snack: {} }));
vi.mock("./type", () => ({ type: {} }));

const { useSummaryShown, GROW_MS } = await import("./reader-ai");

/** a summary card as the hook hears it: its state, and a change told to its listeners */
function card(state: SummaryShown) {
  const listeners = new Set<() => void>();
  const c = {
    state,
    subscribe: (l: () => void) => (listeners.add(l), () => listeners.delete(l)),
    set(next: SummaryShown) {
      c.state = next;
      for (const l of listeners) l();
    },
  };
  return c;
}
const READY: SummaryShown = { kind: "ready", summary: { summary: "Yuki asks about Thursday." } as never };

let root: Root;
let seen: { summary: SummaryShown; growing: boolean }[] = [];
let frames: (() => void)[] = [];
function Reader({ c, grows }: { c: ReturnType<typeof card>; grows: () => boolean }) {
  seen.push(useSummaryShown(c as never, grows));
  return null;
}
beforeEach(() => {
  vi.useFakeTimers();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  frames = [];
  vi.stubGlobal("requestAnimationFrame", (f: () => void) => frames.push(f));
  vi.stubGlobal("cancelAnimationFrame", () => {});
  root = createRoot(document.createElement("div"));
  seen = [];
  h.reduced = false;
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
const last = () => seen.at(-1)!;

describe("useSummaryShown (plan 477 §3)", () => {
  it("writing, then ready while it shows: growing first, the words a frame later, then still again", () => {
    const c = card({ kind: "writing" });
    act(() => root.render(createElement(Reader, { c, grows: () => true })));
    act(() => c.set(READY));
    expect(last()).toEqual({ summary: { kind: "writing" }, growing: true });
    act(() => frames.shift()!());
    expect(last()).toEqual({ summary: READY, growing: true });
    act(() => void vi.advanceTimersByTime(GROW_MS + 200));
    expect(last()).toEqual({ summary: READY, growing: false });
  });

  it("no glide for a summary already there, one that failed, a held anchor, or Reduce Motion", () => {
    const there = card(READY);
    act(() => root.render(createElement(Reader, { c: there, grows: () => true })));
    expect(last()).toEqual({ summary: READY, growing: false });
    const held = card({ kind: "writing" });
    act(() => root.render(createElement(Reader, { c: held, grows: () => false })));
    act(() => held.set(READY));
    expect(last()).toEqual({ summary: READY, growing: false });
    const failed = card({ kind: "writing" });
    act(() => root.render(createElement(Reader, { c: failed, grows: () => true })));
    act(() => failed.set({ kind: "failed", message: "x" }));
    expect(last().growing).toBe(false);
    h.reduced = true;
    const still = card({ kind: "writing" });
    act(() => root.render(createElement(Reader, { c: still, grows: () => true })));
    act(() => still.set(READY));
    expect(last()).toEqual({ summary: READY, growing: false });
    expect(frames).toEqual([]);
  });

  it("a retry's writing (or a failure) during the glide stops it at once (Codex's code review, 6)", () => {
    const c = card({ kind: "writing" });
    act(() => root.render(createElement(Reader, { c, grows: () => true })));
    act(() => c.set(READY));
    act(() => frames.shift()!());
    expect(last().growing).toBe(true);
    act(() => c.set({ kind: "writing" }));
    expect(last()).toEqual({ summary: { kind: "writing" }, growing: false });
  });
});
