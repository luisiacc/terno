// @vitest-environment jsdom
import type { CalendarState } from "@terno/core";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Plan 475 stage 5: what the Calendar tab keeps going runs only while it's shown (the screen's being shown given here). */
const h = vi.hoisted(() => ({ shown: true }));
vi.mock("./use-shown", () => ({ useShown: () => h.shown }));

const { phoneCalendar } = await import("./calendar");
const { nextTick, useCalendarShown, useNowLine, useToday } = await import("./calendar-shown");

const STATE: CalendarState = { enabled: true, calendars: [], connections: [], revision: 1 };
const DAY = new Date(2027, 2, 4).getTime();

let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  root = createRoot(document.createElement("div"));
  h.shown = true;
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
});

function fakeRpc() {
  const calls: [string, unknown][] = [];
  const listeners = new Set<unknown>();
  const rpc = {
    call: vi.fn(async (method: string, params: unknown) => (calls.push([method, params]), method === "calendar.state" ? STATE : method === "calendar.range" ? [] : { ok: true })),
    on: vi.fn((_: string, l: unknown) => (listeners.add(l), () => void listeners.delete(l))),
  };
  return { rpc, calls, listening: () => listeners.size };
}

describe("the Calendar tab, only while shown (Astra's review of stage 5's phone tab, #12)", () => {
  it("runs while the tab is shown, and stops when the app goes behind others, not only when another tab is chosen", () => {
    const f = fakeRpc();
    const calendar = phoneCalendar(f.rpc as never, { said: () => {}, error: () => {}, zone: () => "UTC", weekStart: () => 1 });
    const leave = vi.fn();
    function Tab() {
      useCalendarShown(f.rpc as never, calendar, true, leave);
      return null;
    }
    act(() => root.render(createElement(Tab)));
    expect(f.calls).toContainEqual(["calendar.showing", { showing: true }]);
    expect(f.listening()).toBeGreaterThan(0);
    h.shown = false;
    act(() => root.render(createElement(Tab)));
    expect(f.calls.at(-1)).toEqual(["calendar.showing", { showing: false }]);
    expect(f.listening()).toBe(0);
    expect(leave).not.toHaveBeenCalled();
  });

  it("Calendar turned off here while the tab is shown: it leaves, and nothing runs", () => {
    const f = fakeRpc();
    const calendar = phoneCalendar(f.rpc as never, { said: () => {}, error: () => {}, zone: () => "UTC", weekStart: () => 1 });
    const leave = vi.fn();
    function Tab() {
      useCalendarShown(f.rpc as never, calendar, false, leave);
      return null;
    }
    act(() => root.render(createElement(Tab)));
    expect(leave).toHaveBeenCalledTimes(1);
    expect(f.calls).toEqual([]);
  });

  it("Day's now line ticks once a minute on today while shown; past midnight, or behind other apps, nothing ticks", () => {
    vi.setSystemTime(new Date(2027, 2, 4, 23, 58, 30));
    const lines: (number | null)[] = [];
    function Line({ day, today = DAY }: { day: number; today?: number }) {
      lines.push(useNowLine(day, today));
      return null;
    }
    act(() => root.render(createElement(Line, { day: DAY })));
    expect(lines.at(-1)).toBeCloseTo(23 * 60 + 58.5);
    act(() => void vi.advanceTimersByTime(30_000));
    expect(lines.at(-1)).toBe(23 * 60 + 59);
    // midnight: the day shown is yesterday now, and its line goes with the timer
    act(() => void vi.advanceTimersByTime(60_000));
    expect(lines.at(-1)).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
    // today again (the strip moved), then the app behind others: no timer
    act(() => root.render(createElement(Line, { day: DAY + 86_400_000, today: DAY + 86_400_000 })));
    expect(vi.getTimerCount()).toBe(1);
    h.shown = false;
    act(() => root.render(createElement(Line, { day: DAY + 86_400_000, today: DAY + 86_400_000 })));
    expect(vi.getTimerCount()).toBe(0);
  });

  it("Day showing tomorrow over midnight: once the strip's today moves to it, its line shows and ticks (Astra's verification of the phone tab's fixes, #8)", () => {
    vi.setSystemTime(new Date(2027, 2, 4, 23, 59, 30));
    const TOMORROW = DAY + 86_400_000;
    const lines: (number | null)[] = [];
    function Line({ today }: { today: number }) {
      lines.push(useNowLine(TOMORROW, today));
      return null;
    }
    act(() => root.render(createElement(Line, { today: DAY })));
    expect(lines.at(-1)).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
    // midnight: the strip's today (its own timer, not here) is the day shown
    vi.setSystemTime(new Date(2027, 2, 5, 0, 0, 1));
    act(() => root.render(createElement(Line, { today: TOMORROW })));
    expect(lines.at(-1)).toBeCloseTo(1 / 60);
    expect(vi.getTimerCount()).toBe(1);
  });

  it("the strip's Today waits for midnight only while shown", () => {
    vi.setSystemTime(new Date(2027, 2, 4, 12));
    h.shown = false;
    function Today() {
      useToday();
      return null;
    }
    act(() => root.render(createElement(Today)));
    expect(vi.getTimerCount()).toBe(0);
    h.shown = true;
    act(() => root.render(createElement(Today)));
    expect(vi.getTimerCount()).toBe(1);
  });

  it("the now line's next tick: the next minute, midnight at the latest; none on another day", () => {
    expect(nextTick(DAY, DAY + 90_000)).toBe(30_000);
    expect(nextTick(DAY, DAY + 86_400_000 - 10_000)).toBe(10_000);
    expect(nextTick(DAY, DAY + 86_400_000)).toBeNull();
  });
});
