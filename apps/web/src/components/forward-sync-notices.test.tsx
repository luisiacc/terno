// @vitest-environment jsdom
import type { ForwardHomeState, ForwardSyncState } from "@terno/core";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { applyForwardSync, useForwardSync } from "~/lib/forward-sync";
import { snack } from "~/lib/snack";
import { client } from "~/rpc/connection";
import { setApp } from "~/state/app";
import { ForwardSyncNotices } from "./forward-sync-notices";

vi.mock("~/rpc/connection", () => ({ client: { call: vi.fn() } }));
vi.mock("~/lib/snack", () => ({ snack: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }), withdrawSnack: vi.fn() }));
vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

const SINCE = new Date(2026, 10, 3, 16, 0).getTime();
const home = (o: Partial<ForwardHomeState> = {}): ForwardHomeState => ({ accountId: 1, home: { self: false, device: "Studio" }, holding: false, away: null, unsure: null, devices: [], notHere: false, ...o });
const synced = (o: Partial<ForwardSyncState> = {}): ForwardSyncState => ({ accounts: [home()], rules: [], localOnly: false, ...o });
const RULE = { kind: "category" as const, id: 4, name: "Facturas", to: [{ name: "Ana", email: "ana@books.test" }], unapproved: [1], turnedOnFrom: "Studio", tooLarge: false };

let root: Root | null = null;
beforeEach(() => {
  setApp({ accounts: [{ id: 1, email: "me@example.test" } as never] });
  useForwardSync.setState({ later: new Set(), busy: new Set() });
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = null;
  document.body.innerHTML = "";
  vi.mocked(client.call).mockReset();
});

async function show(state: ForwardSyncState) {
  applyForwardSync(state);
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(<ForwardSyncNotices />));
}
/** the backend's answers by method; the state read again after an act is the one shown */
function answers(by: Record<string, unknown>) {
  vi.mocked(client.call).mockImplementation((async (method: string) => (method === "forwards.syncState" ? useForwardSync.getState().state : by[method])) as never);
}
const q = (testId: string) => document.querySelector<HTMLElement>(`[data-testid="${testId}"]`);

it("plan 321 §8: nothing while this Mac doesn't sync, or the home is confirming", async () => {
  await show({ accounts: [], rules: [], localOnly: false });
  expect(document.body.textContent).toBe("");
  applyForwardSync(synced());
  await act(async () => {});
  expect(document.body.textContent).toBe("");
});

it("a home away a day: when its forwards stopped, what taking it over forwards (by address), and Send them from this Mac takes it over", async () => {
  const forwards = [{ name: "Invoices", to: [{ name: "Ana", email: "ana@books.test" }] }, { name: "Receipts", to: [{ name: "", email: "a@x.test" }, { name: "", email: "b@x.test" }] }];
  await show(synced({ accounts: [home({ away: { device: "Studio", since: SINCE, forwards } })] }));
  const notice = q("forward-takeover")!;
  expect(notice.getAttribute("role")).toBe("group");
  expect(notice.textContent).toContain("Forwards from Studio haven’t gone out since Tue, Nov 3, 4:00 PM");
  expect(notice.textContent).toContain("This Mac would forward new mail from Invoices to ana@books.test and Receipts to a@x.test and b@x.test");
  answers({ "forwards.takeOver": { ok: true } });
  await act(async () => q("forward-takeover-take")!.click());
  expect(client.call).toHaveBeenCalledWith("forwards.takeOver", { accountId: 1 });
  expect(snack.success).toHaveBeenCalledWith("Forwards are sent from this Mac now");
  // the home came back meanwhile: said, nothing changed
  answers({ "forwards.takeOver": { ok: false } });
  await act(async () => q("forward-takeover-take")!.click());
  expect(snack).toHaveBeenCalledWith("Studio is forwarding again, so nothing changed.");
});

it("what a take-over couldn't be sure of is put to the person: Forward them, or Leave them", async () => {
  await show(synced({ accounts: [home({ home: { self: true, device: null }, unsure: { device: "Studio", count: 3, from: SINCE, to: SINCE + 3_600_000 } })] }));
  expect(q("forward-unsure")!.textContent).toContain("Up to 3 messages from Tue, Nov 3, 4:00 PM to 5:00 PM may not have been forwarded from Studio.");
  answers({ "forwards.answerTakeOver": { planned: 3 } });
  await act(async () => q("forward-unsure-forward")!.click());
  expect(client.call).toHaveBeenCalledWith("forwards.answerTakeOver", { accountId: 1, forward: true });
  await act(async () => q("forward-unsure-leave")!.click());
  expect(client.call).toHaveBeenCalledWith("forwards.answerTakeOver", { accountId: 1, forward: false });
});

it("a forward turned on from another device asks here; Not now puts it off until its accounts change", async () => {
  await show(synced({ rules: [RULE] }));
  expect(q("forward-turn-on")!.textContent).toContain("Forward new mail from Facturas to Ana was turned on from Studio. Turn it on here?");
  answers({ "forwards.approve": { ok: true } });
  await act(async () => q("forward-turn-on-button")!.click());
  expect(client.call).toHaveBeenCalledWith("forwards.approve", { rule: { kind: "category", id: 4 } });
  await act(async () => q("forward-turn-on-later")!.click());
  expect(q("forward-turn-on")).toBeNull();
  // the same rule waiting for another account asks again; so does one whose device isn't known (review G6: turned on
  // where other accounts are held), named as another device; one this Mac turned on itself waits for nothing
  applyForwardSync(synced({ rules: [{ ...RULE, unapproved: [1, 2] }, { ...RULE, id: 5, turnedOnFrom: null }, { ...RULE, id: 6, unapproved: [] }] }));
  await act(async () => {});
  const asked = [...document.querySelectorAll('[data-testid="forward-turn-on"]')].map((e) => e.textContent);
  expect(asked).toHaveLength(2);
  expect(asked[1]).toContain("was turned on from another device.");
});
