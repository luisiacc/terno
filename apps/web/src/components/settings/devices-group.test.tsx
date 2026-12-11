// @vitest-environment jsdom
/** Plan 320 §3.5, §4.3–4.4, §4.7, §12 (plan 348 §3, §6): Settings → My Account → Devices, drawn from the backend's state. */
import { DEVICES_UNAVAILABLE, type DevicesState, type JoiningView, type PairingView } from "@terno/core";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
// jsdom lays nothing out: Devices brought into view for the main window's Not you?
Element.prototype.scrollIntoView = () => {};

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
const { MainDevicesNotices } = await import("../devices-notices");
const { useDevicesAsk } = await import("~/lib/devices");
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
/** a time as the banners say it ("today at 3:04 PM") */
const clock = (ms: number) => new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" }).format(ms);
const opening = (p: Partial<PairingView>): PairingView => ({ role: "opener", phase: "showing", code: null, until: null, added: null, failure: null, ...p });
const joiningAs = (p: Partial<JoiningView>): JoiningView => ({ phase: "waiting", offerCode: false, codeShowing: false, failure: null, ...p });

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

async function show(state: DevicesState, what: React.ReactNode = <DevicesGroup />) {
  shown = state;
  await act(async () => {
    useApp.setState({ devices: state });
    root.render(what);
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
  useDevicesAsk.setState({ ask: null, notMe: false });
  await act(async () => root.render(null));
});

describe("plan 320: Devices in My Account", () => {
  it("shows only under Pro, or to say syncing stopped; asks the backend as it opens; a list, never a place to add a device", async () => {
    for (const status of ["unavailable", "signedOut", "notPro"] as const) {
      await show({ ...OFF, status });
      expect(q("devices-group")).toBeNull();
    }
    await show(OFF);
    expect(calls("devices.state").length).toBeGreaterThan(0);
    expect(q("devices-group")!.textContent).toContain("Terno can’t read it, but it does see when your devices use it and how many mail accounts they share. A device you sign in on joins through your own mailbox");
    expect(text("devices-off")).toBe("Only this MacSign in to your Terno account on another device and it joins by itself.");
    expect(q("devices-group")!.querySelectorAll("button")).toHaveLength(0);
    await show({ ...PAIRED, status: "lapsed" });
    expect(text("devices-stopped")).toBe("Syncing stopped because Pro ended. Each device keeps what it has.");
  });

  it("§4.7 item 5: the code prompt shows by itself, then the pairing's steps; Cancel ends this Mac's side; a failed try offers to sign out every other device", async () => {
    await show(PAIRED);
    await hear({ ...PAIRED, pairing: opening({ code: "48291305", until: NOW + 300_000 }) });
    const prompt = q("devices-pairing", q("devices-group")!)!;
    expect(prompt.getAttribute("role")).toBe("group");
    // the code once, in large type (the staging run: it was in the sentence too)
    expect(prompt.textContent).toContain("A new device wants to sync with your Terno account. Type this code on it within 5 minutes.");
    expect(prompt.textContent!.split("4829 1305")).toHaveLength(2);
    expect(text("devices-code")).toBe("4829 1305");
    // a join that says when it asked: the prompt names that sign-in, so a person can tell it's theirs
    await hear({ ...PAIRED, pairing: opening({ code: "48291305", until: NOW + 300_000, asked: NOW - 60_000 }) });
    expect(q("devices-pairing")!.textContent).toContain(`A device asked to sync with your Terno account today at ${clock(NOW - 60_000)}. Type this code on it within 5 minutes.`);
    expect(text("devices-code-warning")).toBe("A device you add can read AI results for the mail accounts on all your devices, and change your settings, categories and filters.");
    await hear({ ...PAIRED, pairing: opening({ phase: "entering" }) });
    expect(q("devices-pairing")!.textContent).toContain("A device is entering the code…");
    answers.set("devices.cancelPairing", () => PAIRED);
    await click("devices-pairing-cancel");
    expect(calls("devices.cancelPairing")).toHaveLength(1);
    expect(q("devices-pairing")).toBeNull();

    await hear({ ...PAIRED, pairing: opening({ phase: "added", added: "Laptop" }) });
    expect(q("devices-pairing")!.textContent).toContain("Laptop was added.");

    await hear({ ...PAIRED, pairing: opening({ phase: "failed", failure: "mismatch" }) });
    expect(text("devices-pairing-failed")).toBe("That code didn’t match. Try again on your other device.");
    expect(q("devices-sign-out-others")).toBeNull();

    await hear({ ...PAIRED, pairing: opening({ phase: "failed", failure: "tryFailed" }) });
    expect(text("devices-pairing-failed")).toBe("That didn’t work. If you didn’t just type this code on your other device, someone else may be signed in to your Terno account.");
    answers.set("devices.signOutOthers", () => ({ ended: 2 }));
    await click("devices-sign-out-others");
    await settle();
    expect(calls("devices.signOutOthers")).toHaveLength(1);
    expect(snack).toHaveBeenCalledWith("2 other devices were signed out. Each needs a code to sign in again.");
  });

  it("§4.7 item 7: That's not me ends the join and offers Sign out all other devices, a code to the account first when asked", async () => {
    await show({ ...PAIRED, pairing: opening({ code: "48291305" }) });
    answers.set("devices.notMe", () => PAIRED);
    await click("devices-not-me-button");
    await settle();
    expect(calls("devices.notMe")).toHaveLength(1);
    expect(q("devices-pairing")).toBeNull();
    expect(text("devices-not-me")).toContain("The new device wasn’t added. If someone else signed in to your Terno account, sign out all other devices.");
    let first = true;
    answers.set("devices.signOutOthers", () => {
      if (first) {
        first = false;
        throw refusal("Confirm it’s you first.", { share: "stepUp", stepUp: true });
      }
      return { ended: 1 };
    });
    answers.set("devices.sendCode", () => ({ email: "ana@gmail.com" }));
    answers.set("devices.verifyCode", () => ({ ...PAIRED, stepUpUntil: NOW + 600_000 }));
    await click("devices-sign-out-others");
    await settle();
    expect(q("devices-step-up")).not.toBeNull();
    await click("pro-confirm-send");
    await type("pro-confirm-code", "123456");
    await click("pro-confirm-submit");
    await settle();
    expect(calls("devices.signOutOthers")).toHaveLength(2);
    expect(snack).toHaveBeenCalledWith("1 other device was signed out. It needs a code to sign in again.");
    expect(q("devices-not-me")).toBeNull();
  });

  it("§4.7 item 5: the code showing on another device, with Show code here; a join that couldn't be confirmed warns with Sign out all other devices", async () => {
    await show({ ...PAIRED, codeShownOn: { installId: "inst_lap00001", name: null } });
    // named from the account's list while its own notice has no name
    expect(text("devices-code-shown-on")).toContain("The code is showing on Laptop.");
    answers.set("devices.showCodeHere", () => ({ ...PAIRED, pairing: opening({ code: "77120466" }) }));
    await click("devices-show-code-here");
    await settle();
    expect(calls("devices.showCodeHere")).toHaveLength(1);
    expect(text("devices-code")).toBe("7712 0466");
    expect(q("devices-code-shown-on")).toBeNull();
    await hear({ ...PAIRED, codeShownOn: { installId: "inst_gone0001", name: null } });
    expect(text("devices-code-shown-on")).toContain("The code is showing on another of your devices.");

    await hear({ ...PAIRED, suspected: true });
    expect(text("devices-suspected")).toContain("A device asked to join your Terno account, but Terno couldn’t confirm it.");
    answers.set("devices.signOutOthers", () => ({ ended: 2 }));
    await click("devices-suspected-sign-out");
    await settle();
    expect(calls("devices.signOutOthers")).toHaveLength(1);
  });

  it("§4.7 item 7: this Mac joining by itself: adding, waiting with Use a code instead after a while, a code to the account first, or why it stopped", async () => {
    await show({ ...OFF, joining: joiningAs({ phase: "adding" }) });
    expect(q("devices-off")).toBeNull();
    expect(text("devices-joining")).toBe("Adding this device to your Terno account…");
    await hear({ ...OFF, joining: joiningAs({ phase: "waiting" }) });
    expect(text("devices-joining")).toBe("Waiting for one of your other devices. It needs to be on, with Terno open.");
    expect(q("devices-use-code")).toBeNull();
    await hear({ ...OFF, joining: joiningAs({ phase: "waiting", offerCode: true }) });
    answers.set("devices.useCode", () => ({ ...OFF, joining: joiningAs({ phase: "code" }) }));
    await click("devices-use-code");
    expect(calls("devices.useCode")).toHaveLength(1);
    expect(q("devices-join")).not.toBeNull();

    // refused for an older sign-in: a code to the account, then the join asks again
    await hear({ ...OFF, joining: joiningAs({ phase: "stepUp" }) });
    expect(q("devices-joining")!.textContent).toContain("Adding this device needs a code sent to your Terno account’s address.");
    answers.set("devices.sendCode", () => ({ email: "ana@gmail.com" }));
    answers.set("devices.verifyCode", () => ({ ...OFF, joining: joiningAs({ phase: "stepUp" }), stepUpUntil: NOW + 600_000 }));
    answers.set("devices.joinAgain", () => ({ ...OFF, joining: joiningAs({ phase: "waiting" }) }));
    await click("pro-confirm-send");
    await type("pro-confirm-code", "123456");
    await click("pro-confirm-submit");
    await settle();
    expect(calls("devices.joinAgain")).toHaveLength(1);
    expect(q("devices-joining")!.getAttribute("data-phase")).toBe("waiting");

    // a day without an answer: Try again, and Start over
    await hear({ ...OFF, joining: joiningAs({ phase: "failed", offerCode: true, failure: "expired" }) });
    expect(q("devices-joining")!.textContent).toContain("Your other devices didn’t answer.");
    expect(q("devices-start-over")).not.toBeNull();
    await click("devices-join-again");
    expect(calls("devices.joinAgain")).toHaveLength(2);
    // couldn't be confirmed through the mailbox: a code, never the mailbox again
    await hear({ ...OFF, joining: joiningAs({ phase: "failed", offerCode: true, failure: "mailbox" }) });
    expect(q("devices-joining")!.textContent).toContain("Terno couldn’t add this device through your mailbox. Use a code instead.");
    expect(q("devices-join-again")).toBeNull();
    expect(q("devices-use-code")).not.toBeNull();
  });

  it("§4.7 item 5, this Mac with a code: one field, sent at the eighth digit; a refusal is said and the field cleared; then This device is synced", async () => {
    await show({ ...OFF, joining: joiningAs({ phase: "code", codeShowing: false }) });
    expect(q("devices-join")!.textContent).toContain("Type the code shown on your other device. If it isn’t showing, open Terno there and go to Settings → My Account → Devices.");
    await hear({ ...OFF, joining: joiningAs({ phase: "code", codeShowing: true }) });
    expect(q("devices-join")!.textContent).not.toContain("If it isn’t showing");
    answers.set("devices.enterCode", () => {
      throw refusal("That code didn’t match. Try again on your other device.", { pairing: "mismatch" });
    });
    await type("devices-join-code", "48 29a130");
    expect(q<HTMLInputElement>("devices-join-code")!.value).toBe("4829130");
    expect(calls("devices.enterCode")).toHaveLength(0);
    await type("devices-join-code", "48291305");
    await settle();
    expect(calls("devices.enterCode")).toEqual([{ code: "48291305" }]);
    expect(text("devices-join-error")).toBe("That code didn’t match. Try again on your other device.");
    expect(q<HTMLInputElement>("devices-join-code")!.value).toBe("");

    answers.set("devices.enterCode", () => ({ ...PAIRED, pairing: { role: "joiner", phase: "added", code: null, until: null, added: "Studio", failure: null } }));
    await type("devices-join-code", "77120466");
    await settle();
    expect(q("devices-join")!.textContent).toContain("This device is synced with your other devices.");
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
    expect(text("devices-joined")).toContain("This Mac now uses the settings from your other devices. 200 snippets is the most Terno keeps; the 12 oldest from this device weren’t added.Use this Mac’s settings instead");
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
    expect(confirm.textContent).toContain("Removing it stops it getting anything new. What it already has stays on it.");
    expect(confirm.textContent).toContain("This also changes the key; your other devices rejoin by themselves.");
    expect(q("devices-remove-lost")!.getAttribute("aria-checked")).toBe("false");
    expect(calls("devices.remove")).toHaveLength(0);
    await click("devices-remove-lost");
    answers.set("devices.remove", () => PAIRED);
    await click("devices-remove-confirm-confirm");
    await settle();
    expect(calls("devices.remove")).toEqual([{ installId: "inst_lap00001", lostOrStolen: true }]);

    await click("devices-start-over");
    const over = q("devices-start-over-confirm")!;
    expect(over.textContent).toContain("Your other devices will sign in again and join with a code shown here. Nothing on them is deleted.");
    expect([...q("devices-start-over-list")!.querySelectorAll("li")].map((li) => li.textContent)).toEqual(["AirNot seen since it was added", "LaptopLast seen today"]);
    answers.set("devices.startOver", () => PAIRED);
    await click("devices-start-over-confirm-confirm");
    await settle();
    expect(calls("devices.startOver")).toHaveLength(1);
  });

  it("§4.7 item 7 (the staging run): one device added is a banner saying when; several are one banner, each marked New on the list; Not you? opens Remove with It was lost or stolen chosen", async () => {
    const added = [
      { installId: "inst_lap00001", name: "Laptop", at: NOW },
      { installId: "inst_new00001", name: null, at: NOW },
    ];
    await show({ ...PAIRED, added });
    expect(q("devices-added")).toBeNull();
    const many = q("devices-added-many", q("devices-group")!)!;
    expect(many.textContent).toContain("2 devices were added to your Terno account.");
    expect(many.textContent).toContain("They’re marked New below. If one wasn’t you, remove it.");
    // the list is just below: no Review here
    expect(q("devices-added-review")).toBeNull();
    const rows = [...document.querySelectorAll('[data-testid="devices-row"]')].map((r) => r.textContent);
    expect(rows).toContain("LaptopNew · Added Nov 12 · Last seen todayRemove");
    // one added that has left again (not on the list) keeps its row, its time and Remove (the Codex review)
    expect(rows.at(-1)).toBe(`Another deviceNew · Added ${new Intl.DateTimeFormat("en-US", { day: "numeric", month: "short" }).format(NOW)} · No longer syncedRemove`);
    // Remove on a device marked New is Not you?'s: It was lost or stolen chosen
    await act(async () => document.querySelector<HTMLElement>('[aria-label="Remove Laptop"]')!.click());
    expect(q("devices-remove-lost")!.getAttribute("aria-checked")).toBe("true");
    await act(async () => q("devices-remove-confirm")!.querySelector<HTMLElement>("button")!.click());
    // closing the one banner dismisses each
    answers.set("devices.dismissAdded", (p) => ({ ...PAIRED, added: added.filter((a) => a.installId !== (p as { installId: string }).installId && calls("devices.dismissAdded").length < 2) }));
    await act(async () => many.querySelector<HTMLElement>('[data-testid="devices-added-dismiss"]')!.click());
    await settle();
    expect(calls("devices.dismissAdded")).toEqual([{ installId: "inst_lap00001" }, { installId: "inst_new00001" }]);

    await show({ ...PAIRED, added: added.slice(1) });
    const notices = [...q("devices-group")!.querySelectorAll('[data-testid="devices-added"]')];
    expect(notices.map((n) => n.querySelector("p")?.textContent)).toEqual([`A device was added to your Terno account today at ${clock(NOW)}.`]);
    expect(notices[0]!.querySelector('[data-testid="devices-added-dismiss"]')!.getAttribute("aria-label")).toBe("Dismiss");

    // one not on the list yet (its name record not read): Remove still names it as a device
    await click("devices-added-not-you");
    const confirm = q("devices-remove-confirm")!;
    expect(confirm.textContent).toContain("Remove Another device?");
    expect(q("devices-remove-lost")!.getAttribute("aria-checked")).toBe("true");
    answers.set("devices.remove", () => PAIRED);
    await click("devices-remove-confirm-confirm");
    await settle();
    expect(calls("devices.remove")).toEqual([{ installId: "inst_new00001", lostOrStolen: true }]);
  });

  it("§4.7 item 7, the main window's banners: Not you? opens Settings → My Account, where Devices opens Remove with It was lost or stolen chosen", async () => {
    await show({ ...PAIRED, added: [{ installId: "inst_lap00001", name: "Laptop", at: NOW }] }, <MainDevicesNotices />);
    expect(text("devices-added")).toContain(`Laptop was added to your Terno account today at ${clock(NOW)}.`);
    await click("devices-added-not-you");
    expect(useApp.getState().dialog).toBe("settings");
    expect(useApp.getState().settingsTab).toBe("account");
    expect(useDevicesAsk.getState().ask).toEqual({ remove: "inst_lap00001" });
    await act(async () => root.render(<DevicesGroup />));
    expect(useDevicesAsk.getState().ask).toBeNull();
    expect(q("devices-remove-confirm")!.textContent).toContain("Remove Laptop?");
    expect(q("devices-remove-lost")!.getAttribute("aria-checked")).toBe("true");
    await act(async () => useApp.setState({ dialog: null }));

    // nothing to say: nothing drawn
    await show(PAIRED, <MainDevicesNotices />);
    expect(host.childElementCount).toBe(0);
  });

  it("the staging run: the main window's several added devices are one banner whose Review opens Devices; two Macs of one name say when each was added", async () => {
    const twins: DevicesState = {
      ...PAIRED,
      devices: [
        { installId: "inst_self0001", name: "Studio", addedAt: NOV_12, seenAt: NOW, self: true },
        { installId: "inst_mac00001", name: "Studio", addedAt: NOW - 60_000, seenAt: NOW, self: false },
        { installId: "inst_mac00002", name: "Studio", addedAt: NOW, seenAt: NOW, self: false },
      ],
      added: [
        { installId: "inst_mac00001", name: "Studio", at: NOW - 60_000 },
        { installId: "inst_mac00002", name: "Studio", at: NOW },
      ],
    };
    await show(twins, <MainDevicesNotices />);
    expect(document.querySelectorAll('[data-testid="devices-added-many"]')).toHaveLength(1);
    await click("devices-added-review");
    expect(useApp.getState().dialog).toBe("settings");
    expect(useApp.getState().settingsTab).toBe("account");
    await act(async () => root.render(<DevicesGroup />));
    expect(useDevicesAsk.getState().ask).toBeNull();
    const rows = [...document.querySelectorAll('[data-testid="devices-row"]')].map((r) => r.textContent);
    // This Mac is one of the three of that name too
    expect(rows).toEqual([
      `This MacStudio · Added on Nov 12 at ${clock(NOV_12)}`,
      `StudioNew · Added today at ${clock(NOW - 60_000)} · Last seen todayRemove`,
      `StudioNew · Added today at ${clock(NOW)} · Last seen todayRemove`,
    ]);
    await act(async () => useApp.setState({ dialog: null }));
  });

  it("the code review, G12: the code shown elsewhere and the unconfirmed join can be dismissed; the main window says when this Mac's own join needs the person, opening Devices", async () => {
    await show({ ...PAIRED, codeShownOn: { installId: "inst_lap00001", name: null }, suspected: true }, <MainDevicesNotices />);
    answers.set("devices.dismissNotice", (p) => ({ ...shown, ...((p as { notice: string }).notice === "suspected" ? { suspected: false } : { codeShownOn: null }) }));
    await click("devices-code-shown-on-dismiss");
    await settle();
    expect(calls("devices.dismissNotice")).toEqual([{ notice: "codeShownOn" }]);
    expect(q("devices-code-shown-on")).toBeNull();
    await click("devices-suspected-dismiss");
    await settle();
    expect(calls("devices.dismissNotice")).toEqual([{ notice: "codeShownOn" }, { notice: "suspected" }]);
    expect(q("devices-suspected")).toBeNull();

    // this Mac's own join: waiting needs nothing; a code, a code to the account, or a stop does
    await show({ ...OFF, joining: joiningAs({ phase: "waiting" }) }, <MainDevicesNotices />);
    expect(q("devices-joining-banner")).toBeNull();
    for (const joining of [joiningAs({ phase: "code" }), joiningAs({ phase: "stepUp" }), joiningAs({ phase: "failed", failure: "expired" })]) {
      await hear({ ...OFF, joining });
      expect(text("devices-joining-banner")).toContain("Finish adding this device to your Terno account.");
    }
    await click("devices-joining-open");
    expect(useApp.getState().dialog).toBe("settings");
    expect(useApp.getState().settingsTab).toBe("account");
    await act(async () => useApp.setState({ dialog: null }));
  });

  it("the code review, G11, G14: the mailbox's failure stays said beside the code field; a join the other side stopped says so, with Try again", async () => {
    await show({ ...OFF, joining: joiningAs({ phase: "code", failure: "mailbox" }) });
    expect(text("devices-join-mailbox-failed")).toBe("Terno couldn’t add this device through your mailbox. Use a code instead.");
    expect(q("devices-join-code")).not.toBeNull();
    await hear({ ...OFF, joining: joiningAs({ phase: "code" }) });
    expect(q("devices-join-mailbox-failed")).toBeNull();
    await hear({ ...OFF, joining: joiningAs({ phase: "failed", failure: "ended" }) });
    expect(q("devices-joining")!.textContent).toContain("Your other device stopped adding this one.");
    expect(q("devices-join-again")).not.toBeNull();
  });

  it("set up again elsewhere, or removed: says so, with no way to add from here; Start over is offered", async () => {
    await show({ ...OFF, status: "setUpElsewhere" });
    expect(q("devices-stopped-here")!.textContent).toBe("Sharing was set up again on another device.");
    expect(q("devices-start-over")).not.toBeNull();
    await show({ ...OFF, status: "removed" });
    expect(q("devices-stopped-here")!.textContent).toBe("This Mac isn’t one of your devices any more.");
  });

  it("Start over on a Mac that isn't a member: the code first, then the account's devices read and listed in the confirm; a code asked again comes back to the confirm, never straight to Start over", async () => {
    const OTHERS = [
      { installId: null, name: null, addedAt: NOV_12, seenAt: NOW, self: false },
      { installId: null, name: null, addedAt: NOV_12, seenAt: null, self: false },
    ];
    answers.set("devices.sendCode", () => ({ email: "ana@gmail.com" }));
    answers.set("devices.verifyCode", () => ({ ...OFF, status: "removed", stepUpUntil: NOW + 600_000 }));
    await show({ ...OFF, status: "removed" });
    const reads = calls("devices.list").length;
    await click("devices-start-over");
    expect(q("devices-start-over-confirm")).toBeNull();
    expect(q("devices-step-up")).not.toBeNull();
    // the backend lists the account's devices for a Mac that isn't a member once its code checked out
    answers.set("devices.list", () => ({ ...OFF, status: "removed", stepUpUntil: NOW + 600_000, devices: OTHERS }));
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
    // a code checked out earlier, run out by now
    await show({ ...OFF, status: "removed", stepUpUntil: NOW - 1_000 });
    await click("devices-start-over");
    expect(q("devices-step-up")).not.toBeNull();
    expect(calls("devices.list")).toHaveLength(0);
    // with a code that counts, the list couldn't be read: said, and no confirm over an older list
    await act(async () => root.render(null));
    await show({ ...OFF, status: "removed", stepUpUntil: NOW + 600_000 });
    answers.set("devices.list", () => {
      throw refusal("Terno’s servers can’t be reached.", { share: "unreachable" });
    });
    await click("devices-start-over");
    await settle();
    expect(calls("devices.list")).toHaveLength(1);
    expect(text("devices-error")).toBe("Terno’s servers can’t be reached.");
    expect(q("devices-start-over-confirm")).toBeNull();
    answers.set("devices.list", () => ({ ...OFF, status: "removed", stepUpUntil: NOW + 600_000, devices: [{ installId: null, name: null, addedAt: NOV_12, seenAt: NOW, self: false }] }));
    await click("devices-start-over");
    await settle();
    expect(q("devices-start-over-confirm")).not.toBeNull();
  });

  it("Pro ended here: the devices are still listed with Remove, and Start over is offered", async () => {
    await show({ ...PAIRED, status: "lapsed" });
    expect(document.querySelectorAll('[data-testid="devices-remove"]')).toHaveLength(2);
    expect(q("devices-start-over")).not.toBeNull();
  });
});
