// @vitest-environment jsdom
import type { ForwardHomeState, ForwardSyncState } from "@terno/core";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { applyForwardSync, useForwardSync } from "~/lib/forward-sync";
import { snack } from "~/lib/snack";
import { client } from "~/rpc/connection";
import { setApp } from "~/state/app";
import { ForwardHome } from "./forward-home";

vi.mock("~/rpc/connection", () => ({ client: { call: vi.fn() } }));
vi.mock("~/lib/snack", () => ({ snack: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }), withdrawSnack: vi.fn() }));
vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

const home = (o: Partial<ForwardHomeState> = {}): ForwardHomeState => ({ accountId: 1, home: { self: true, device: null }, holding: false, away: null, unsure: null, devices: [], notHere: false, ...o });
const synced = (o: Partial<ForwardSyncState> = {}): ForwardSyncState => ({ accounts: [home()], rules: [], localOnly: false, ...o });
const RULE = { kind: "category" as const, id: 4 };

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

async function show(state: ForwardSyncState, rule: { kind: "category" | "filter"; id: number } | null = RULE) {
  applyForwardSync(state);
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(<ForwardHome rule={rule} />));
}
/** the backend's answers by method; the state read again after an act is the one shown */
function answers(by: Record<string, unknown>) {
  vi.mocked(client.call).mockImplementation((async (method: string) => (method === "forwards.syncState" ? useForwardSync.getState().state : by[method])) as never);
}
const q = (testId: string) => document.querySelector<HTMLElement>(`[data-testid="${testId}"]`);

it("plan 321 §8: nothing while this Mac doesn't sync", async () => {
  await show({ accounts: [{ ...home(), home: null }], rules: [], localOnly: false });
  expect(q("forward-home")).toBeNull();
});

it("on the home: where forwards go from, and a picker of the account's other devices that moves them there", async () => {
  answers({ "forwards.moveHome": { ok: true }, "forwards.takeOver": { ok: true }, "forwards.approve": { ok: true } });
  await show(synced({ accounts: [home({ devices: [{ installId: "inst_laptop", name: "Laptop" }] })] }));
  expect(q("forward-home-line")!.textContent).toBe("Forwards are sent from this Mac. Choose the device that’s on most.");
  const trigger = q("forward-home-picker")!;
  expect(trigger.textContent).toContain("This Mac");
  // its label names it for a screen reader
  expect(document.querySelector(`label[for="${trigger.id}"]`)?.textContent).toBe("Send forwards from");
  act(() => trigger.focus());
  for (const key of "Lap") act(() => void trigger.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })));
  await act(async () => {});
  expect(client.call).toHaveBeenCalledWith("forwards.moveHome", { accountId: 1, to: "inst_laptop" });
});

it("plan 321's final review, A2: a move that can't happen now (a forward here not finished in order) says so and when to try", async () => {
  answers({ "forwards.moveHome": { ok: false, unfinished: true } });
  await show(synced({ accounts: [home({ devices: [{ installId: "inst_laptop", name: "Laptop" }] })] }));
  const trigger = q("forward-home-picker")!;
  act(() => trigger.focus());
  for (const key of "Lap") act(() => void trigger.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })));
  await act(async () => {});
  expect(snack.error).toHaveBeenCalledWith("Forwards stay on this Mac for now: a message is still on its way here. Try moving them to Laptop again in a few minutes.");
});

it("on the home holding its queue; elsewhere, where they go from and where to change it", async () => {
  await show(synced({ accounts: [home({ holding: true })] }));
  expect(q("forward-home-holding")!.textContent).toBe("Waiting for Terno before forwarding");
  expect(q("forward-home-picker")).toBeNull();
  // no other device holds the account: nothing to choose, so the line doesn't ask for a choice (the staging run)
  expect(q("forward-home-line")!.textContent).toBe("Forwards are sent from this Mac, the only one of your devices with this account.");
  applyForwardSync(synced({ accounts: [home({ home: { self: false, device: "Studio" } })] }));
  await act(async () => {});
  expect(q("forward-home-line")!.textContent).toBe("Forwards are sent from Studio. Choose the device that’s on most. Change this on Studio.");
});

it("a home away offers the take-over; a list too long to sync, syncing off here and a rule waiting for this Mac say so", async () => {
  answers({ "forwards.moveHome": { ok: true }, "forwards.takeOver": { ok: true }, "forwards.approve": { ok: true } });
  await show({ accounts: [home({ home: { self: false, device: "Studio" }, away: { device: "Studio", since: null, forwards: [{ name: "Viajes", to: ["a", "b", "c", "d", "e", "f", "g"].map((x) => ({ name: "Trusted", email: `${x}@x.test` })) }] } })], rules: [{ ...RULE, name: "Facturas", to: [{ name: "", email: "ana@books.test" }], unapproved: [1], turnedOnFrom: "Studio", tooLarge: true }], localOnly: true });
  expect(q("forward-home-away")!.textContent).toBe("Forwards from Studio aren’t going out");
  // plan 426: what the take-over forwards from here, by address (five, then a count), as the notice says
  expect(q("forward-home-away-forwards")!.textContent).toBe("This Mac would forward new mail from Viajes to a@x.test, b@x.test, c@x.test, d@x.test, e@x.test and 2 more");
  await act(async () => q("forward-home-take")!.click());
  expect(client.call).toHaveBeenCalledWith("forwards.takeOver", { accountId: 1 });
  expect(q("forward-home-too-large")!.textContent).toBe("This list is too long to sync to your other devices. It forwards from this device only.");
  expect(q("forward-home-local")!.textContent).toBe("Your other devices may forward this too.");
  expect(q("forward-home-turn-on")!.textContent).toContain("Forward new mail from Facturas to ana@books.test was turned on from Studio.");
  await act(async () => q("forward-home-turn-on-button")!.click());
  expect(client.call).toHaveBeenCalledWith("forwards.approve", { rule: { kind: "category", id: 4 } });
});

it("plan 321 review G6, A1: a rule waiting for this Mac asks though its device isn't known; forwards sync managed offer to go from here too", async () => {
  answers({ "forwards.approve": { ok: true }, "forwards.forwardHere": { ok: true } });
  await show({ accounts: [home({ home: null, notHere: true })], rules: [{ ...RULE, name: "Facturas", to: [{ name: "", email: "ana@books.test" }], unapproved: [1], turnedOnFrom: null, tooLarge: false }], localOnly: false });
  expect(q("forward-home-turn-on")!.textContent).toContain("Forward new mail from Facturas to ana@books.test was turned on from another device.");
  expect(q("forward-home-not-here")!.textContent).toBe("Your other devices send these forwards while this Mac isn’t syncing. Your other devices may forward this too.");
  await act(async () => q("forward-home-here")!.click());
  expect(client.call).toHaveBeenCalledWith("forwards.forwardHere", { accountId: 1 });
});
