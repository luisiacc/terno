// @vitest-environment jsdom
/**
 * Plan 475 §6.3: the free-times page's reading. Read again whenever the calendar changes while it's open, and a read that
 * failed says so rather than "nothing free" (Astra's review of stage 4's UI, #4 and #8). The RPC client mocked.
 */
import type { CalendarState } from "@terno/core";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => {
  const g = globalThis as Record<string, unknown>;
  g.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  return { state: null as (() => Promise<unknown>) | null, ranges: 0, listeners: new Map<string, () => void>() };
});

vi.mock("~/rpc/connection", () => ({
  client: {
    call: (method: string) => (method === "calendar.state" ? fake.state!() : (fake.ranges++, Promise.resolve([]))),
    on: (event: string, fn: () => void) => {
      fake.listeners.set(event, fn);
      return () => fake.listeners.delete(event);
    },
    onAttach: () => () => {},
  },
}));

const { useFreeTimes } = await import("./free-times");
const { useApp } = await import("~/state/app");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const host = document.createElement("div");
document.body.append(host);
const root = createRoot(host);
let shown: ReturnType<typeof useFreeTimes> = null;
function Probe({ active }: { active: boolean }) {
  shown = useFreeTimes(active);
  return null;
}
const on: CalendarState = { enabled: true, revision: 1, connections: [], calendars: [{ id: 1, accountId: null, source: "local", name: "Mine", color: null, visible: true, primary: true, writable: true }] };
const settle = () => act(async () => new Promise((r) => setTimeout(r, 0)));

beforeEach(() => {
  fake.ranges = 0;
  fake.listeners.clear();
});

it("reads again when the calendar changes while open (Calendar turned off: no rows), and stops listening once closed", async () => {
  fake.state = async () => on;
  await act(async () => root.render(<Probe active />));
  await settle();
  expect(shown?.kind).toBe("free");
  expect(fake.ranges).toBe(1);
  fake.state = async () => ({ enabled: false, revision: 2, calendars: [] });
  await act(async () => fake.listeners.get("calendar")!());
  await settle();
  expect(shown).toEqual({ kind: "off" });
  await act(async () => root.render(<Probe active={false} />));
  expect(fake.listeners.has("calendar")).toBe(false);
});

it("a read that failed says so, never that nothing is free", async () => {
  fake.state = () => Promise.reject(new Error("offline"));
  await act(async () => root.render(<Probe active />));
  await settle();
  expect(shown).toEqual({ kind: "failed" });
  await act(async () => root.render(<Probe active={false} />));
});

it("retains the same rows while a calendar refresh is pending, without allowing stale picks", async () => {
  fake.state = async () => on;
  await act(async () => root.render(<Probe active />));
  await settle();
  const first = shown;
  let finish!: (state: CalendarState) => void;
  fake.state = () => new Promise((resolve) => { finish = resolve; });
  await act(async () => fake.listeners.get("calendar")!());
  expect(shown).toEqual({ ...first, refreshing: true });
  await act(async () => finish(on));
  await settle();
  expect(shown).toEqual(first);
  await act(async () => root.render(<Probe active={false} />));
});

it("rereads for a changed schedule but not for unrelated settings snapshots", async () => {
  const previous = useApp.getState().settings;
  const publish = (end: number) => act(async () => {
    const days = Array.from({ length: 7 }, () => ({ enabled: true, start: 540, end }));
    useApp.setState({ settings: { ...previous, calendarWorkHours: { enabled: true, days } } as NonNullable<typeof previous> });
  });
  fake.state = async () => on;
  await publish(1080);
  await act(async () => root.render(<Probe active />));
  await settle();
  await publish(1080);
  await settle();
  expect(fake.ranges).toBe(1);
  await publish(1110);
  await settle();
  expect(fake.ranges).toBe(2);
  await act(async () => root.render(<Probe active={false} />));
  useApp.setState({ settings: previous });
});
