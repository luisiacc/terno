/**
 * Plan 443: the Accounts heading folds the sidebar's accounts (remembered across reloads); its right-click menu adds an
 * account and ticks the accounts shown even when it's collapsed. Folded, the account you're in still shows, and one you
 * leave by a click stays until the pointer leaves the sidebar.
 */
import type { Locator, Page } from "@playwright/test";
import { sqlDb } from "../../backend-dev/src/server";
import { axeBothModes, expect, fresh, scenario, test } from "./fixtures";

const heading = (page: Page) => page.getByTestId("accounts-heading");
const row = (page: Page, id: number) => page.getByTestId(`nav-account-${id}`);
const group = (page: Page) => page.locator("[data-sort-group]:has(> [data-account-id])");
/** the accounts the sidebar shows (folded away ones are inert) */
const visible = (page: Page) => group(page).locator(":scope > [data-sort-id]:not([inert])").evaluateAll((els) => els.map((el) => Number((el as HTMLElement).dataset.sortId)));
const all = (page: Page) => group(page).locator(":scope > [data-sort-id]").evaluateAll((els) => els.map((el) => Number((el as HTMLElement).dataset.sortId)));
const inert = (l: Locator) => l.evaluate((el) => el.closest("[inert]") !== null);
/** the rows folded away take no room (Codex code review #7: inert alone would pass with full-height rows) */
const hiddenHeights = (page: Page) => group(page).locator(":scope > [data-sort-id][inert]").evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().height)));
const frame = (page: Page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
const appState = (page: Page) => page.evaluate(() => (window as unknown as { __terno: { getApp: () => { accountId: number | null } } }).__terno.getApp().accountId);

/** Presses `row`, moves it by `dy` like a hand would, and lets go (sidebar-reorder.spec's drag). */
async function drag(page: Page, from: Locator, dy: number) {
  const b = (await from.boundingBox())!;
  const x = b.x + 40;
  const y = b.y + b.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + Math.sign(dy) * 6, { steps: 2 });
  await page.mouse.move(x, y + dy, { steps: 8 });
  await frame(page);
  await page.mouse.up();
  await frame(page);
}

async function openMenu(page: Page) {
  await heading(page).click({ button: "right" });
  await expect(page.getByTestId("accounts-menu")).toBeVisible();
}

test.describe("folding the sidebar's accounts (plan 443)", () => {
  test("fold, reload, keep some in view from the heading's menu, where you are, the keyboard", async ({ app: page, server }) => {
    const db = sqlDb(server.backend.store);
    const ids = await all(page);
    expect(ids.length).toBeGreaterThan(3);
    const [a, b, c] = ids as [number, number, number];

    await scenario("a click folds them all away (Add account too), with a count; a reload keeps it folded", async () => {
      await expect(heading(page)).toHaveAttribute("aria-expanded", "true");
      await expect(page.getByTestId("accounts-hidden-count")).toHaveCount(0);
      await heading(page).click();
      await expect(heading(page)).toHaveAttribute("aria-expanded", "false");
      await expect.poll(() => visible(page)).toEqual([]);
      await expect.poll(() => hiddenHeights(page)).toEqual(ids.map(() => 0));
      await expect(page.getByTestId("accounts-hidden-count")).toHaveText(String(ids.length));
      expect(await inert(page.getByTestId("sidebar-add-account"))).toBe(true);
      // the name stays "Accounts"; the count is its description
      await expect(heading(page)).toHaveAccessibleName("Accounts");
      await expect(heading(page)).toHaveAccessibleDescription(`${ids.length} accounts hidden`);
      await fresh(page);
      await expect(heading(page)).toHaveAttribute("aria-expanded", "false");
      expect(await visible(page)).toEqual([]);
    });

    await scenario("the heading's menu: two accounts ticked in one opening show while collapsed, in the sidebar's order", async () => {
      await openMenu(page);
      await page.getByTestId(`accounts-menu-pin-${c}`).click();
      // the menu stays open for the next tick
      await expect(page.getByTestId("accounts-menu")).toBeVisible();
      await page.getByTestId(`accounts-menu-pin-${a}`).click();
      await expect(page.getByTestId(`accounts-menu-pin-${a}`)).toHaveAttribute("aria-checked", "true");
      await page.keyboard.press("Escape");
      await expect.poll(() => visible(page)).toEqual([a, c]);
      await expect(page.getByTestId("accounts-hidden-count")).toHaveText(String(ids.length - 2));
      await fresh(page);
      expect(await visible(page)).toEqual([a, c]);
      // kept in the profile, not the browser's storage: with that storage gone (a new renderer origin, as the dev
      // server's port can give a restart) they're still there
      await page.evaluate(() => {
        localStorage.clear();
        sessionStorage.clear();
      });
      await fresh(page);
      await expect(heading(page)).toHaveAttribute("aria-expanded", "false");
      expect(await visible(page)).toEqual([a, c]);
      // open, every account shows, the ticked ones too
      await heading(page).press("Enter");
      await expect.poll(() => visible(page)).toEqual(ids);
      await heading(page).press("Space");
      await expect.poll(() => visible(page)).toEqual([a, c]);
    });

    await scenario("Add account… opens the dialog; ⇧F10 on the heading opens its menu", async () => {
      await openMenu(page);
      await page.getByTestId("accounts-menu-add").click();
      await expect(page.getByTestId("add-account-dialog")).toBeVisible();
      await expect.poll(() => page.getByTestId("add-account-dialog").evaluate((el) => el.contains(document.activeElement))).toBe(true);
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("add-account-dialog")).toHaveCount(0);
      await heading(page).focus();
      await page.keyboard.press("Shift+F10");
      await expect(page.getByTestId("accounts-menu")).toBeVisible();
      await axeBothModes(page, "[data-testid=accounts-menu]");
      await page.keyboard.press("Escape");
      // the folded sidebar on its own: an open menu hides the rest from assistive technology (Codex code review #8)
      await expect(page.getByTestId("accounts-menu")).toHaveCount(0);
      await axeBothModes(page, "#app-sidebar");
    });

    await scenario("⌥↓ moves a kept account past the next one shown; the hidden ones keep their places", async () => {
      const stored = () => db.all<{ id: number }>("SELECT id FROM accounts ORDER BY position, id").map((r) => r.id);
      await row(page, a).focus();
      await page.keyboard.press("Alt+ArrowDown");
      const expected = ids.map((id) => (id === a ? c : id === c ? a : id));
      await expect.poll(() => all(page)).toEqual(expected);
      await expect.poll(stored).toEqual(expected);
      await expect(page.getByTestId("sidebar-reorder-live")).toHaveText(/, 2 of 2$/);
      await row(page, a).focus();
      await page.keyboard.press("Alt+ArrowUp");
      await expect.poll(() => all(page)).toEqual(ids);
      // a pointer drag skips it too: a dragged past c (b, hidden between them, keeps its place)
      const pitch = (await row(page, a).boundingBox())!.height;
      await drag(page, row(page, a), pitch + 4);
      await expect.poll(() => all(page)).toEqual(expected);
      await expect.poll(stored).toEqual(expected);
      await row(page, a).focus();
      await page.keyboard.press("Alt+ArrowUp");
      await expect.poll(() => all(page)).toEqual(ids);
    });

    await scenario("in an account that isn't kept, its row shows; left by a click, it stays until the pointer leaves", async () => {
      // into b with the folds open, then fold: b is where you are
      await heading(page).click();
      await row(page, b).click({ position: { x: 40, y: 14 } });
      await expect.poll(() => page.evaluate(() => (window as unknown as { __terno: { getApp: () => { accountId: number | null } } }).__terno.getApp().accountId)).toBe(b);
      await heading(page).click();
      await expect.poll(() => visible(page)).toEqual([a, b, c]);
      await expect(page.getByTestId("accounts-hidden-count")).toHaveText(String(ids.length - 3));
      // a click on a kept account takes you there: b stays under the pointer's neighbours
      // on its name (a short name's disclosure sits mid-row: a click there opens it instead)
      await row(page, c).click({ position: { x: 40, y: 14 } });
      await expect.poll(() => visible(page)).toEqual([a, b, c]);
      await page.mouse.move(900, 300);
      await expect.poll(() => visible(page)).toEqual([a, c]);
    });

    await scenario("a held account doesn't come back when Accounts opens and folds again (Codex code review #3)", async () => {
      await heading(page).click();
      await row(page, b).click({ position: { x: 40, y: 14 } });
      await expect.poll(() => appState(page)).toBe(b);
      await heading(page).click();
      // leave b by a click on the Inbox: b is held
      await page.getByTestId("nav-inbox").click();
      await expect.poll(() => visible(page)).toEqual([a, b, c]);
      // open and fold again without the pointer leaving the sidebar: the hold went with the open
      await heading(page).click();
      await heading(page).click();
      await expect.poll(() => visible(page)).toEqual([a, c]);
      await page.mouse.move(900, 300);
    });

    await scenario("a favorite of a hidden account: Rename… shows its field; removing it leaves focus on the heading (Codex code review #1, #4)", async () => {
      const acme = (await server.backend.store.accounts.list()).find((x) => x.displayName === "Acme Studio")!.id;
      expect([a, c]).not.toContain(acme);
      const own = (await server.backend.store.folders.list()).find((f) => f.accountId === acme && f.selectable && f.path.length === 1)!;
      // favorited with Accounts open
      await heading(page).click();
      await row(page, acme).dblclick({ position: { x: 40, y: 14 } });
      await page.getByTestId(`nav-own-${acme}-${own.key}`).click({ button: "right" });
      await page.getByTestId("folder-menu-favorite").click();
      const fav = page.getByTestId(`nav-fav-${acme}-${own.key}`);
      await expect(fav).toBeVisible();
      await page.getByTestId("nav-inbox").click();
      await heading(page).click();
      await page.mouse.move(900, 300);
      await expect.poll(() => visible(page)).toEqual([a, c]);
      // Rename… from the favorite: its account shows, with the field
      await fav.click({ button: "right" });
      await page.getByTestId("folder-menu-rename").click();
      const field = page.getByTestId(`folder-rename-${acme}-${own.key}`);
      await expect(field).toBeVisible();
      await expect(field).toBeFocused();
      await field.press("Escape");
      await expect.poll(() => visible(page)).toEqual([a, c]);
      // removed from the favorites by the keyboard: its rows are folded away, so the heading takes focus
      await fav.focus();
      await page.keyboard.press("Shift+F10");
      await page.getByTestId("folder-menu-favorite").click();
      await expect(fav).toHaveCount(0);
      await expect(heading(page)).toBeFocused();
    });

    await scenario("removing a kept account hands focus to the next one shown, past a hidden one (Codex code review #5)", async () => {
      // kept: a and c; b hidden between them
      await expect.poll(() => visible(page)).toEqual([a, c]);
      await row(page, a).focus();
      await page.keyboard.press("Shift+F10");
      await page.getByTestId("account-menu-remove").click();
      await page.getByTestId("account-remove-dialog-confirm").click();
      await expect(row(page, a)).toHaveCount(0);
      await expect(row(page, c)).toBeFocused();
    });
  });

  test.describe("its tip", () => {
    test.use({ tips: true });
    test("the first fold with none kept says how to keep some; a tick in another window ends it; a tick retires it", async ({ app: page, server }) => {
      const [first, second] = await all(page);
      const tip = page.getByTestId("tip-accounts-fold");
      /** another window's change, as the backend tells this one */
      const elsewhere = (pinned: number[]) => server.backend.server.invoke("settings.update", { sidebarPinnedAccounts: pinned }, { clientId: "other-window", origin: "renderer" as const });
      await scenario("offered on the first fold; another window's tick ends it (its ended)", async () => {
        await heading(page).click();
        await expect(tip).toBeVisible();
        await elsewhere([first!]);
        await expect(tip).toHaveCount(0);
        await expect.poll(() => visible(page)).toEqual([first]);
      });
      await scenario("held back by the day's gate, a tick in the menu retires it for good", async () => {
        await elsewhere([]);
        await expect.poll(() => visible(page)).toEqual([]);
        await page.evaluate(() => {
          localStorage.removeItem("terno:accounts-fold-tip");
          localStorage.setItem("terno:tips-last", String(Date.now()));
        });
        await heading(page).click();
        await heading(page).click();
        await expect(tip).toHaveCount(0);
        expect(await page.evaluate(() => localStorage.getItem("terno:accounts-fold-tip"))).toBeNull();
        await openMenu(page);
        await page.getByTestId(`accounts-menu-pin-${second}`).click();
        await page.keyboard.press("Escape");
        expect(await page.evaluate(() => localStorage.getItem("terno:accounts-fold-tip"))).toBe("shown");
      });
    });
  });
});
