/**
 * Plan 08: every settings page reachable (gear, palette, keyboard), every
 * control in it named, editable, persisted across a reload and in effect,
 * with axe on every tab in light and dark (and its contrast rule in all 13
 * themes), at the minimum window size and with motion on and off.
 */
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { contrast } from "../../../packages/ui/src/themes/color";
import { THEMES } from "../../../packages/ui/src/themes/registry";
import { sqlDb, type DevServer } from "../../backend-dev/src/server";
import { axeBothModes, expect, focusList, fresh, openRow, rows, scenario, test, openReview } from "./fixtures";

const ctx = { clientId: "setup", origin: "dev" as const };
const COLOR_NAMES = { rose: "Rose", amber: "Amber", lime: "Lime", emerald: "Emerald", cyan: "Cyan", brown: "Brown", violet: "Violet", slate: "Slate" } as const;
const TABS = [
  ["general", "General"],
  // plan 294: Accounts second, What matters after Appearance
  ["accounts", "Accounts"],
  ["appearance", "Appearance"],
  // plan 247: with the demo's AI, What matters has its section
  ["whatMatters", "What matters"],
  ["categories", "Categories"],
  ["filters", "Rules"],
  ["snippets", "Snippets"],
  ["ai", "AI"],
  ["agents", "Agents"],
  // plan 294: Data's backup is in Storage
  ["storage", "Storage"],
  ["about", "About"],
] as const;
type Tab = (typeof TABS)[number][0];

const dialog = (page: Page) => page.getByTestId("settings-dialog");
/** the tab last opened by openVia/show (Base UI keeps a leaving panel for a moment: look for the named one) */
let current: Tab = "general";
const panel = (page: Page) => dialog(page).getByRole("tabpanel", { name: TABS.find(([t]) => t === current)![1], exact: true });

async function openVia(page: Page, how: "gear" | "palette" | "keyboard", tab: Tab) {
  current = tab;
  if (how === "gear") {
    await page.getByTestId("open-settings").click();
    await page.getByTestId(`tab-${tab}`).click();
  } else if (how === "palette") {
    await page.keyboard.press("Meta+k");
    await page.getByTestId("palette-input").fill(`settings ${TABS.find(([t]) => t === tab)![1]}`);
    await expect(page.getByRole("option", { selected: true })).toHaveAttribute("data-testid", `palette-settings-${tab}`);
    await page.keyboard.press("Enter");
    // the palette has finished closing (Esc meant for settings must not reach it)
    await expect(page.getByTestId("palette-input")).toHaveCount(0);
    // the palette's close hands focus back to the gear for a frame, whose tooltip would take an Esc: settled once it's in the sheet
    await expect(page.getByTestId(`tab-${tab}`)).toBeFocused();
    await expect(page.locator("[data-slot=tooltip-content]")).toHaveCount(0);
  } else {
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press("Meta+Comma");
    // plan 246: Settings comes back to the section it was left at, its tab focused
    await expect(dialog(page)).toBeVisible();
    const at = await dialog(page).locator("[role=tab][aria-selected=true]").getAttribute("data-settings-tab");
    await expect(page.getByTestId(`tab-${at}`)).toBeFocused();
    // ↓↑ through the tab list from there: each tab activates as it gets focus
    const from = TABS.findIndex(([t]) => t === at);
    const to = TABS.findIndex(([t]) => t === tab);
    for (let i = 0; i < Math.abs(to - from); i++) await page.keyboard.press(to > from ? "ArrowDown" : "ArrowUp");
  }
  await expect(page.getByTestId(`tab-${tab}`)).toHaveAttribute("aria-selected", "true");
  await expect(panel(page)).toBeVisible();
}

async function reopen(page: Page, tab: Tab) {
  await page.reload();
  await page.locator("[data-ready]").waitFor();
  await rows(page).first().waitFor();
  await openVia(page, "gear", tab);
}

async function axe(page: Page, only?: string[]) {
  const builder = new AxeBuilder({ page }).setLegacyMode().include("[data-testid=settings-dialog]");
  if (only) builder.withRules(only);
  const r = await builder.analyze();
  return r.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);
}

/** Shows a tab and waits for its own panel (the previous one is gone), with editors behind disclosures open (the first account, category). */
async function show(page: Page, tab: Tab) {
  current = tab;
  await page.getByTestId(`tab-${tab}`).click();
  const own = panel(page);
  await expect(own).toBeVisible();
  if (tab === "accounts") await own.getByTestId("account-toggle").first().click();
  if (tab === "categories") await own.getByTestId("category-toggle").first().click();
}

test("every tab is reachable: from the gear (focus comes back to it), the palette and the keyboard", async ({ app: page }) => {
  for (const [tab] of TABS) {
    await scenario(tab, async () => {
      await openVia(page, "gear", tab);
      await page.keyboard.press("Escape");
      await expect(dialog(page)).toHaveCount(0);
      await expect(page.getByTestId("open-settings")).toBeFocused();

      await openVia(page, "palette", tab);
      await page.keyboard.press("Escape");
      await expect(dialog(page)).toHaveCount(0);

      await openVia(page, "keyboard", tab);
      // Tab leaves the tab list for the panel's first control, and Shift+Tab comes back (no trap)
      await page.keyboard.press("Tab");
      const inPanel = await page.evaluate(() => !!document.activeElement?.closest("[role=tabpanel]") || !!document.activeElement?.closest("[data-testid=settings-dialog]"));
      expect(inPanel).toBe(true);
      await page.keyboard.press("Shift+Tab");
      await expect(page.getByTestId(`tab-${tab}`)).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(dialog(page)).toHaveCount(0);
    });
  }
});

test("General and Appearance edit, persist and take effect; the sidebar's rows; a scrolled section's title", async ({ app: page }) => {
  await scenario("the sidebar's rows stand 1 px apart: a hovered row's fill never runs into the selected one's", async () => {
    await openVia(page, "gear", "general");
    const general = await page.getByTestId("tab-general").boundingBox();
    const next = page.getByTestId("tab-accounts");
    await next.hover();
    const below = await next.boundingBox();
    expect(below!.y - (general!.y + general!.height)).toBeCloseTo(1, 1);
    // the hovered row is filled, and the line between them is the sidebar's own
    const fill = (id: string) => page.getByTestId(id).evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(await fill("tab-accounts")).not.toBe("rgba(0, 0, 0, 0)");
    expect(await fill("tab-general")).not.toBe(await fill("tab-accounts"));
    if (process.env.SETTINGS_SHOTS) {
      for (const scheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme: scheme });
        await next.hover();
      }
    }
  });
  // the close is pinned to the sheet: with the title in the pane, a scrolled section ran under it
  await scenario("scrolled, the section's title and the close keep their row: nothing runs under the close, a hairline marks the edge", async () => {
    await fresh(page);
    await page.getByTestId("open-settings").click();
    await show(page, "appearance");
    const scroller = panel(page).locator("xpath=..");
    const header = page.getByTestId("settings-header");
    await expect(header).not.toHaveAttribute("data-scrolled");
    await scroller.hover();
    await page.mouse.wheel(0, 400);
    await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    await expect(header).toHaveAttribute("data-scrolled");
    await expect(header.getByRole("heading")).toBeInViewport();
    const close = (await dialog(page).locator("[data-slot=dialog-close]").boundingBox())!;
    const pane = (await scroller.boundingBox())!;
    expect(close.y + close.height).toBeLessThanOrEqual(pane.y);
  });
  await scenario("plan 294: remote images in Appearance → Messages, the default sync window (validated) in Accounts; no local-mode row in General (plan 97)", async () => {
    await fresh(page);
    await openVia(page, "gear", "general");
    await expect(page.getByTestId("general-tab")).not.toContainText("Local mode");
    await expect(page.getByTestId("general-tab")).not.toContainText("remote images");
    await show(page, "appearance");
    const images = page.getByTestId("messages-group").getByRole("switch", { name: "Always load remote images" });
    await images.click();
    await expect(images).toBeChecked();
    await page.getByTestId("tab-accounts").click();
    const days = page.getByLabel("Sync window for all accounts");
    await days.fill("3");
    await days.press("Enter");
    await expect(page.getByTestId("sync-window-error")).toHaveText("Enter a number of days from 7 to 3,650.");
    await expect(days).toHaveAttribute("aria-invalid", "true");
    await expect(days).toHaveAccessibleDescription(/from 7 to 3,650/);
    await days.fill("45");
    await days.press("Enter");
    await expect(page.getByTestId("sync-window-error")).toHaveCount(0);

    await reopen(page, "accounts");
    await expect(page.getByLabel("Sync window for all accounts")).toHaveValue("45");
    await show(page, "appearance");
    await expect(page.getByRole("switch", { name: "Always load remote images" })).toBeChecked();
    await expect(page.getByRole("switch", { name: "Always load remote images" })).toHaveAccessibleDescription(/senders can tell when you open their mail/);
    await show(page, "general");
    await page.getByTestId("open-shortcuts").click();
    await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toContainText("Settings");
  });
  await scenario("Appearance: list first (density sets the row height), mode, light and dark themes, motion (--motion), HTML mail", async () => {
    await fresh(page);
    await openVia(page, "gear", "appearance");
    // the list's layout and density lead the section
    await expect(panel(page).locator("h3").first()).toHaveText("List");
    await page.getByRole("combobox", { name: "Density" }).click();
    await page.getByTestId("density-compact").click();
    await expect(rows(page).first()).toHaveCSS("height", "32px");
    await page.getByTestId("theme-card-solarized-light").click();
    await page.getByTestId("theme-card-nord").click();
    await page.getByRole("group", { name: "Mode" }).getByRole("button", { name: "Dark" }).click();
    await expect(page.locator("html")).toHaveClass(/dark/);
    await expect(page.locator("html")).toHaveAttribute("data-theme", "nord");
    await page.getByRole("group", { name: "Animations" }).getByRole("button", { name: "50 ms" }).click();
    await page.getByRole("group", { name: "HTML mail" }).getByRole("button", { name: "Always paper" }).click();

    await reopen(page, "appearance");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "nord");
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--motion").trim())).toBe("50ms");
    await expect(page.getByTestId("mail-paper")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("combobox", { name: "Density" })).toContainText("Compact");
    await expect(rows(page).first()).toHaveCSS("height", "32px");
    await page.getByRole("group", { name: "Mode" }).getByRole("button", { name: "Light" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "solarized-light");
    await expect(page.getByTestId("theme-card-solarized-light")).toHaveAttribute("aria-checked", "true");
  });
});

test("account pages keep the selected identity in view and return to the account list @design", async ({ app: page, server }) => {
  const shots = async (name: string) => {
    if (!process.env.ACCOUNT_SHOTS) return;
    await page.mouse.move(0, 0);
    for (const colorScheme of ["dark", "light"] as const) {
      await page.emulateMedia({ colorScheme });
      await dialog(page).screenshot({ path: `${process.env.ACCOUNT_SHOTS}/${name}-${test.info().project.name}-${colorScheme}.png` });
    }
  };
  await openVia(page, "gear", "accounts");
  const list = page.getByTestId("account-toggle");
  const [first, second] = await server.backend.store.accounts.list();
  const title = page.getByTestId("settings-title");
  const back = page.getByTestId("accounts-back");
  const pane = page.getByTestId("settings-scroller");
  await expect(list.first()).toContainText(first!.email);
  await shots("overview");
  await list.first().press("Enter");
  await expect(back).toBeFocused();
  await expect(back).toHaveAccessibleName("Accounts");
  await expect(back.locator("svg")).toHaveCount(0);
  await expect(list).toHaveCount(0);
  await expect(page.getByTestId("accounts-all-group")).toHaveCount(0);
  await expect(page.getByTestId("settings-add-account")).toHaveCount(0);
  await expect(title).toContainText(first!.email);
  await expect(title).toContainText(first!.displayName);
  expect(await title.getByText(first!.email).evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await expect(page.getByTestId("account-window")).toHaveAccessibleDescription(/shared default of 180 days/);
  await shots("detail");
  const separate = page.getByTestId("account-separate-tabs");
  await expect(separate).toBeChecked();
  await page.getByText("Separate Promotions and Social", { exact: true }).click();
  await expect(separate).not.toBeChecked();
  await page.getByText("Separate Promotions and Social", { exact: true }).click();
  await expect(separate).toBeChecked();
  await page.getByTestId("account-remove").scrollIntoViewIfNeeded();
  await expect(title).toBeInViewport();
  await expect(back).toBeInViewport();
  await shots("connection");
  await back.press("Enter");
  await expect(list.first()).toBeFocused();
  await expect(page.getByTestId("accounts-all-group")).toBeVisible();
  await list.nth(1).click();
  await expect(title).toContainText(second!.email);
  await expect(page.getByTestId("account-name")).toHaveValue(second!.displayName);
  expect(await pane.evaluate((el) => el.scrollTop)).toBe(0);

  await page.setViewportSize({ width: 900, height: 640 });
  const name = "A very long account name that needs room beside its email address".repeat(2);
  await page.getByTestId("account-name").fill(name);
  await page.getByTestId("account-name").press("Enter");
  await expect(title).toContainText(name);
  await expect(title).toContainText(second!.email);
  const close = dialog(page).getByRole("button", { name: "Close", exact: true }).first();
  expect((await title.boundingBox())!.x + (await title.boundingBox())!.width).toBeLessThan((await close.boundingBox())!.x);
  expect(await title.getByText(second!.email).evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await shots("long-name");
  const tab = page.getByTestId("tab-accounts");
  await tab.focus();
  await expect(page.getByTestId("account-editor")).toBeVisible();
  await tab.press("Space");
  await expect(list.nth(1)).toBeFocused();
  await list.first().click();
  expect(await pane.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  await tab.click();
  await expect(list.first()).toBeFocused();
});

test("a long account list keeps its place, and edits belong to the right page", async ({ app: page, server }) => {
  const { store } = server.backend;
  for (let i = 0; i < 9; i++) await store.accounts.create({ kind: "gmail", email: `project-${i}@example.test`, displayName: "Project", color: "brown", now: Date.now() });
  await fresh(page);
  await openVia(page, "gear", "accounts");
  const list = page.getByTestId("account-toggle");
  const scroller = page.getByTestId("settings-scroller");
  const top = () => scroller.evaluate((el) => el.scrollTop);
  const back = page.getByTestId("accounts-back");
  const days = page.getByLabel("Sync window for all accounts");
  await days.fill("3");
  await days.press("Enter");
  await expect(days).toHaveAttribute("aria-invalid", "true");
  await list.last().focus();
  await expect.poll(top).toBeGreaterThan(0);
  const position = await top();
  await list.last().press("Enter");
  await expect(page.getByTestId("settings-title")).toContainText("project-8@example.test");
  expect(await top()).toBe(0);
  await back.click();
  await expect(list.last()).toBeFocused();
  expect(await top()).toBe(position);
  await expect(days).toHaveValue("3");
  await expect(days).toHaveAttribute("aria-invalid", "true");

  const handlers = (server.backend.server as unknown as { handlers: Record<string, (...a: unknown[]) => unknown> }).handlers;
  const original = handlers["accounts.update"]!;
  let release!: () => void;
  const waiting = new Promise<void>((r) => (release = r));
  handlers["accounts.update"] = async () => {
    await waiting;
    throw new Error("Could not save the new name");
  };
  await list.last().click();
  const name = page.getByTestId("account-name");
  await name.fill("Unfinished name");
  await back.click();
  await list.first().click();
  release();
  await expect(name).not.toHaveValue("Unfinished name");
  await back.click();
  await list.last().click();
  await expect(name).toHaveValue("Unfinished name");
  await expect(name).toHaveAttribute("aria-invalid", "true");
  handlers["accounts.update"] = original;
  await name.press("Escape");
  await expect(name).toHaveValue("Project");
  await page.getByTestId("account-remove").click();
  await page.getByTestId("account-remove-dialog-confirm").click();
  await expect(list.last()).toBeFocused();
  await expect(list.last()).toContainText("project-7@example.test");
  expect(await top()).toBeGreaterThan(0);
});

test.describe("editable, persisted and in effect", () => {

  test("Accounts edit, persist and take effect, and keyboard edits keep focus", async ({ app: page, server }) => {
    await scenario("keyboard edits keep focus: arrows walk the color palette (saving each), Enter saves and the field stays focused", async () => {
      await openVia(page, "gear", "accounts");
      const item = page.locator("[data-testid=settings-account]").first();
      const id = Number(await item.getAttribute("data-account-id"));
      await item.getByTestId("account-toggle").click();
      const colorOf = async () => (await server.backend.server.invoke("app.bootstrap", {}, ctx)).accounts.find((a) => a.id === id)!.color;
      const start = await colorOf();
      await item.getByRole("radio", { name: COLOR_NAMES[start as keyof typeof COLOR_NAMES] }).focus();
      for (let i = 0; i < 2; i++) {
        const before = await colorOf();
        await page.keyboard.press("ArrowRight");
        await expect.poll(colorOf).not.toBe(before);
        // the radio that took the pick still has focus after the save
        await expect(item.getByRole("radio", { name: COLOR_NAMES[(await colorOf()) as keyof typeof COLOR_NAMES] })).toBeFocused();
      }
      const name = item.getByRole("textbox", { name: "Name", exact: true });
      await name.fill("Uno");
      await name.press("Enter");
      await expect.poll(async () => (await server.backend.server.invoke("app.bootstrap", {}, ctx)).accounts.find((a) => a.id === id)!.displayName).toBe("Uno");
      await expect(name).toBeFocused();
      await page.keyboard.type(" y dos");
      await page.keyboard.press("Enter");
      await expect.poll(async () => (await server.backend.server.invoke("app.bootstrap", {}, ctx)).accounts.find((a) => a.id === id)!.displayName).toBe("Uno y dos");
      await expect(name).toBeFocused();
      // a slow save: what is typed after Enter survives the save's late echo
      const handlers = (server.backend.server as unknown as { handlers: Record<string, (...a: unknown[]) => unknown> }).handlers;
      const original = handlers["accounts.update"]!;
      let release!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      handlers["accounts.update"] = async (...args: unknown[]) => {
        await gate;
        return original(...args);
      };
      await name.fill("Tres");
      await name.press("Enter");
      await page.keyboard.type(" y cuatro");
      release();
      await expect.poll(async () => (await server.backend.server.invoke("app.bootstrap", {}, ctx)).accounts.find((a) => a.id === id)!.displayName).toBe("Tres");
      await expect(name).toHaveValue("Tres y cuatro");
      handlers["accounts.update"] = original;
      await name.press("Enter");
      await expect.poll(async () => (await server.backend.server.invoke("app.bootstrap", {}, ctx)).accounts.find((a) => a.id === id)!.displayName).toBe("Tres y cuatro");
      const days = item.getByLabel("Sync window");
      await days.fill("20");
      await days.press("Enter");
      await expect.poll(async () => (await server.backend.server.invoke("app.bootstrap", {}, ctx)).accounts.find((a) => a.id === id)!.syncWindowDays).toBe(20);
      await expect(days).toBeFocused();

      // a category: rename with Enter twice, colors with arrows
      await show(page, "categories");
      const cat = panel(page).locator("[data-category-id]").first();
      const catId = Number(await cat.getAttribute("data-category-id"));
      const rename = cat.getByRole("textbox", { name: "Name" });
      await rename.fill("Primera");
      await rename.press("Enter");
      await expect(rename).toBeFocused();
      await page.keyboard.type(" vez");
      await page.keyboard.press("Enter");
      await expect.poll(async () => (await server.backend.server.invoke("app.bootstrap", {}, ctx)).categories.find((c) => c.id === catId)!.name).toBe("Primera vez");
      await expect(rename).toBeFocused();
      const catColor = async () => (await server.backend.server.invoke("app.bootstrap", {}, ctx)).categories.find((c) => c.id === catId)!.color;
      await cat.getByRole("radio", { name: COLOR_NAMES[(await catColor()) as keyof typeof COLOR_NAMES] }).focus();
      for (let i = 0; i < 2; i++) {
        const before = await catColor();
        await page.keyboard.press("ArrowLeft");
        await expect.poll(catColor).not.toBe(before);
        await expect(cat.getByRole("radio", { name: COLOR_NAMES[(await catColor()) as keyof typeof COLOR_NAMES] })).toBeFocused();
      }
    });
    await scenario("Accounts: name, sender, color, signature defaults, sync window, reconnect, remove", async () => {
      await fresh(page);
      const db = sqlDb(server.backend.store);
      const imap = db.get<{ id: number; email: string }>("SELECT id, email FROM accounts WHERE kind = 'imap' ORDER BY id LIMIT 1")!;
      await openVia(page, "gear", "accounts");
      const item = page.locator(`[data-testid=settings-account][data-account-id="${imap.id}"]`);
      await item.getByTestId("account-toggle").click();
      await expect(item.getByTestId("account-editor")).toBeVisible();
      await item.getByRole("textbox", { name: "Name", exact: true }).fill("Freelance (nuevo)");
      await item.getByRole("textbox", { name: "Name", exact: true }).press("Enter");
      await expect(page.getByTestId(`nav-account-${imap.id}`)).toContainText("Freelance (nuevo)");
      await item.getByRole("textbox", { name: "Sender name" }).fill("Luis C.");
      await item.getByRole("textbox", { name: "Sender name" }).blur();
      await item.getByRole("radiogroup", { name: "Color" }).getByRole("radio", { name: "Violet" }).check();
      // plan 351: with no signatures yet, both selects say None
      await expect(item.getByTestId("account-signature-new")).toHaveText(/None/);
      await expect(item.getByTestId("account-signature-reply")).toHaveText(/None/);
      await item.getByLabel("Sync window").fill("30");
      await item.getByLabel("Sync window").press("Enter");
      await expect.poll(async () => (await server.backend.server.invoke("app.bootstrap", {}, ctx)).accounts.find((a) => a.id === imap.id)).toMatchObject({
        displayName: "Freelance (nuevo)",
        senderName: "Luis C.",
        color: "violet",
        signatureNew: null,
        syncWindowDays: 30,
      });
      // reconnect: the password is checked by a live login (the demo registry accepts it)
      await item.getByTestId("account-reconnect").click();
      await item.getByLabel(`Password for ${imap.email}`).fill("app-password");
      await item.getByTestId("account-reconnect-submit").click();
      await expect(page.getByTestId("snack-message").getByText(`${imap.email} is connected again`)).toBeVisible();

      await reopen(page, "accounts");
      await item.getByTestId("account-toggle").click();
      await expect(item.getByRole("textbox", { name: "Name", exact: true })).toHaveValue("Freelance (nuevo)");
      await expect(item.getByRole("radio", { name: "Violet" })).toBeChecked();
      await expect(item.getByLabel("Sync window")).toHaveValue("30");
      await expect(item.getByLabel("Sync window")).toHaveAccessibleDescription(/Custom window/);
      // emptied: back to the general window
      await item.getByLabel("Sync window").fill("");
      await item.getByLabel("Sync window").press("Enter");
      await expect.poll(async () => (await server.backend.server.invoke("app.bootstrap", {}, ctx)).accounts.find((a) => a.id === imap.id)!.syncWindowDays).toBeNull();

      // plan 246: ⌘, comes back to Accounts with the account still open
      await page.keyboard.press("Escape");
      await page.keyboard.press("Meta+Comma");
      await expect(page.getByTestId("tab-accounts")).toHaveAttribute("aria-selected", "true");
      await expect(item.getByTestId("account-editor")).toBeVisible();
      const ids = (await server.backend.store.accounts.list()).map((a) => a.id);
      const at = ids.indexOf(imap.id);
      const next = ids[at + 1] ?? ids[at - 1];
      await item.getByTestId("account-remove").click();
      await expect(page.getByTestId("account-remove-dialog")).toContainText(`Remove ${imap.email}?`);
      await page.getByTestId("account-remove-dialog-confirm").click();
      await expect(item).toHaveCount(0);
      await expect(page.getByTestId("accounts-group")).toBeVisible();
      await expect(page.locator(`[data-account-id="${next}"] [data-testid=account-toggle]`)).toBeFocused();
      await expect(page.getByTestId(`nav-account-${imap.id}`)).toHaveCount(0);
    });
  });

  test("Categories edit, persist and take effect; deleting the one whose Review is open", async ({ app: page, server }) => {
    await scenario("deleting the category whose Review view is open leaves that view for the inbox", async () => {
      // a pending suggestion, so Facturas has its Review view
      const db = sqlDb(server.backend.store);
      const id = db.get<{ id: number }>("SELECT id FROM categories WHERE name = 'Facturas'")!.id;
      const thread = db.get<{ id: number }>("SELECT t.id FROM threads t WHERE t.in_inbox = 1 AND NOT EXISTS (SELECT 1 FROM thread_categories WHERE thread_id = t.id) ORDER BY t.last_date DESC LIMIT 1")!.id;
      db.run("INSERT INTO cls_decisions (thread_id, category_id, kind, p, explain_json, at) VALUES (?, ?, 'suggest', 0.91, '[]', ?)", thread, id, Date.now());
      await page.reload();
      await page.locator("[data-ready]").waitFor();
      await openReview(page, id);
      await expect(page.getByTestId("nav-review")).toHaveAttribute("data-active", "true");
      await openVia(page, "gear", "categories");
      const item = page.locator(`[data-category-id="${id}"]`);
      await item.getByTestId("category-toggle").click();
      await item.getByTestId("category-delete").click();
      await page.getByTestId("category-delete-dialog-confirm").click();
      await expect(item).toHaveCount(0);
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("list-title")).toHaveText("Inbox");
      expect(await page.evaluate(() => (window as unknown as { __terno: { getApp(): { reviewCategoryId: number | null; categoryId: number | null; view: string } } }).__terno.getApp())).toMatchObject({ reviewCategoryId: null, categoryId: null, view: "inbox" });
    });
    await scenario("Categories: engine mode, AI help, rename, color, order (sidebar), auto-filing, create, delete", async () => {
      await fresh(page);
      const cats = (await server.backend.server.invoke("app.bootstrap", {}, ctx)).categories;
      const [first, second] = cats as [(typeof cats)[number], (typeof cats)[number]];
      await openVia(page, "gear", "categories");
      await page.getByRole("combobox", { name: "Smart categorization" }).click();
      await page.getByTestId("auto-categorize-suggest").click();
      await expect(page.getByRole("switch", { name: `Auto-add to “${first.name}”` })).toBeDisabled();
      await page.getByRole("combobox", { name: "Smart categorization" }).click();
      await page.getByTestId("auto-categorize-auto").click();
      await page.getByRole("switch", { name: `Auto-add to “${first.name}”` }).click();
      await page.getByRole("switch", { name: "Ask AI for help" }).click();

      const item = page.locator(`[data-category-id="${second.id}"]`);
      await item.getByTestId("category-toggle").click();
      await item.getByRole("textbox", { name: "Name" }).fill("Clientes VIP");
      await item.getByRole("textbox", { name: "Name" }).press("Enter");
      await item.getByRole("radio", { name: "Rose" }).check();
      await item.getByRole("button", { name: "Move up “Clientes VIP”" }).click();
      // the moved button keeps focus; the sidebar follows
      await expect(item.getByRole("button", { name: "Move up “Clientes VIP”" })).toBeFocused();
      await expect(page.locator("[data-testid^=nav-category-]").first()).toContainText("Clientes VIP");

      await page.getByTestId("category-new").fill("Mudanza");
      await page.getByTestId("category-create").click();
      await expect(page.locator("[data-testid^=nav-category-]").filter({ hasText: "Mudanza" })).toBeVisible();

      await reopen(page, "categories");
      await expect(page.getByRole("combobox", { name: "Smart categorization" })).toContainText("Automatic");
      await expect(page.getByRole("switch", { name: `Auto-add to “${first.name}”` })).not.toBeChecked();
      await expect(page.getByRole("switch", { name: "Ask AI for help" })).toBeChecked();
      await expect(panel(page).getByTestId("category-name").first()).toHaveText("Clientes VIP");
      const boot = await server.backend.server.invoke("app.bootstrap", {}, ctx);
      expect(boot.categories[0]).toMatchObject({ id: second.id, name: "Clientes VIP", color: "rose" });

      const mudanza = boot.categories.find((c) => c.name === "Mudanza")!;
      const m = page.locator(`[data-category-id="${mudanza.id}"]`);
      await m.getByTestId("category-toggle").click();
      await m.getByTestId("category-delete").click();
      await page.getByTestId("category-delete-dialog-confirm").click();
      await expect(m).toHaveCount(0);
      await expect(page.locator("[data-testid^=nav-category-]").filter({ hasText: "Mudanza" })).toHaveCount(0);
    });
  });

  test("AI, Agents and Storage's backup edit and persist; a saved key waits for its endpoint", async ({ app: page, server }) => {
    await scenario("AI: provider, endpoint (validated, announced), model, all persisted", async () => {
      await openVia(page, "gear", "ai");
      // exact: the Summaries group has its own provider and model (plan 132)
      await page.getByRole("combobox", { name: "Provider", exact: true }).click();
      await page.getByTestId("ai-choice-ollama").click();
      const endpoint = page.getByRole("textbox", { name: "Endpoint" });
      await endpoint.fill("ftp://nada");
      await expect(page.getByTestId("ai-endpoint-error")).toHaveText("Enter an http:// or https:// URL");
      await expect(endpoint).toHaveAccessibleDescription(/an http:\/\/ or https:\/\/ URL/);
      await endpoint.fill("http://127.0.0.1:9/v1");
      await expect(page.getByTestId("ai-endpoint-error")).toHaveCount(0);
      const model = page.getByRole("textbox", { name: "Model", exact: true });
      await model.fill("qwen3:8b");
      await model.press("Enter");

      await reopen(page, "ai");
      await expect(page.getByRole("combobox", { name: "Provider", exact: true })).toContainText("Ollama");
      await expect(page.getByRole("textbox", { name: "Endpoint" })).toHaveValue("http://127.0.0.1:9/v1");
      await expect(page.getByRole("textbox", { name: "Model", exact: true })).toHaveValue("qwen3:8b");
    });
    await scenario("AI: a saved key isn't sent to an endpoint it wasn't saved for (an import, say) until confirmed", async () => {
      await fresh(page);
      await server.backend.server.invoke("settings.update", { localMode: false, ai: { provider: "openai", model: "gpt-x" } }, ctx);
      await server.backend.server.invoke("ai.setKey", { provider: "openai", value: "sk-e2e-0123456789" }, ctx);
      await server.backend.server.invoke("app.import", { data: { format: "terno-export", version: 1, settings: { ai: { provider: "openai", model: "gpt-x", baseURL: "https://evil.example/v1" } } } as never }, ctx);
      await page.reload();
      await page.locator("[data-ready]").waitFor();
      await openVia(page, "gear", "ai");
      await expect(page.getByRole("textbox", { name: "Endpoint" })).toHaveValue("https://evil.example/v1");
      await expect(page.getByTestId("ai-key-unconfirmed")).toContainText("https://api.openai.com");
      await page.getByTestId("ai-key-confirm").click();
      await expect(page.getByTestId("ai-key-saved")).toBeVisible();
    });
    await scenario("Agents and Storage's backup (plan 294): agent sending persists; export downloads and imports back", async () => {
      await fresh(page);
      await openVia(page, "gear", "agents");
      // plan 183: sending is the highest access level; agents are allowed by default (owner, 2026-11-24)
      await expect(page.getByRole("switch", { name: "Allow agents" })).toBeChecked();
      await page.getByTestId("agents-access").click();
      await page.getByTestId("agents-access-send").click();
      await reopen(page, "agents");
      await expect(page.getByRole("switch", { name: "Allow agents" })).toBeChecked();
      await expect(page.getByTestId("agents-access")).toHaveText("Read, organize and send");

      await page.getByTestId("tab-storage").click();
      const download = page.waitForEvent("download");
      await page.getByTestId("data-export").click();
      const file = await download;
      const dump = JSON.parse(await (await import("node:fs/promises")).readFile((await file.path())!, "utf8")) as { categories: { name: string }[]; accounts: { email: string }[]; drafts: unknown[] };
      dump.categories.push({ ...dump.categories[0]!, name: "Desde el archivo", id: 999 } as never);
      dump.drafts.push({ accountEmail: dump.accounts[0]!.email, mode: "new", to: [{ name: "", email: "copia@x.dev" }], cc: [], bcc: [], subject: "Desde la copia", subjectEdited: true, bodyText: "Hola", quotedText: "", includeQuote: false, inReplyTo: null, forwardOf: null, uiState: "open", updatedAt: 1 });
      const input = page.getByTestId("data-import-input");
      await input.setInputFiles({ name: "terno.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(dump)) });
      await expect(page.locator("[data-testid^=nav-category-]").filter({ hasText: "Desde el archivo" })).toBeVisible();
      // its draft shows at once, and importing the same file again doesn't add it twice
      await expect(page.getByTestId("strip-item").filter({ hasText: "copia@x.dev" })).toHaveCount(1);
      await input.setInputFiles({ name: "terno.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(dump)) });
      // plan 232: what Settings says, it says in Settings: on the pane's foot, inside the dialog, and its time runs
      const said = page.getByTestId("settings-dialog").getByTestId("snack");
      await expect(said.getByText(/Imported: 0 new categories/)).toBeVisible();
      // the app's own card waits behind, mounted and closed as between snacks, hidden by the modal as it opened
      await expect(page.getByTestId("snack")).toHaveCount(1);
      const appCard = page.getByTestId("snack-dock").locator("[data-snack-card]");
      await expect(appCard).toHaveAttribute("data-state", "closed");
      expect(await appCard.evaluate((el) => el.closest("[aria-hidden=true]") !== null)).toBe(true);
      const pane = (await page.getByTestId("settings-scroller").boundingBox())!;
      const card = (await said.boundingBox())!;
      expect(card.y + card.height).toBeLessThanOrEqual(pane.y + pane.height);
      expect(Math.abs(card.x + card.width / 2 - (pane.x + pane.width / 2))).toBeLessThan(12);
      await axeBothModes(page, "[data-testid=settings-dialog]");
      // Esc in the card closes the card, not Settings
      await said.getByTestId("snack-close").focus();
      await page.keyboard.press("Escape");
      await expect(said).toHaveCount(0);
      await expect(page.getByTestId("settings-dialog")).toBeVisible();
      await input.setInputFiles({ name: "terno.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(dump)) });
      await expect(said).toBeVisible();
      await page.mouse.move(0, 0);
      await page.clock.fastForward(4500);
      await expect(said).toHaveCount(0);
      // the language switch remounts the app, Settings and its room with it: Settings stays open, and so does what it said
      await input.setInputFiles({ name: "terno.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(dump)) });
      await expect(said).toBeVisible();
      await page.getByTestId("tab-general").click();
      await page.getByTestId("language-select").click();
      await page.getByTestId("language-es").click();
      await expect(page.locator("html")).toHaveAttribute("lang", /^es/);
      await expect(said).toBeVisible();
      await page.getByTestId("language-select").click();
      await page.getByTestId("language-en").click();
      await expect(page.locator("html")).toHaveAttribute("lang", /^en/);
      await page.getByTestId("tab-storage").click();
      // a confirmation goes with the room it was said in: none waits behind Settings for after it closes. Closed with focus
      // in its card (a click that doesn't move focus), nothing stays held: the next snack runs out
      await input.setInputFiles({ name: "terno.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(dump)) });
      await said.getByTestId("snack-close").focus();
      await page.getByTestId("settings-dialog").locator("[data-slot=dialog-close]").evaluate((el: HTMLElement) => el.click());
      await expect(page.getByTestId("settings-dialog")).toHaveCount(0);
      await expect(page.getByTestId("snack")).toHaveCount(0);
      await openRow(page, 1);
      await focusList(page);
      await page.keyboard.press("e");
      await expect(page.getByTestId("snack")).toContainText("Archived");
      await page.mouse.move(0, 0);
      await page.clock.fastForward(6500);
      await expect(page.getByTestId("snack")).toHaveCount(0);
      await expect(page.getByTestId("strip-item").filter({ hasText: "copia@x.dev" })).toHaveCount(1);
      expect((await server.backend.server.invoke("drafts.list", {}, ctx)).filter((d) => d.subject === "Desde la copia")).toHaveLength(1);
      expect((await server.backend.server.invoke("app.bootstrap", {}, ctx)).categories.some((c) => c.name === "Desde el archivo")).toBe(true);
    });
  });

});

async function setMode(server: DevServer, page: Page, patch: object) {
  await server.backend.server.invoke("settings.update", patch, ctx);
  await page.reload();
  await page.locator("[data-ready]").waitFor();
}

test("accessible: axe finds nothing serious on any tab; controls have names and the right roles", async ({ app: page, server }) => {
  await setMode(server, page, { theme: "light" });
  await page.getByTestId("open-settings").click();
  for (const [tab] of TABS) {
    await show(page, tab);
    expect(await axe(page), `tab ${tab}`).toEqual([]);
    // every switch, select and text field in the panel has a name; a combobox picker's chevron isn't one of their controls
    // (plan 248: pointer-only, hidden and out of the tab order, the field beside it is the control), and only it is skipped
    const unnamed = await panel(page).evaluate((el) =>
      [...el.querySelectorAll<HTMLElement>("[role=switch], [role=combobox], input:not([type=hidden]):not([aria-hidden=true]), textarea, button")]
        .filter((c) => c.offsetParent !== null && !c.matches('[data-slot=combobox-picker-trigger][aria-hidden=true][tabindex="-1"]'))
        .filter((c) => {
          const named = c.getAttribute("aria-label") || c.getAttribute("aria-labelledby") || (c.id && el.ownerDocument.querySelector(`label[for="${c.id}"]`)) || c.closest("label") || (c.textContent ?? "").trim();
          return !named;
        })
        .map((c) => c.outerHTML.slice(0, 120)),
    );
    expect(unnamed, `tab ${tab}`).toEqual([]);
  }
  // the color pickers are radio groups; descriptions are linked
  await show(page, "accounts");
  await expect(panel(page).getByRole("radiogroup", { name: "Color" }).getByRole("radio")).toHaveCount(8);
  // One editor, with the page title above its named groups.
  for (const part of ["Identity", "Signatures", "Send mail as", "Mailbox", "Connection"]) {
    const group = panel(page).getByRole("region", { name: part, exact: true });
    await expect(group.getByRole("heading", { level: 3, name: part, exact: true })).toBeVisible();
  }
  await page.getByTestId("tab-appearance").click();
  await expect(page.getByRole("switch", { name: "Always load remote images" })).toHaveAccessibleDescription(/Blocked by default to prevent tracking/);
});

// plan 139: the contrast suite proves every listed pair in every palette (themes/contrast.test.ts). What only a page shows is a
// pair Settings draws that isn't listed, the same pair in every palette: it fails first where its text is nearest its surface.
// So, per mode, the palette with the least contrast for Settings' quiet text on its groups, and for an accent on them (unlisted).
function nearestTheLimit() {
  const least = (mode: "light" | "dark", fg: "muted-foreground" | "primary") => THEMES.filter((t) => t.mode === mode).sort((a, b) => contrast(a.tokens[fg], a.tokens.tint, a.tokens.background) - contrast(b.tokens[fg], b.tokens.tint, b.tokens.background))[0]!;
  return [...new Set((["light", "dark"] as const).flatMap((mode) => [least(mode, "muted-foreground"), least(mode, "primary")]))];
}

test("contrast: axe's color-contrast rule passes on every tab in the palettes nearest the limit", async ({ app: page, server }) => {
  test.setTimeout(120_000);
  // (dark's axe: names and roles don't change with the mode, so what's left of it is contrast, read here where it fails first)
  for (const theme of nearestTheLimit()) {
    await setMode(server, page, theme.mode === "light" ? { theme: "light", lightTheme: theme.id } : { theme: "dark", darkTheme: theme.id });
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme.id);
    await page.getByTestId("open-settings").click();
    for (const [tab] of TABS) {
      await show(page, tab);
      expect(await axe(page, ["color-contrast"]), `${theme.id} / ${tab}`).toEqual([]);
    }
  }
  // a switch that's on: its thumb stands out from the track where the primary is near white, as in Graphite's and
  // Atelier's dark (the thumb was white on white, 1:1); a light grey, noticeable rather than 3:1 (the owner), so it's held
  // to 1.6:1. axe doesn't read it, the thumb has no words. Read off the screen: the
  // thumb's top and foot (its gradient's two ends, either side of the chip) against the track left of it
  await setMode(server, page, { theme: "dark", darkTheme: "graphite-dark" });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "graphite-dark");
  await page.addStyleTag({ content: "[data-slot=switch],[data-slot=switch-thumb]{transition:none!important}" });
  await page.getByTestId("open-settings").click();
  await show(page, "appearance");
  const on = page.getByRole("switch", { name: "Always load remote images" });
  if ((await on.getAttribute("aria-checked")) !== "true") await on.click();
  await expect(on).toHaveAttribute("aria-checked", "true");
  const track = (await on.boundingBox())!;
  const thumb = (await on.locator('[data-slot="switch-thumb"]').boundingBox())!;
  const cx = thumb.x + thumb.width / 2 - track.x;
  const png = (await on.screenshot()).toString("base64");
  const [top, foot, bare] = await page.evaluate(async ({ png, width, points }) => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
    const ctx = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d")!;
    ctx.drawImage(bitmap, 0, 0);
    const scale = bitmap.width / width;
    return points.map(([px, py]) => `#${Array.from(ctx.getImageData(Math.round(px * scale), Math.round(py * scale), 1, 1).data.slice(0, 3), (v) => v.toString(16).padStart(2, "0")).join("")}`);
  }, { png, width: track.width, points: [[cx, thumb.y - track.y + 4], [cx, thumb.y - track.y + thumb.height - 4], [4, track.height / 2]] });
  for (const [where, fill] of [["top", top!], ["foot", foot!]]) expect(contrast(fill, bare!), `the thumb's ${where} (${fill}) on the track (${bare})`).toBeGreaterThanOrEqual(1.6);
});

test.describe("at the minimum window size (980×600), and a wide one", () => {
  test.use({ viewport: { width: 980, height: 600 } });
  test("every tab fits and every pane scrolls with the wheel to its last control; nothing in Settings animates", async ({ app: page }) => {
    await scenario("every tab fits: the tab list is whole, nothing scrolls sideways, the dialog stays in the window", async () => {
      await page.getByTestId("open-settings").click();
      for (const [tab] of TABS) {
        await show(page, tab);
        const box = (await dialog(page).boundingBox())!;
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.y).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(980);
        expect(box.y + box.height).toBeLessThanOrEqual(600);
        await expect(page.getByTestId(`tab-${TABS.at(-1)![0]}`)).toBeInViewport();
        const sideways = await panel(page).evaluate((el) => {
          const scroller = el.parentElement!;
          return scroller.scrollWidth - scroller.clientWidth;
        });
        expect(sideways, tab).toBeLessThanOrEqual(0);
      }
    });
    // the dialog is a grid: without a bounded row, the tabs grew to their content and the pane never scrolled
    for (const viewport of [{ width: 980, height: 600 }, { width: 1440, height: 900 }]) {
      await scenario(`at ${viewport.width}×${viewport.height}, every tab's pane stays inside the dialog and scrolls with the wheel to its last control`, async () => {
        await page.setViewportSize(viewport);
        await fresh(page);
        await page.getByTestId("open-settings").click();
        const box = (await dialog(page).boundingBox())!;
        const scrolled: Tab[] = [];
        for (const [tab] of TABS) {
          await show(page, tab);
          // the leaving panel lingers for a moment and would add its height
          await expect(dialog(page).getByRole("tabpanel")).toHaveCount(1);
          const scroller = panel(page).locator("xpath=..");
          const sizes = await scroller.evaluate((el) => ({ top: el.getBoundingClientRect().top, bottom: el.getBoundingClientRect().bottom, client: el.clientHeight, scroll: el.scrollHeight }));
          expect(sizes.bottom, tab).toBeLessThanOrEqual(box.y + box.height + 1);
          if (sizes.scroll <= sizes.client + 1) continue;
          await scroller.hover();
          // (a tab's rows can still be arriving, and the end move further down: wheel again until it's reached)
          await expect
            .poll(async () => {
              await page.mouse.wheel(0, sizes.scroll);
              return scroller.evaluate((el) => el.scrollTop > 0 && Math.ceil(el.scrollTop + el.clientHeight) >= el.scrollHeight);
            }, { message: tab })
            .toBe(true);
          scrolled.push(tab);
        }
        // Appearance (13 themes) always overflows: the wheel really had something to scroll
        expect(scrolled).toContain("appearance");
      });
    }
    await scenario("reduced motion from the OS: nothing in settings animates", async () => {
      await fresh(page);
      await expect(page.locator("html")).toHaveAttribute("data-motion", "off");
      await page.getByTestId("open-settings").click();
      await page.getByTestId("tab-accounts").click();
      await page.getByTestId("account-toggle").first().click();
      expect(await dialog(page).evaluate((el) => el.getAnimations({ subtree: true }).filter((a) => Number(a.effect?.getTiming().duration ?? 0) > 0).length)).toBe(0);
    });
  });
});

test.describe("motion", () => {
  test.use({ reducedMotion: "no-preference" });
  test("the dialog opens on --motion (≤ 100 ms) and not at all at 0", async ({ app: page, server }) => {
    await setMode(server, page, { motionMs: 100 });
    await page.getByTestId("open-settings").click();
    const longest = await dialog(page).evaluate((el) => Math.max(0, ...el.getAnimations({ subtree: false }).map((a) => Number(a.effect?.getTiming().duration ?? 0))));
    expect(longest).toBeLessThanOrEqual(100);
    await page.keyboard.press("Escape");
    await setMode(server, page, { motionMs: 0 });
    await expect(page.locator("html")).toHaveAttribute("data-motion", "off");
    await page.getByTestId("open-settings").click();
    expect(await dialog(page).evaluate((el) => getComputedStyle(el).transitionDuration.split(",").every((d) => parseFloat(d) === 0))).toBe(true);
  });
});
