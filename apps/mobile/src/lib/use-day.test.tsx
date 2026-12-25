// @vitest-environment jsdom
import type { ThreadSummary } from "@terno/core";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const appState = vi.hoisted(() => {
  const listeners = new Set<(state: string) => void>();
  return {
    currentState: "active",
    listeners,
    set(next: string) {
      this.currentState = next;
      for (const listener of listeners) listener(next);
    },
  };
});

vi.mock("react-native", () => ({
  AppState: {
    get currentState() {
      return appState.currentState;
    },
    addEventListener(_event: string, listener: (state: string) => void) {
      appState.listeners.add(listener);
      return { remove: () => void appState.listeners.delete(listener) };
    },
  },
}));

const { useDay } = await import("./use-day");
const { threadRowText } = await import("../ui/row-text");

let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  appState.currentState = "active";
  appState.listeners.clear();
  root = createRoot(document.createElement("div"));
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
});

const sampleThread = (lastDate: number): ThreadSummary => ({
  id: 1,
  accountId: 1,
  subject: "Hello",
  snippet: "Body",
  lastDate,
  fromName: "Ana",
  fromEmail: "ana@example.test",
  messageCount: 1,
  unread: false,
  starred: false,
  hasAttachments: false,
  categoryIds: [],
});

describe("plan 549: phone row day-change tick (useDay)", () => {
  it("shares one midnight timer across rows and turns today's time into Yesterday at midnight", () => {
    vi.setSystemTime(new Date(2027, 2, 4, 23, 59, 0));
    const mailAt = new Date(2027, 2, 4, 14, 0, 0).getTime();
    const dates: string[] = [];

    function Row({ id }: { id: number }) {
      const day = useDay();
      if (id === 1) dates.push(threadRowText(sampleThread(mailAt), 2, null, day).date);
      return null;
    }

    act(() => root.render(createElement("div", null, createElement(Row, { id: 1 }), createElement(Row, { id: 2 }))));
    // One shared timer regardless of how many rows mount
    expect(vi.getTimerCount()).toBe(1);
    expect(dates.at(-1)).toMatch(/2:00/);

    // Advance past midnight: turns into "Yesterday" and arms one timer for the next midnight
    act(() => void vi.advanceTimersByTime(61_000));
    expect(dates.at(-1)).toBe("Yesterday");
    expect(vi.getTimerCount()).toBe(1);

    // Unmounting clears the timer and AppState listener
    act(() => root.unmount());
    expect(vi.getTimerCount()).toBe(0);
    expect(appState.listeners.size).toBe(0);
    root = createRoot(document.createElement("div"));
  });

  it("clears the timer in background and updates dates immediately on returning to the front on a new day", () => {
    vi.setSystemTime(new Date(2027, 2, 4, 23, 50, 0));
    const mailAt = new Date(2027, 2, 4, 14, 0, 0).getTime();
    const dates: string[] = [];

    function Row() {
      const day = useDay();
      dates.push(threadRowText(sampleThread(mailAt), 2, null, day).date);
      return null;
    }

    act(() => root.render(createElement(Row)));
    expect(dates.at(-1)).toMatch(/2:00/);
    expect(vi.getTimerCount()).toBe(1);

    // Backgrounded: no timer left spinning
    act(() => appState.set("background"));
    expect(vi.getTimerCount()).toBe(0);

    // Midnight passes while backgrounded, then the app returns to the front
    vi.setSystemTime(new Date(2027, 2, 5, 8, 0, 0));
    act(() => appState.set("active"));
    expect(dates.at(-1)).toBe("Yesterday");
    expect(vi.getTimerCount()).toBe(1);
  });

  it("derives the cached day and next midnight deadline from one clock sample (Codex review #9)", () => {
    // First call returns 23:59:59.500; if sync() called Date.now() a second time it would read 00:00:00.500 and arm 86,400,000 ms for a stale day
    const before = new Date(2027, 2, 4, 23, 59, 59, 500).getTime();
    const after = new Date(2027, 2, 5, 0, 0, 0, 500).getTime();
    vi.setSystemTime(before);
    const spy = vi.spyOn(Date, "now");
    let calls = 0;
    spy.mockImplementation(() => (++calls === 1 ? before : after));
    const days: number[] = [];

    function Probe() {
      days.push(useDay());
      return null;
    }

    act(() => root.render(createElement(Probe)));
    // Wait armed from `after` (or `before` -> 1000 ms): never an 86,400,000 ms wait paired with yesterday
    spy.mockRestore();
    vi.setSystemTime(after);
    act(() => void vi.advanceTimersByTime(1_000));
    expect(days.at(-1)).toBe(new Date(2027, 2, 5).getTime());
  });
});
