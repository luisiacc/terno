/**
 * Plan 320 §3.5, §4.3–4.4, §4.7, §12: Settings → My Account → Devices, a list (a device joins by signing in, never from
 * here), and what another device's joining asks of this Mac. Pro is reached for real (paid at the stand-in for Terno's
 * server, started by itself); the stand-in has no share object and a join needs a second Mac, so past "off" the
 * backend's Devices is scripted here (its answers and its `devices` events). Joining itself is the backend's own suite
 * (packages/backend/src/sync, two Macs over a fake share object).
 */
import type { DevicesState, PairingView } from "@terno/core";
import { E2E_NOW } from "./constants";
import { axeBothModes, expect, imapForm, test } from "./fixtures";

const SHOTS = process.env.DEVICES_SHOTS;
const opener = (p: Partial<PairingView>): PairingView => ({ role: "opener", phase: "showing", code: null, until: null, added: null, failure: null, ...p });

test.describe("Devices", () => {
  test.use({ backendOptions: { ownerClaims: true, pro: true } });

  test("under Pro: a list with no way to add; the code prompt by itself; each device added a banner with Not you?; axe-clean light and dark", async ({ app: page, server }) => {
    const settings = page.getByTestId("settings-dialog");
    const group = page.getByTestId("devices-group");
    const list = page.getByTestId("thread-list");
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

    // paid in the browser: Pro starts, and Devices shows this Mac alone (the real backend: nothing sent for one device),
    // with what to do on another device and nothing to press
    const as = { clientId: "devices", origin: "dev" as const };
    await server.backend.server.invoke("plan.checkout", {}, as);
    server.cloud!.pay();
    await page.getByTestId("pro-welcome-start").click();
    await expect(page.getByTestId("plan-current")).toHaveAttribute("data-tier", "pro");
    await expect(group.getByTestId("devices-off")).toHaveText("Only this MacSign in to your Terno account on another device and it joins by itself.");
    await expect(group.getByRole("button")).toHaveCount(0);
    await expect(group).toContainText("A device you sign in on joins through your own mailbox, so anyone who can read that mailbox, your mail provider included, can add a device: each one added shows here.");
    expect(server.cloud!.calls.filter((c) => c.path.startsWith("/v1/share/"))).toEqual([]);
    await axeBothModes(page, "[data-testid=devices-group]");

    // from here the backend's Devices is scripted: what it answers (Devices opening reads it again) and its events
    const devices = server.backend.devices;
    const off = await devices.state();
    expect(off.status).toBe("off");
    let now: DevicesState = off;
    const say = (state: DevicesState) => {
      now = state;
      server.backend.server.emit("devices", state);
    };
    devices.state = async () => now;
    devices.listNow = async () => now;
    const paired: DevicesState = {
      ...off,
      status: "paired",
      switches: { shareAiWork: true, syncSettings: true },
      devices: [
        { installId: off.self.installId ?? "inst_selfself", name: off.self.name, addedAt: E2E_NOW - 3 * 86_400_000, seenAt: E2E_NOW, self: true },
        { installId: "inst_laptop01", name: "Laptop", addedAt: E2E_NOW - 86_400_000, seenAt: E2E_NOW - 60_000, self: false },
        { installId: "inst_studio01", name: "Studio", addedAt: E2E_NOW - 2 * 86_400_000, seenAt: E2E_NOW - 3 * 86_400_000, self: false },
      ],
    };
    devices.cancelPairing = () => {
      now = paired;
      return paired;
    };

    // paired: This Mac first, the others by name with when each was added and last seen, the switches on, Start over
    say(paired);
    await expect(group.getByTestId("devices-row")).toHaveCount(3);
    await expect(group.getByTestId("devices-row").first()).toContainText("This Mac");
    await expect(group.getByTestId("devices-row").nth(1)).toContainText("Last seen today");
    await expect(group.getByTestId("devices-share-ai-switch")).toHaveAttribute("aria-checked", "true");
    await expect(group.getByTestId("devices-sync-settings-switch")).toHaveAttribute("aria-checked", "true");
    await expect(group.getByRole("button", { name: /^Add/ })).toHaveCount(0);
    await expect(group.getByTestId("devices-remove")).toHaveCount(2);
    if (SHOTS) {
      await group.screenshot({ path: `${SHOTS}/devices-group-light.png` });
      await page.emulateMedia({ colorScheme: "dark" });
      await expect(page.locator("html")).toHaveClass(/\bdark\b/);
      await group.screenshot({ path: `${SHOTS}/devices-group-dark.png` });
      await page.emulateMedia({ colorScheme: "light" });
    }
    await axeBothModes(page, "[data-testid=devices-group]");

    // Start over confirms with the others listed as the server lists them now
    await group.getByTestId("devices-start-over").click();
    const over = page.getByTestId("devices-start-over-confirm");
    await expect(over).toContainText("Your other devices will sign in again and join with a code shown here.");
    await expect(over.getByTestId("devices-start-over-list").locator("li")).toHaveText(["LaptopLast seen today", /^Studio/]);
    await page.keyboard.press("Escape");
    await expect(over).toHaveCount(0);

    // Remove asks first, Cancel the default, It was lost or stolen not chosen; nothing is removed on Esc
    await group.getByTestId("devices-remove").first().click();
    const confirm = page.getByTestId("devices-remove-confirm");
    await expect(confirm).toContainText("Remove Laptop?");
    await expect(confirm.getByRole("button", { name: "Cancel" })).toBeFocused();
    await expect(confirm.getByTestId("devices-remove-lost")).toHaveAttribute("aria-checked", "false");
    await axeBothModes(page, "[data-testid=devices-remove-confirm]");
    await page.keyboard.press("Escape");
    await expect(confirm).toHaveCount(0);
    await expect(settings).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(settings).toHaveCount(0);

    // §4.7 item 5: a device joins with a code: the prompt shows by itself, at the top of the main window
    say({ ...paired, pairing: opener({ code: "48291305", until: E2E_NOW + 300_000 }) });
    const prompt = list.getByTestId("devices-pairing");
    await expect(prompt).toContainText("A new device wants to sync with your Terno account. Type this code on it within 5 minutes.");
    await expect(prompt.getByTestId("devices-code")).toHaveText("4829 1305");
    if (SHOTS) await list.screenshot({ path: `${SHOTS}/code-prompt-light.png` });
    await axeBothModes(page, "[data-testid=thread-list] [data-testid=devices-pairing]");
    say({ ...paired, pairing: opener({ phase: "entering" }) });
    await expect(prompt).toContainText("A device is entering the code…");
    await prompt.getByTestId("devices-pairing-cancel").click();
    await expect(prompt).toHaveCount(0);

    // §4.7 item 7: a device added is a banner until dismissed, with Not you?
    const added: DevicesState = { ...paired, added: [{ installId: "inst_laptop01", name: "Laptop", at: E2E_NOW }] };
    say(added);
    const banner = list.getByTestId("devices-added");
    await expect(banner).toContainText("Laptop was added to your Terno account ");
    if (SHOTS) {
      await list.screenshot({ path: `${SHOTS}/added-banner-light.png` });
      await page.emulateMedia({ colorScheme: "dark" });
      await expect(page.locator("html")).toHaveClass(/\bdark\b/);
      await list.screenshot({ path: `${SHOTS}/added-banner-dark.png` });
      await page.emulateMedia({ colorScheme: "light" });
    }
    await axeBothModes(page, "[data-testid=thread-list] [data-testid=devices-added]");
    // Not you?: Settings → My Account opens with Remove asked, It was lost or stolen chosen
    await banner.getByTestId("devices-added-not-you").click();
    await expect(settings).toBeVisible();
    await expect(confirm).toContainText("Remove Laptop?");
    await expect(confirm.getByTestId("devices-remove-lost")).toHaveAttribute("aria-checked", "true");
    await page.keyboard.press("Escape");
    await expect(confirm).toHaveCount(0);
    // the banner at the top of Devices too
    await expect(group.getByTestId("devices-added")).toContainText("Laptop was added to your Terno account ");
    if (SHOTS) {
      await group.screenshot({ path: `${SHOTS}/devices-group-banner-light.png` });
      await page.emulateMedia({ colorScheme: "dark" });
      await expect(page.locator("html")).toHaveClass(/\bdark\b/);
      await group.screenshot({ path: `${SHOTS}/devices-group-banner-dark.png` });
      await page.emulateMedia({ colorScheme: "light" });
    }
    await axeBothModes(page, "[data-testid=devices-group]");
    // Dismiss: gone from both places
    devices.dismissAdded = async () => {
      now = paired;
      return paired;
    };
    await group.getByTestId("devices-added-dismiss").click();
    await expect(group.getByTestId("devices-added")).toHaveCount(0);
    await expect(list.getByTestId("devices-added")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(settings).toHaveCount(0);

    // the staging run: several added at once are one banner; Review opens Devices, where each is marked New
    const two: DevicesState = { ...paired, added: [{ installId: "inst_laptop01", name: "Laptop", at: E2E_NOW }, { installId: "inst_air00001", name: "Air", at: E2E_NOW }] };
    say(two);
    const many = list.getByTestId("devices-added-many");
    await expect(many).toContainText("2 devices were added to your Terno account.");
    await expect(list.getByTestId("devices-added")).toHaveCount(0);
    if (SHOTS) {
      await list.screenshot({ path: `${SHOTS}/added-many-light.png` });
      await page.emulateMedia({ colorScheme: "dark" });
      await expect(page.locator("html")).toHaveClass(/\bdark\b/);
      await list.screenshot({ path: `${SHOTS}/added-many-dark.png` });
      await page.emulateMedia({ colorScheme: "light" });
    }
    await axeBothModes(page, "[data-testid=thread-list] [data-testid=devices-added-many]");
    await many.getByTestId("devices-added-review").click();
    await expect(settings).toBeVisible();
    await expect(group.getByTestId("devices-added-many")).toContainText("They’re marked New below.");
    await expect(group.getByTestId("devices-added-review")).toHaveCount(0);
    if (SHOTS) {
      await group.screenshot({ path: `${SHOTS}/devices-group-many-light.png` });
      await page.emulateMedia({ colorScheme: "dark" });
      await expect(page.locator("html")).toHaveClass(/\bdark\b/);
      await group.screenshot({ path: `${SHOTS}/devices-group-many-dark.png` });
      await page.emulateMedia({ colorScheme: "light" });
    }
    say(paired);
    await page.keyboard.press("Escape");
    await expect(settings).toHaveCount(0);

    // the code review, G12: the code shown elsewhere and a join that couldn't be confirmed, each with its own dismiss
    devices.dismissNotice = (notice) => {
      now = notice === "suspected" ? { ...now, suspected: false } : { ...now, codeShownOn: null };
      return now;
    };
    say({ ...paired, codeShownOn: { installId: "inst_laptop01", name: "Laptop" }, suspected: true });
    await expect(list.getByTestId("devices-code-shown-on")).toContainText("The code is showing on Laptop.");
    await expect(list.getByTestId("devices-suspected")).toBeVisible();
    if (SHOTS) {
      await list.screenshot({ path: `${SHOTS}/notices-light.png` });
      await page.emulateMedia({ colorScheme: "dark" });
      await expect(page.locator("html")).toHaveClass(/\bdark\b/);
      await list.screenshot({ path: `${SHOTS}/notices-dark.png` });
      await page.emulateMedia({ colorScheme: "light" });
    }
    await axeBothModes(page, "[data-testid=thread-list] [data-testid=devices-suspected]");
    await list.getByTestId("devices-code-shown-on-dismiss").click();
    await expect(list.getByTestId("devices-code-shown-on")).toHaveCount(0);
    await list.getByTestId("devices-suspected-dismiss").click();
    await expect(list.getByTestId("devices-suspected")).toHaveCount(0);

    // this Mac's own join needing the person: said at the top of the main window, opening Devices
    say({ ...off, joining: { phase: "code", offerCode: false, codeShowing: false, failure: "mailbox" } });
    const own = list.getByTestId("devices-joining-banner");
    await expect(own).toContainText("Finish adding this device to your Terno account.");
    if (SHOTS) {
      await list.screenshot({ path: `${SHOTS}/own-join-light.png` });
      await page.emulateMedia({ colorScheme: "dark" });
      await expect(page.locator("html")).toHaveClass(/\bdark\b/);
      await list.screenshot({ path: `${SHOTS}/own-join-dark.png` });
      await page.emulateMedia({ colorScheme: "light" });
    }
    await axeBothModes(page, "[data-testid=thread-list] [data-testid=devices-joining-banner]");
    await own.getByTestId("devices-joining-open").click();
    await expect(group.getByTestId("devices-join-mailbox-failed")).toHaveText("Terno couldn’t add this device through your mailbox. Use a code instead.");
    await expect(group.getByTestId("devices-join-code")).toBeVisible();
    if (SHOTS) {
      await group.screenshot({ path: `${SHOTS}/code-field-light.png` });
      await page.emulateMedia({ colorScheme: "dark" });
      await expect(page.locator("html")).toHaveClass(/\bdark\b/);
      await group.screenshot({ path: `${SHOTS}/code-field-dark.png` });
      await page.emulateMedia({ colorScheme: "light" });
    }
    await axeBothModes(page, "[data-testid=devices-group]");
  });
});
