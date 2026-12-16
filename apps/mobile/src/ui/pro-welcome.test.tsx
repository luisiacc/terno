// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Plan 477 §5: Pro confirmed shows its check, felt once, and the page goes on once after the hold, never twice or after it's left. */
const h = vi.hoisted(() => ({ felt: 0 }));
vi.mock("react-native", () => ({ StyleSheet: { create: <T,>(s: T) => s }, View: () => null }));
vi.mock("react-native-reanimated", () => ({ default: { View: () => null }, Easing: { bezier: () => () => 0 }, Keyframe: class { duration() { return this; } }, useSharedValue: () => ({}), useAnimatedStyle: () => ({}), withTiming: () => 0 }));
vi.mock("../lib/haptics", () => ({ successHaptic: () => void h.felt++ }));
vi.mock("../theme", () => ({ usePalette: () => ({}) }));
vi.mock("./icon", () => ({ Icon: () => null }));
vi.mock("./reduce-motion", () => ({ useReduceMotion: () => false }));

const { useProWelcome, WELCOME_HOLD_MS, CHECK_IN_MS } = await import("./pro-welcome");

let root: Root;
let shown: ReturnType<typeof useProWelcome>;
function Page() {
  shown = useProWelcome();
  return null;
}
beforeEach(() => {
  vi.useFakeTimers();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  root = createRoot(document.createElement("div"));
  act(() => root.render(createElement(Page)));
  h.felt = 0;
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
});

describe("useProWelcome (plan 477 §5)", () => {
  it("welcomes once: the check at once, felt as it settles, the way on after the hold", () => {
    const then = vi.fn();
    act(() => shown.welcome(then));
    act(() => shown.welcome(then));
    // the feedback's sound stalled the check's first frames when it fired with them
    expect([shown.welcomed, h.felt, then.mock.calls.length]).toEqual([true, 0, 0]);
    act(() => void vi.advanceTimersByTime(CHECK_IN_MS));
    expect(h.felt).toBe(1);
    act(() => void vi.advanceTimersByTime(WELCOME_HOLD_MS));
    expect(then).toHaveBeenCalledTimes(1);
  });

  it("a page left during the hold never goes on again (Codex's critique, 3)", () => {
    const then = vi.fn();
    act(() => shown.welcome(then));
    act(() => root.unmount());
    act(() => void vi.advanceTimersByTime(WELCOME_HOLD_MS * 2));
    expect([then.mock.calls.length, h.felt]).toEqual([0, 0]);
    root = createRoot(document.createElement("div"));
  });

  it("a purchase's answer after the page has gone feels nothing and goes nowhere (Codex's code review, 1)", () => {
    const then = vi.fn();
    const late = shown.welcome;
    act(() => root.unmount());
    act(() => late(then));
    act(() => void vi.advanceTimersByTime(WELCOME_HOLD_MS * 2));
    expect([then.mock.calls.length, h.felt]).toEqual([0, 0]);
    root = createRoot(document.createElement("div"));
  });
});
