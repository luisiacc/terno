// @vitest-environment jsdom
/** Plan 542: Add calendars asked for from outside Calendar opens once the calendars are read, or not at all. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
const reads = vi.hoisted(() => [] as { resolve(state: unknown): void; reject(error: Error): void }[]);
vi.mock("~/rpc/connection", () => ({
  client: { call: (method: string) => new Promise((resolve, reject) => { if (method === "calendar.state") reads.push({ resolve, reject }); else resolve([]); }), on: () => () => {}, onAttach: () => () => {}, connectionVersion: 1 },
}));
const { onAddCalendars, openAddCalendars } = await import("./add-request");
const { setApp } = await import("~/state/app");

const STATE = { enabled: true, calendars: [], connections: [], revision: 1 };
const open = vi.fn();
let stop: () => void;
beforeEach(() => {
  open.mockClear();
  setApp({ surface: "calendar", settings: { calendarEnabled: true, useSpaces: true }, accounts: [{ id: 1 }, { id: 2 }], spaces: [{ id: "a", name: "A", accounts: [1] }], spaceId: null } as never);
  stop = onAddCalendars(open);
});
afterEach(() => stop());

it("waits for a slow read, then opens once", async () => {
  const asked = openAddCalendars();
  await Promise.resolve();
  expect(open).not.toHaveBeenCalled();
  reads.at(-1)!.resolve(STATE);
  await asked;
  expect(open).toHaveBeenCalledTimes(1);
});

it.each([
  ["a failed read", () => reads.at(-1)!.reject(new Error("closed"))],
  ["Calendar off by then", () => reads.at(-1)!.resolve({ ...STATE, enabled: false })],
  ["another space", () => { setApp({ spaceId: "a" }); reads.at(-1)!.resolve(STATE); }],
  ["Calendar left, even if it's back", () => { setApp({ surface: "mail" }); setApp({ surface: "calendar" }); reads.at(-1)!.resolve(STATE); }],
])("opens nothing after %s", async (_, meanwhile) => {
  const asked = openAddCalendars();
  meanwhile();
  await asked;
  expect(open).not.toHaveBeenCalled();
});

it("asked with no sidebar to open it, it doesn't open when one comes", async () => {
  stop();
  const asked = openAddCalendars();
  reads.at(-1)!.resolve(STATE);
  await asked;
  stop = onAddCalendars(open);
  expect(open).not.toHaveBeenCalled();
});
