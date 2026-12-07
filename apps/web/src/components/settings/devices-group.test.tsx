// @vitest-environment jsdom
/** Plan 320 §3.5, §4.3–4.4, §12 (plan 348 §3, §6): Settings → My Account → Devices, drawn from the backend's state. */
import { DEVICES_UNAVAILABLE, type DevicesState, type PairingView } from "@terno/core";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });

/** what each method answers (a state, or a refusal thrown as the RPC client throws it) */
const answers = new Map<string, (params: unknown) => unknown>();
const call = vi.fn(async (method: string, params?: unknown): Promise<unknown> => {
  const answer = answers.get(method);
  if (answer) return answer(params);
  if (method === "plan.watchCode") return { watching: false };
  return shown;
});
vi.mock("~/rpc/connection", () => ({ client: { call, on: () => () => {}, connectionVersion: 1 } }));
const snack = vi.fn();
vi.mock("~/lib/snack", () => ({ snack: Object.assign(snack, { success: snack, error: snack }) }));

const { DevicesGroup } = await import("./devices-group");
const { useApp } = await import("~/state/app");

const refusal = (message: string, details: Record<string, unknown>) => Object.assign(new Error(message), { details });

const NOW = Date.now();
const NOV_12 = new Date(new Date(NOW).getFullYear(), 10, 12).getTime();
const OFF: DevicesState = { ...DEVICES_UNAVAILABLE, status: "off", account: "ana@gmail.com", self: { installId: "inst_self0001", name: "Studio" } };
const PAIRED: DevicesState = {
  ...OFF,
  status: "paired",
  switches: { shareAiWork: true, syncSettings: true },
  devices: [
    { installId: "inst_lap00001", name: "Laptop", addedAt: NOV_12, seenAt: NOW, self: false },
    { installId: "inst_self0001", name: "Studio", addedAt: NOV_12, seenAt: NOW, self: true },
    { installId: "inst_air00001", name: "Air", addedAt: NOV_12, seenAt: null, self: false },
  ],
};
const opening = (p: Partial<PairingView>): PairingView => ({ role: "opener", phase: "showing", code: null, until: null, added: null, failure: null, ...p });

/** the state as the backend has it: what `devices.state` answers as the group opens */
let shown: DevicesState = OFF;

const host = document.createElement("div");
document.body.append(host);
const root = createRoot(host);
const q = <T extends HTMLElement = HTMLElement>(id: string, within: ParentNode = document) => within.querySelector<T>(`[data-testid="${id}"]`);
const text = (id: string) => q(id)?.textContent ?? null;
const click = (id: string) => act(async () => q(id)!.click());
const calls = (method: string) => call.mock.calls.filter(([m]) => m === method).map(([, p]) => p);
const settle = () => act(async () => {});

async function show(state: DevicesState) {
  shown = state;
  await act(async () => {
    useApp.setState({ devices: state });
    root.render(<DevicesGroup />);
  });
}
/** the backend moved on (a `devices` event) */
const hear = (state: DevicesState) =>
  act(async () => {
    shown = state;
    useApp.setState({ devices: state });
  });

function type(id: string, value: string) {
  const input = q<HTMLInputElement>(id)!;
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  return act(async () => {
    set.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

beforeEach(async () => {
  call.mockClear();
  snack.mockClear();
  answers.clear();
  await act(async () => root.render(null));
});

describe("plan 320: Devices in My Account", () => {
  it("shows only under Pro, or to say syncing stopped; asks the backend as it opens", async () => {
    for (const status of ["unavailable", "signedOut", "notPro"] as const) {
      await show({ ...OFF, status });
      expect(q("devices-group")).toBeNull();
    }
    await show(OFF);
    expect(calls("devices.state").length).toBeGreaterThan(0);
    expect(q("devices-group")!.textContent).toContain("Terno can’t read it, but it does see when your devices use it and how many mail accounts they share.");
    expect(q("devices-add-this")!.textContent).toBe("Add this device");
    expect(q("devices-add")!.textContent).toBe("Add a device");
    await show({ ...PAIRED, status: "lapsed" });
    expect(text("devices-stopped")).toBe("Syncing stopped because Pro ended. Each device keeps what it has.");
    expect(q("devices-add")).toBeNull();
  });

  it("Add a device: a code to the Terno account first, then the action again, then the code grouped with what to do and what it allows", async () => {
    let first = true;
    answers.set("devices.add", () => {
      if (first) {
        first = false;
        throw refusal("Confirm it’s you first.", { share: "stepUp", stepUp: true });
      }
      return { ...OFF, pairing: opening({ code: "482913", until: NOW + 300_000 }) };
    });
    answers.set("devices.sendCode", () => ({ email: "ana@gmail.com" }));
    answers.set("devices.verifyCode", () => ({ ...OFF, stepUpUntil: NOW + 600_000 }));
    await show(OFF);
    await click("devices-add");
    expect(q("devices-step-up")!.textContent).toContain("ana@gmail.com");
    await click("pro-confirm-send");
    expect(calls("devices.sendCode")).toHaveLength(1);
    expect(calls("plan.sendCode")).toHaveLength(0);
    await type("pro-confirm-code", "123456");
    await click("pro-confirm-submit");
    await settle();
    expect(calls("devices.verifyCode")).toEqual([{ code: "123456" }]);
    expect(calls("devices.add")).toHaveLength(2);
    expect(q("devices-step-up")).toBeNull();
    expect(text("devices-code")).toBe("482 913");
    expect(q("devices-pairing")!.textContent).toContain("On your other device, open Settings → My Account → Devices and type 482 913. This code works for 5 minutes.");
    expect(text("devices-code-warning")).toBe("A device you add can read AI results for the mail accounts on all your devices, and change your settings, categories and filters.");
  });

  it("follows the pairing's steps; Cancel ends this Mac's side; a failed try offers to sign out every other device", async () => {
    await show({ ...OFF, pairing: opening({ code: "482913" }) });
    await hear({ ...OFF, pairing: opening({ phase: "entering" }) });
    expect(q("devices-pairing")!.textContent).toContain("A device is entering the code…");
    answers.set("devices.cancelPairing", () => OFF);
    await click("devices-pairing-cancel");
    expect(calls("devices.cancelPairing")).toHaveLength(1);
    expect(q("devices-pairing")).toBeNull();
    expect(document.activeElement).toBe(q("devices-add"));

    await hear({ ...PAIRED, pairing: opening({ phase: "added", added: "Laptop" }) });
    expect(q("devices-pairing")!.textContent).toContain("Laptop was added.");

    await hear({ ...OFF, pairing: opening({ phase: "failed", failure: "mismatch" }) });
    expect(text("devices-pairing-failed")).toBe("That code didn’t match. Try again on your other device.");
    expect(q("devices-new-code")).not.toBeNull();

    await hear({ ...OFF, pairing: opening({ phase: "failed", failure: "tryFailed" }) });
    expect(text("devices-pairing-failed")).toBe("That didn’t work. If you didn’t just type this code on your other device, someone else may be signed in to your Terno account.");
    answers.set("devices.signOutOthers", () => ({ ended: 2 }));
    await click("devices-sign-out-others");
    await settle();
    expect(calls("devices.signOutOthers")).toHaveLength(1);
    expect(snack).toHaveBeenCalledWith("2 other devices were signed out. Each needs a code to sign in again.");
  });

  it("Add this device: one field, sent at the sixth digit; a refusal is said and the field cleared; then This Mac was added", async () => {
    await show(OFF);
    await click("devices-add-this");
    expect(document.activeElement).toBe(q("devices-join-code"));
    answers.set("devices.join", () => {
      throw refusal("That code didn’t match. Try again on your other device.", { pairing: "mismatch" });
    });
    await type("devices-join-code", "48 29a1");
    expect(q<HTMLInputElement>("devices-join-code")!.value).toBe("48291");
    expect(calls("devices.join")).toHaveLength(0);
    await type("devices-join-code", "482913");
    await settle();
    expect(calls("devices.join")).toEqual([{ code: "482913" }]);
    expect(text("devices-join-error")).toBe("That code didn’t match. Try again on your other device.");
    expect(q<HTMLInputElement>("devices-join-code")!.value).toBe("");

    answers.set("devices.join", () => ({ ...PAIRED, pairing: { role: "joiner", phase: "added", code: null, until: null, added: "Studio", failure: null } }));
    await type("devices-join-code", "771204");
    await settle();
    expect(q("devices-join")!.textContent).toContain("This Mac was added.");
    answers.set("devices.cancelPairing", () => PAIRED);
    await click("devices-join-done");
    expect(q("devices-join")).toBeNull();
  });

  it("paired: This Mac first, then the others by name with when each was added and last seen; the switches; the first-join note; the local guard", async () => {
    await show({ ...PAIRED, restoreUntil: NOW + 86_400_000, notAdded: [{ kind: "snippet", count: 12 }, { kind: "aKindWithNoLine", count: 3 }], aloneUntil: NOW + 3_600_000 });
    const rows = [...document.querySelectorAll('[data-testid="devices-row"]')].map((r) => r.textContent);
    expect(rows).toEqual(["This MacStudio · Added Nov 12", "AirAdded Nov 12 · Not seen since it was addedRemove", "LaptopAdded Nov 12 · Last seen todayRemove"]);
    expect(q("devices-sync-settings")!.textContent).toContain("Window size, downloads and network settings stay per device.");
    answers.set("devices.setSwitch", () => ({ ...useApp.getState().devices, switches: { shareAiWork: false, syncSettings: true } }));
    await click("devices-share-ai-switch");
    expect(calls("devices.setSwitch")).toEqual([{ switch: "shareAiWork", on: false }]);
    expect(q("devices-share-ai-switch")!.getAttribute("aria-checked")).toBe("false");
    expect(text("devices-joined")).toContain("This Mac now uses the settings from your other devices. 200 snippets is the most Terno keeps; the 12 oldest from this Mac weren’t added.Use this Mac’s settings instead");
    answers.set("devices.restoreOwnSettings", () => PAIRED);
    await click("devices-restore");
    await settle();
    expect(calls("devices.restoreOwnSettings")).toHaveLength(1);
    expect(snack).toHaveBeenCalledTimes(1);
    expect(q("devices-joined")).toBeNull();
    await hear({ ...PAIRED, aloneUntil: NOW + 3_600_000 });
    expect(text("devices-alone")).toBe("This device shared a lot of AI work today, so it’s working on its own until tomorrow.");
  });

  it("Remove asks first, with It was lost or stolen; Start over lists the others and when each was last seen", async () => {
    await show(PAIRED);
    const removes = document.querySelectorAll<HTMLElement>('[data-testid="devices-remove"]');
    expect(removes[1]!.getAttribute("aria-label")).toBe("Remove Laptop");
    await act(async () => removes[1]!.click());
    const confirm = q("devices-remove-confirm")!;
    expect(confirm.textContent).toContain("Remove Laptop?");
    expect(confirm.textContent).toContain("This also changes the key, so your other devices will ask to be added again. Everything already on them stays.");
    expect(calls("devices.remove")).toHaveLength(0);
    await click("devices-remove-lost");
    answers.set("devices.remove", () => PAIRED);
    await click("devices-remove-confirm-confirm");
    await settle();
    expect(calls("devices.remove")).toEqual([{ installId: "inst_lap00001", lostOrStolen: true }]);

    await click("devices-start-over");
    const over = q("devices-start-over-confirm")!;
    expect(over.textContent).toContain("Your other devices will need to be added again. Nothing on them is deleted.");
    expect([...q("devices-start-over-list")!.querySelectorAll("li")].map((li) => li.textContent)).toEqual(["AirNot seen since it was added", "LaptopLast seen today"]);
    answers.set("devices.startOver", () => PAIRED);
    await click("devices-start-over-confirm-confirm");
    await settle();
    expect(calls("devices.startOver")).toHaveLength(1);
  });

  it("set up again elsewhere, or removed: says so and offers Add this device; a refused add from an account set up elsewhere offers Start over", async () => {
    await show({ ...OFF, status: "setUpElsewhere" });
    expect(q("devices-stopped-here")!.textContent).toContain("Sharing was set up again on another device.");
    expect(q("devices-add-this")).not.toBeNull();
    await show({ ...OFF, status: "removed" });
    expect(q("devices-stopped-here")!.textContent).toContain("This Mac isn’t one of your devices any more.");

    answers.set("devices.add", () => {
      throw refusal("Your Terno account already has devices.", { share: "alreadyInitialized" });
    });
    await show(OFF);
    expect(q("devices-start-over")).toBeNull();
    await click("devices-add");
    expect(text("devices-error")).toBe("Your Terno account already has devices.");
    expect(q("devices-start-over")).not.toBeNull();
  });

  it("Start over on a Mac that isn't a member: the code first, then the account's devices read and listed in the confirm; a code asked again comes back to the confirm, never straight to Start over", async () => {
    const OTHERS = [
      { installId: null, name: null, addedAt: NOV_12, seenAt: NOW, self: false },
      { installId: null, name: null, addedAt: NOV_12, seenAt: null, self: false },
    ];
    answers.set("devices.add", () => {
      throw refusal("Your Terno account already has devices.", { share: "alreadyInitialized" });
    });
    answers.set("devices.sendCode", () => ({ email: "ana@gmail.com" }));
    answers.set("devices.verifyCode", () => ({ ...OFF, stepUpUntil: NOW + 600_000 }));
    await show(OFF);
    await click("devices-add");
    const reads = calls("devices.list").length;
    await click("devices-start-over");
    expect(q("devices-start-over-confirm")).toBeNull();
    expect(q("devices-step-up")).not.toBeNull();
    // the backend lists the account's devices for a Mac that isn't a member once its code checked out
    answers.set("devices.list", () => ({ ...OFF, stepUpUntil: NOW + 600_000, devices: OTHERS }));
    await click("pro-confirm-send");
    await type("pro-confirm-code", "123456");
    await click("pro-confirm-submit");
    await settle();
    expect(calls("devices.list").length).toBe(reads + 1);
    expect([...q("devices-start-over-list")!.querySelectorAll("li")].map((li) => li.textContent)).toEqual(["Another deviceLast seen today", "Another deviceNot seen since it was added"]);
    expect(calls("devices.startOver")).toHaveLength(0);
    // the code lapsed before the confirm: asked again, then the confirm again (Start over isn't run on its own)
    answers.set("devices.startOver", () => {
      throw refusal("Confirm it’s you first.", { share: "stepUp", stepUp: true });
    });
    await click("devices-start-over-confirm-confirm");
    await settle();
    expect(q("devices-step-up")).not.toBeNull();
    await click("pro-confirm-send");
    await type("pro-confirm-code", "123456");
    await click("pro-confirm-submit");
    await settle();
    expect(calls("devices.startOver")).toHaveLength(1);
    expect(q("devices-start-over-confirm")).not.toBeNull();
  });

  it("plan 348's review A15, G13: Start over's confirm opens only over a list read just now; a code that has run out is asked for again", async () => {
    answers.set("devices.add", () => {
      throw refusal("Your Terno account already has devices.", { share: "alreadyInitialized" });
    });
    // a code checked out earlier, run out by now
    await show({ ...OFF, stepUpUntil: NOW - 1_000 });
    await click("devices-add");
    await click("devices-start-over");
    expect(q("devices-step-up")).not.toBeNull();
    expect(calls("devices.list")).toHaveLength(0);
    // with a code that counts, the list couldn't be read: said, and no confirm over an older list
    await act(async () => root.render(null));
    await show({ ...OFF, stepUpUntil: NOW + 600_000 });
    await click("devices-add");
    answers.set("devices.list", () => {
      throw refusal("Terno’s servers can’t be reached.", { share: "unreachable" });
    });
    await click("devices-start-over");
    await settle();
    expect(calls("devices.list")).toHaveLength(1);
    expect(text("devices-error")).toBe("Terno’s servers can’t be reached.");
    expect(q("devices-start-over-confirm")).toBeNull();
    answers.set("devices.list", () => ({ ...OFF, stepUpUntil: NOW + 600_000, devices: [{ installId: null, name: null, addedAt: NOV_12, seenAt: NOW, self: false }] }));
    await click("devices-start-over");
    await settle();
    expect(q("devices-start-over-confirm")).not.toBeNull();
  });

  it("Pro ended here: the devices are still listed with Remove, and Start over is offered", async () => {
    await show({ ...PAIRED, status: "lapsed" });
    expect(document.querySelectorAll('[data-testid="devices-remove"]')).toHaveLength(2);
    expect(q("devices-start-over")).not.toBeNull();
    expect(q("devices-add")).toBeNull();
  });
});
