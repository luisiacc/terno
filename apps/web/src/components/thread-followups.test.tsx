// @vitest-environment jsdom
import type { FollowupRow, ThreadDetail } from "@terno/core";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
vi.hoisted(() => Object.assign(globalThis, { matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) }));
vi.mock("~/rpc/connection", () => ({ client: { call: vi.fn(), on: () => () => {}, connectionVersion: 1 } }));

const { useApp } = await import("~/state/app");
const { useFollowups } = await import("~/state/followups");
const { useFollowupCards } = await import("./thread-followups");

const detail = { thread: { id: 7, accountId: 1 } } as ThreadDetail;
const at = (day: number) => new Date(2026, 2, day, 14, 35).getTime();
const wait = (id: number, day: number) => ({ id, kind: "awaiting", state: "open", dueAt: at(day) }) as FollowupRow;
const snapshot = (...rows: FollowupRow[]) => act(() => { useFollowups.setState({ byThread: new Map([[7, rows]]) }); });
let root: ReturnType<typeof createRoot>;
let cards: ReturnType<typeof useFollowupCards>;

function Probe() {
  cards = useFollowupCards(detail);
  return null;
}

beforeEach(() => {
  vi.useFakeTimers({ now: at(7) - 1 });
  useApp.setState({ followups: false, devAi: null, settings: { followups: { enabled: true } } as never });
  useFollowups.setState({ byThread: new Map() });
  root = createRoot(document.createElement("div"));
  act(() => root.render(<Probe />));
});

afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
});

it("reveals each wait at the same local time the previous day, leaving both kinds of promise alone", () => {
  const first = wait(1, 8);
  const second = wait(2, 9);
  const mine = { ...wait(3, 15), kind: "promise" } as const;
  const theirs = { ...wait(4, 15), kind: "theirs" } as const;
  snapshot(second, first, mine, theirs);
  expect(cards.tip).toBe(mine);
  expect(cards.waits).toEqual([theirs]);
  expect(vi.getTimerCount()).toBe(1);
  act(() => { vi.advanceTimersByTime(1); });
  expect(cards.waits).toEqual([first, theirs]);
  act(() => { vi.advanceTimersByTime(at(8) - at(7)); });
  expect(cards.waits).toEqual([second, first, theirs]);
  expect(vi.getTimerCount()).toBe(0);
});

it("follows Later and Undo, and cancels the wake when a reply clears the wait", () => {
  snapshot(wait(1, 8));
  snapshot(wait(1, 12));
  act(() => { vi.advanceTimersByTime(1); });
  expect(cards.waits).toEqual([]);
  snapshot(wait(1, 8));
  expect(cards.waits).toHaveLength(1);
  snapshot(wait(1, 12));
  expect(cards.waits).toEqual([]);
  snapshot();
  expect(vi.getTimerCount()).toBe(0);
});

it("rechecks a far-off wait on return, and only shows it early in Follow-ups", () => {
  const later = wait(1, 50);
  snapshot(later);
  act(() => useApp.setState({ followups: true }));
  expect(cards.waits).toEqual([later]);
  expect(vi.getTimerCount()).toBe(0);
  act(() => useApp.setState({ followups: false }));
  act(() => { vi.advanceTimersByTime(2 ** 31 - 1); });
  expect(cards.waits).toEqual([]);
  expect(vi.getTimerCount()).toBe(1);
  vi.setSystemTime(at(49));
  act(() => { window.dispatchEvent(new Event("focus")); });
  expect(cards.waits).toEqual([later]);
  expect(vi.getTimerCount()).toBe(0);
});

it("an earlier scanned promise never supplies the tip for a newly visible reply wait", () => {
  const reply = wait(1, 8);
  snapshot({ ...wait(2, 7), kind: "promise", fromScan: true }, reply);
  expect(cards.tip).toBeUndefined();
  act(() => { vi.advanceTimersByTime(1); });
  expect(cards.tip).toBe(reply);
});
