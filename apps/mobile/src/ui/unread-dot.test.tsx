// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Plan 477 §6: the unread dot answers a read or unread act made on its row, and nothing else. */
const h = vi.hoisted(() => ({ reduced: false, timings: [] as { to: number; ms: number }[], waits: [] as number[], shared: 0 }));
vi.mock("react-native", () => ({ View: () => createElement("i", { "data-still": "yes" }) }));
vi.mock("react-native-reanimated", () => ({
  default: { View: (p: { testID?: string }) => createElement("b", { "data-testid": p.testID }) },
  Easing: { bezier: () => () => 0 },
  useSharedValue: (v: number) => (h.shared++, { value: v }),
  useAnimatedStyle: (f: () => object) => f(),
  withDelay: (ms: number, v: number) => (h.waits.push(ms), v),
  withTiming: (to: number, o: { duration: number }) => (h.timings.push({ to, ms: o.duration }), to),
}));
vi.mock("./reduce-motion", () => ({ reducedNow: () => h.reduced }));

const { UnreadDot, DOT_IN_MS, DOT_OUT_MS, DOT_WAIT_MS } = await import("./unread-dot");
const { noteReadAct } = await import("./read-acts");

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  root = createRoot(host);
  h.reduced = false;
  h.timings.length = 0;
  h.waits.length = 0;
  h.shared = 0;
});
afterEach(() => act(() => root.unmount()));

const draw = (id: number, unread: boolean, live = true) => act(() => root.render(createElement(UnreadDot, { id, unread, live, style: {} })));

describe("the unread dot (plan 477 §6)", () => {
  it("shrinks away on a Read just made on its row, and grows back on Unread", () => {
    draw(1, true);
    noteReadAct(1, false);
    draw(1, false);
    expect(host.querySelector("[data-testid=unread-dot]")).not.toBeNull();
    noteReadAct(1, true);
    draw(1, true);
    expect(h.timings).toEqual([
      { to: 0, ms: DOT_OUT_MS },
      { to: 1, ms: DOT_IN_MS },
    ]);
    // after the swiped row is home (seen frame by frame: before, it played with the row still out to the side)
    expect(h.waits).toEqual([DOT_WAIT_MS, DOT_WAIT_MS]);
    expect(DOT_WAIT_MS + DOT_IN_MS).toBeLessThanOrEqual(300);
  });

  it("is set at once for a change nobody made here (opened, another device), a recycled row, or Reduce Motion", () => {
    draw(2, true);
    draw(2, false);
    draw(3, true);
    h.reduced = true;
    noteReadAct(3, false);
    draw(3, false);
    expect(h.timings).toEqual([]);
  });

  it("at rest, read or unread, it's a plain view: a recycled row sets up no animation (Codex's code review, 10)", () => {
    draw(5, true);
    draw(6, false);
    draw(7, true);
    draw(7, false);
    expect(h.shared).toBe(0);
    expect(host.querySelector("[data-testid=unread-dot]")).toBeNull();
  });

  it("a picture's row draws it still, only while unread", () => {
    draw(4, true, false);
    expect(host.querySelector("[data-still]")).not.toBeNull();
    draw(4, false, false);
    expect(host.innerHTML).toBe("");
  });
});
