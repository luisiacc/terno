// @vitest-environment jsdom
/** Plan 532: Add calendars brings in all of an account's with one press, and never asks for a name. */
import type { CalendarConnection, CalendarState } from "@terno/core";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
const call = vi.fn(async (_method: string, _params?: unknown): Promise<unknown> => ({}));
vi.mock("~/rpc/connection", () => ({ client: { call, on: () => () => {}, connectionVersion: 1 } }));

const { AddCalendars } = await import("./add-calendar");
const { useCalendar } = await import("./state");
const { useApp } = await import("~/state/app");

const accounts = [{ id: 1, email: "ana@example.com", displayName: "Ana" }] as never;
const state = (grant: CalendarConnection["grant"], calendars: unknown[] = []) =>
  ({ enabled: true, revision: 1, calendars, connections: [{ accountId: 1, provider: "google", grant, trouble: null, checkedAt: null }] }) as CalendarState;
let root: Root;
beforeEach(async () => {
  call.mockClear();
  useApp.setState({ accounts, devAi: {} as never });
  useCalendar.setState({ state: state("none") });
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<AddCalendars first="accounts" parent={undefined} parents={[]} accounts={accounts} close={() => {}} finalFocus={() => null} />));
});
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); });
const row = () => document.querySelector<HTMLElement>("[data-testid=calendar-add-account-1]")!;

it("one press connects the account, and its row says how many came", async () => {
  expect(document.querySelector("[data-testid=calendar-add-dialog] input")).toBeNull();
  let done!: (s: CalendarState) => void;
  call.mockReturnValueOnce(new Promise((r) => (done = r)));
  await act(async () => row().querySelector("button")!.click());
  expect(call).toHaveBeenCalledWith("calendar.connect", { accountId: 1 });
  expect(row().textContent).toContain("Finish in your browser…");
  await act(async () => done(state("granted")));
  expect(row().textContent).toContain("Reading its calendars…");
  await act(async () => useCalendar.setState({ state: state("granted", [{ id: 1, accountId: 1, source: "google" }, { id: 2, accountId: 1, source: "google" }]) }));
  expect(row().textContent).toContain("2 calendars");
  expect(row().querySelector("button")).toBeNull();
  // plan 536: brought in here, the tick draws itself; the next time it's only there
  expect(row().querySelector(".drawn-tick")).not.toBeNull();
  await act(async () => root.render(null));
  await act(async () => root.render(<AddCalendars first="accounts" parent={undefined} parents={[]} accounts={accounts} close={() => {}} finalFocus={() => null} />));
  expect(row().textContent).toContain("2 calendars");
  expect(row().querySelector(".drawn-tick")).toBeNull();
});

it("a refusal is said in its row, with Try again", async () => {
  call.mockRejectedValueOnce(new Error("Google didn’t allow it."));
  await act(async () => row().querySelector("button")!.click());
  expect(row().querySelector("[role=alert]")!.textContent).toBe("Google didn’t allow it.");
  expect(row().querySelector("button")!.textContent).toBe("Try again");
});
