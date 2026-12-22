// @vitest-environment jsdom
import type { CalendarConnection } from "@terno/core";
import { expect, it, vi } from "vitest";

vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
vi.mock("~/rpc/connection", () => ({ client: { call: vi.fn(), on: () => () => {}, connectionVersion: 1 } }));
const { accountCalendars } = await import("./connect");

const connection = (grant: CalendarConnection["grant"]): CalendarConnection => ({ accountId: 1, provider: "google", grant, trouble: null, checkedAt: null });
const google = { accountId: 1, source: "google" as const };

it("says what each account has: its calendars, one press to bring them in, or why there's none", () => {
  const says = (calendars: Parameters<typeof accountCalendars>[1]["calendars"], grant: CalendarConnection["grant"] | null, dev = true) =>
    accountCalendars(1, { calendars, connections: grant ? [connection(grant)] : [] }, dev);
  expect(says([google, google, { accountId: 2, source: "google" }], "granted")).toEqual({ kind: "here", count: 2 });
  expect(says([], "granted")).toEqual({ kind: "reading" });
  // its first read met trouble, its sign-in is gone, or it has none: never reading for ever
  const first = (c: Partial<CalendarConnection>, signedOut = false) => accountCalendars(1, { calendars: [], connections: [{ ...connection("granted"), ...c }] }, true, signedOut);
  expect(first({ trouble: "failed" })).toEqual({ kind: "waiting" });
  expect(first({}, true)).toEqual({ kind: "signIn" });
  // its calendars from before are no sign that new ones come
  expect(accountCalendars(1, { calendars: [google], connections: [connection("granted")] }, true, true)).toEqual({ kind: "signIn" });
  expect(first({ checkedAt: 1 })).toEqual({ kind: "here", count: 0 });
  for (const grant of ["none", "refused"] as const) {
    expect(says([], grant)).toEqual({ kind: "add" });
    // its provider's calendars wait on a check outside Dev mode (plan 475 §3); connected ones stay
    expect(says([], grant, false)).toEqual({ kind: "later" });
  }
  expect(says([google], "granted", false)).toEqual({ kind: "here", count: 1 });
  // a subscription or a Terno calendar beside them isn't the account's own
  expect(says([{ accountId: 1, source: "feed" }, { accountId: 1, source: "local" }], "none")).toEqual({ kind: "add" });
  expect(says([{ accountId: 1, source: "local" }], null)).toEqual({ kind: "local" });
  expect(says([{ accountId: 1, source: "local", simulated: true }], null)).toEqual({ kind: "here", count: 1 });
});
