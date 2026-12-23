// @vitest-environment jsdom
/** Plan 542: Add calendars asked for from outside Calendar opens once Calendar's own read is in, or not at all. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
const reads = vi.hoisted(() => [] as { resolve(state: unknown): void; reject(error: Error): void }[]);
vi.mock("~/rpc/connection", () => ({
  client: { call: (method: string) => new Promise((resolve, reject) => { if (method === "calendar.state") reads.push({ resolve, reject }); else resolve([]); }), on: () => () => {}, onAttach: () => () => {}, connectionVersion: 1 },
}));
const { NO_CALENDAR } = await import("@terno/client/calendar/engine");
const { onAddCalendars, openAddCalendars } = await import("./add-request");
const { calendar, useCalendar } = await import("./state");
const { setApp } = await import("~/state/app");

const STATE = { enabled: true, calendars: [], connections: [], revision: 1 };
const open = vi.fn();
const stops: (() => void)[] = [];
beforeEach(() => {
  open.mockClear();
  useCalendar.setState(NO_CALENDAR, true);
  setApp({ surface: "calendar", settings: { calendarEnabled: true, useSpaces: true }, accounts: [{ id: 1 }, { id: 2 }], spaces: [{ id: "a", name: "A", accounts: [1] }], spaceId: null } as never);
  stops.push(onAddCalendars(open));
});
afterEach(() => stops.splice(0).forEach((stop) => stop()));

/** the card's press, and Calendar coming up under it with its one read */
function ask() {
  openAddCalendars();
  stops.push(calendar.start());
  return reads.at(-1)!;
}
const settled = () => new Promise((r) => setTimeout(r, 0));

it("waits for Calendar's slow first read, then opens once", async () => {
  const before = reads.length;
  const read = ask();
  await settled();
  expect(open).not.toHaveBeenCalled();
  read.resolve(STATE);
  await settled();
  expect(open).toHaveBeenCalledTimes(1);
  expect(reads.length - before).toBe(1);
  void calendar.refresh();
  reads.at(-1)!.resolve(STATE);
  await settled();
  expect(open).toHaveBeenCalledTimes(1);
});

it.each([
  ["a failed read, whatever was read before", (read: (typeof reads)[number]) => { useCalendar.setState({ state: STATE }); read.reject(new Error("closed")); }],
  ["Calendar off by then", (read: (typeof reads)[number]) => read.resolve({ ...STATE, enabled: false })],
  ["another space", (read: (typeof reads)[number]) => { setApp({ spaceId: "a" }); reads.at(-1)!.resolve(STATE); read.resolve(STATE); }],
  ["Calendar left, even if it's back", (read: (typeof reads)[number]) => { setApp({ surface: "mail" }); setApp({ surface: "calendar" }); read.resolve(STATE); }],
])("opens nothing after %s", async (_, meanwhile) => {
  meanwhile(ask());
  await settled();
  // nor with the next read
  void calendar.refresh();
  reads.at(-1)!.resolve(STATE);
  await settled();
  expect(open).not.toHaveBeenCalled();
});

it("asked with no sidebar to open it, it doesn't open when one comes", async () => {
  stops.splice(0).forEach((stop) => stop());
  ask().resolve(STATE);
  await settled();
  stops.push(onAddCalendars(open));
  expect(open).not.toHaveBeenCalled();
});
