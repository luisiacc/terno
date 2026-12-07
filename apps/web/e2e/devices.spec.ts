/**
 * Plan 320 §3.5, §4.3–4.4, §12: Settings → My Account → Devices. Pro is reached for real (paid at the stand-in for
 * Terno's server, started by itself); the stand-in has no share object and a pairing needs a second Mac, so past "off"
 * the backend's Devices is scripted here (its answers and its `devices` events). Pairing itself is the backend's own
 * suite (packages/backend/src/sync/devices.test.ts, two Macs over a fake share object).
 */
import type { DevicesState, PairingView } from "@terno/core";
import { E2E_NOW } from "./constants";
import { axeBothModes, expect, imapForm, test } from "./fixtures";

const opener = (p: Partial<PairingView>): PairingView => ({ role: "opener", phase: "showing", code: null, until: null, added: null, failure: null, ...p });

test.describe("Devices", () => {
  test.use({ backendOptions: { ownerClaims: true, pro: true } });

  test("under Pro: off, adding a device step by step, then paired with its list and switches; axe-clean light and dark", async ({ app: page, server }) => {
    const settings = page.getByTestId("settings-dialog");
    const group = page.getByTestId("devices-group");
    // an owner, so a paid purchase starts by itself
    await page.getByTestId("sidebar").getByText("Add account").click();
    await imapForm(page);
    await page.getByTestId("imap-email").fill("luis@fastmail.com");
    await page.getByTestId("imap-password").fill("app-password");
    await page.getByTestId("imap-submit").click();
    await expect(page.getByTestId("pro-offer")).toBeVisible();

    // Free: My Account shows no Devices
    await page.getByTestId("open-settings").click();
    await page.getByTestId("tab-account").click();
    await expect(page.getByTestId("plan-current")).toHaveAttribute("data-tier", "free");
    await expect(group).toHaveCount(0);

    // paid in the browser: Pro starts, and Devices shows this Mac alone (the real backend: nothing sent for one device)
    const as = { clientId: "devices", origin: "dev" as const };
    await server.backend.server.invoke("plan.checkout", {}, as);
    server.cloud!.pay();
    await page.getByTestId("pro-welcome-start").click();
    await expect(page.getByTestId("plan-current")).toHaveAttribute("data-tier", "pro");
    await expect(group.getByTestId("devices-off")).toBeVisible();
    await expect(group).toContainText("It’s end-to-end encrypted: Terno can’t read it, but it does see when your devices use it and how many mail accounts they share.");
    expect(server.cloud!.calls.filter((c) => c.path.startsWith("/v1/share/"))).toEqual([]);
    await axeBothModes(page, "[data-testid=devices-group]");

    // from here the backend's Devices is scripted: its answers, then its events
    const devices = server.backend.devices;
    const off = await devices.state();
    expect(off.status).toBe("off");
    const say = (state: DevicesState) => server.backend.server.emit("devices", state);
    const at = (pairing: Partial<PairingView>): DevicesState => ({ ...off, pairing: opener(pairing) });
    devices.add = async () => at({ code: "482913", until: E2E_NOW + 300_000 });
    devices.cancelPairing = () => off;

    await group.getByTestId("devices-add").click();
    await expect(group.getByTestId("devices-code")).toHaveText("482 913");
    await expect(group.getByTestId("devices-pairing")).toContainText("On your other device, open Settings → My Account → Devices and type 482 913. This code works for 5 minutes.");
    await axeBothModes(page, "[data-testid=devices-group]");
    say(at({ phase: "entering" }));
    await expect(group.getByTestId("devices-pairing")).toContainText("A device is entering the code…");
    // Cancel: this Mac's side ends, and focus is back on Add a device
    await group.getByTestId("devices-pairing-cancel").click();
    await expect(group.getByTestId("devices-pairing")).toHaveCount(0);
    await expect(group.getByTestId("devices-add")).toBeFocused();

    // added, then paired: This Mac first, the other with its dates, the switches, the note after joining
    const paired: DevicesState = {
      ...off,
      status: "paired",
      switches: { shareAiWork: true, syncSettings: true },
      restoreUntil: E2E_NOW + 30 * 86_400_000,
      devices: [
        { installId: off.self.installId ?? "inst_selfself", name: off.self.name, addedAt: E2E_NOW - 3 * 86_400_000, seenAt: E2E_NOW, self: true },
        { installId: "inst_laptop01", name: "Laptop", addedAt: E2E_NOW - 86_400_000, seenAt: E2E_NOW - 60_000, self: false },
      ],
    };
    say({ ...paired, pairing: opener({ phase: "added", added: "Laptop" }) });
    await expect(group.getByTestId("devices-pairing")).toContainText("Laptop was added.");
    await group.getByTestId("devices-pairing-done").click();
    say(paired);
    await expect(group.getByTestId("devices-row")).toHaveCount(2);
    await expect(group.getByTestId("devices-row").first()).toContainText("This Mac");
    await expect(group.getByTestId("devices-row").nth(1)).toContainText("Last seen today");
    await expect(group.getByTestId("devices-sync-settings")).toContainText("Window size, downloads and network settings stay per device.");
    await expect(group.getByTestId("devices-joined")).toContainText("This Mac now uses the settings from your other devices.");
    await axeBothModes(page, "[data-testid=devices-group]");

    // Remove asks first, Cancel the default; nothing is removed on Esc
    await group.getByTestId("devices-remove").click();
    const confirm = page.getByTestId("devices-remove-confirm");
    await expect(confirm).toContainText("Remove Laptop?");
    await expect(confirm.getByRole("button", { name: "Cancel" })).toBeFocused();
    await axeBothModes(page, "[data-testid=devices-remove-confirm]");
    await page.keyboard.press("Escape");
    await expect(confirm).toHaveCount(0);
    await expect(settings).toBeVisible();
  });
});
