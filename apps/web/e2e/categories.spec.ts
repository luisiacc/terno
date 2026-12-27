import { axeBothModes, expect, rows, test, scenario, freshStart, search, choosePill } from "./fixtures";
import { sqlDb } from "../../backend-dev/src/server";

test.describe("categories", () => {
  test("a new category, a view across accounts, ⌘K Add to", async ({ app: page, server }) => {
    await scenario("creates a new category from the picker by typing its name; new categories keep their mail out of the Inbox", async () => {
      const first = rows(page).first();
      const id = await first.getAttribute("data-thread-id");
      await first.dispatchEvent("mousedown");
      await page.keyboard.press("l");
      await expect(page.getByTestId("category-picker").getByRole("combobox")).toBeFocused();
      await page.keyboard.type("Proyecto Terno");
      await page.getByTestId("create-category").click();
      const cat = sqlDb(server.backend.store).get<{ id: number; show_in_inbox: number }>("SELECT id, show_in_inbox FROM categories WHERE name = 'Proyecto Terno'")!;
      expect(cat.show_in_inbox).toBe(0);
      await expect(page.getByTestId(`nav-category-${cat.id}`)).toContainText("Proyecto Terno");
      await expect(page.getByTestId(`nav-category-hidden-${cat.id}`)).toBeVisible();
      // filed there, it left the Inbox for the category's list
      await expect(page.locator(`[data-testid=thread-row][data-thread-id="${id}"]`)).toHaveCount(0);
      await page.getByTestId(`nav-category-${cat.id}`).click();
      await expect(page.locator(`[data-testid=thread-row][data-thread-id="${id}"]`)).toBeVisible();
    });
    await scenario("a category view gathers mail from several accounts", async () => {
      await freshStart(page);
      await page.getByTestId("sidebar").getByText("Lecturas", { exact: true }).click();
      await expect(page.getByTestId("list-title")).toHaveText("Lecturas");
      await expect(rows(page).first()).toBeVisible();
      // the account is quiet words at the row's end: a dot in a row is always a category
      expect(new Set(await page.getByTestId("account-label").allTextContents()).size).toBeGreaterThan(1);
      await expect(page.getByTestId("account-label").first().locator("[data-slot=category-dot]")).toHaveCount(0);
    });
    await scenario("⌘K “Add to” files the selection with the same snackbar and undo", async () => {
      await freshStart(page);
      const viajes = sqlDb(server.backend.store).get<{ id: number }>("SELECT id FROM categories WHERE name = 'Viajes'")!.id;
      const row = page.locator(`[data-testid=thread-row]:not(:has([data-slot=category-dot]))`).first();
      const id = (await row.getAttribute("data-thread-id"))!;
      await row.dispatchEvent("mousedown");
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      const before = Number((await page.getByTestId(`nav-category-${viajes}`).locator("[data-slot=nav-count]").textContent()) || 0);
      await page.keyboard.press("Meta+k");
      await page.getByTestId("palette-input").fill("add to viajes");
      await expect(page.getByRole("option", { selected: true })).toContainText("Add to “Viajes”");
      await page.keyboard.press("Enter");
      await expect(page.getByTestId("snackbar-title")).toHaveText("Added to Viajes");
      const target = page.locator(`[data-thread-id="${id}"]`);
      await expect(target.locator("[data-slot=category-dot]")).toHaveCount(1);
      const unread = (await target.getAttribute("data-unread")) !== null;
      if (unread) await expect(page.getByTestId(`nav-category-${viajes}`).locator("[data-slot=nav-count]")).toHaveText(String(before + 1));
      // plan 310: the row stays in the Inbox, so its new dot says the category's name for a moment; only that row's
      const pill = target.locator(`[data-category-pill][data-cat-dot="${viajes}"]`);
      await expect(pill).toHaveText("Viajes");
      await expect(page.locator("[data-category-pill]")).toHaveCount(1);
      await page.getByTestId("snackbar-undo").click();
      await expect(target.locator("[data-slot=category-dot]")).toHaveCount(0);
      await expect(page.locator("[data-category-pill]")).toHaveCount(0);
    });
    await scenario("plan 310: a filing's pill goes back to the dot after a few seconds", async () => {
      const viajes = sqlDb(server.backend.store).get<{ id: number }>("SELECT id FROM categories WHERE name = 'Viajes'")!.id;
      const row = page.locator(`[data-testid=thread-row]:not(:has([data-slot=category-dot]))`).first();
      const id = (await row.getAttribute("data-thread-id"))!;
      await row.dispatchEvent("mousedown");
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await page.keyboard.press("Meta+k");
      await page.getByTestId("palette-input").fill("add to viajes");
      await page.keyboard.press("Enter");
      const target = page.locator(`[data-thread-id="${id}"]`);
      await expect(target.locator("[data-category-pill]")).toHaveText("Viajes");
      // the pointer elsewhere: it doesn't hold it
      await page.mouse.move(0, 0);
      await expect(target.locator("[data-category-pill]")).toHaveCount(0, { timeout: 6000 });
      await expect(target.locator(`[data-slot=category-dot][data-cat-dot="${viajes}"]`)).toHaveCount(1);
    });
  });

  // plan 483: the filters are a variant (segments, Lumen's chips): this flow runs in each
  test("a category is its Inbox; archived, a row leaves it for Archived, and Move to Inbox brings it back", { tag: "@variant" }, async ({ app: page, server }) => {
    const db = sqlDb(server.backend.store);
    const members = (place: string) => `FROM thread_categories tc JOIN threads t ON t.id = tc.thread_id WHERE tc.category_id = c.id AND ${place}`;
    const unreadInInbox = "t.in_inbox = 1 AND t.unread_count > 0";
    const archivedHere = "t.in_inbox = 0 AND t.in_trash = 0 AND t.in_spam = 0";
    // a category with archived members and an unread conversation in its Inbox newer than all of them (so it heads Archived
    // once archived); the count's move is checked on it (Codex code review: never skipped)
    const cat = db.get<{ id: number; name: string; tid: number }>(
      `SELECT c.id, c.name, (SELECT t.id ${members(unreadInInbox)} ORDER BY t.last_date DESC, t.id DESC LIMIT 1) AS tid FROM categories c
       WHERE (SELECT max(t.last_date) ${members(unreadInInbox)}) > (SELECT max(t.last_date) ${members(archivedHere)})
         AND EXISTS (SELECT 1 FROM (SELECT t.unread_count ${members(archivedHere)} ORDER BY t.last_date DESC LIMIT 20) WHERE unread_count = 0) LIMIT 1`,
    )!;
    await page.getByTestId(`nav-category-${cat.id}`).click();
    await expect(page.getByTestId("list-title")).toHaveText(cat.name);
    await expect(rows(page).first()).toBeVisible();
    // what it lists is its Inbox: none of its archived members
    const listed = (await rows(page).evaluateAll((els) => els.map((e) => Number(e.getAttribute("data-thread-id")))));
    const archived = db.all<{ id: number }>(`SELECT t.id FROM thread_categories tc JOIN threads t ON t.id = tc.thread_id WHERE tc.category_id = ? AND t.in_inbox = 0`, cat.id).map((r) => r.id);
    expect(listed.filter((id) => archived.includes(id))).toEqual([]);
    const target = page.locator(`[data-testid=thread-row][data-thread-id="${cat.tid}"]`);
    await expect(target).toHaveAttribute("data-unread", /.*/);
    // the count is the category's Inbox's unread
    const count = page.getByTestId(`nav-category-${cat.id}`).locator("[data-slot=nav-count]");
    const inboxUnread = db.get<{ n: number }>(`SELECT count(*) n FROM thread_categories tc JOIN threads t ON t.id = tc.thread_id WHERE tc.category_id = ? AND t.in_inbox = 1 AND t.unread_count > 0`, cat.id)!.n;
    await expect(count).toHaveText(String(inboxUnread));
    // archived from its menu (never opened, so still unread): it leaves, and the count with it
    await target.click({ button: "right" });
    await page.getByTestId("menu-archive").click();
    await expect(target).toHaveCount(0);
    await expect(count).toHaveText(inboxUnread > 1 ? String(inboxUnread - 1) : "");
    // Archived, in the filters' menu (the segments' ⋯ menu, or Lumen's More): ticked, the list is the category's archived
    const menu = page.locator("[data-testid=filter-menu], [data-testid=quick-filter-more]");
    const archivedItem = page.locator("[data-testid=filter-option-archived], [data-testid=quick-filter-archived]");
    const archivedOn = page.locator("[data-testid=filter-menu][data-active], [data-testid=quick-filter-archived-on]");
    await expect(archivedOn).toHaveCount(0);
    await menu.click();
    await expect(archivedItem).toHaveAttribute("aria-checked", "false");
    await archivedItem.click();
    await expect(archivedOn).toBeVisible();
    await expect(page.getByTestId("list-title")).toHaveText(cat.name);
    await expect(page.getByTestId("list-subtitle")).toHaveCount(0);
    await expect(target).toBeVisible();
    // with a filter too: Unread filters Archived in place (the row, still unread, stays; the read ones go), All brings them back
    const read = page.locator("[data-testid=thread-row]:not([data-unread])");
    await expect(read.first()).toBeVisible();
    const unreadChoice = page.locator("[data-testid=filter-segment-unread], [data-testid=quick-filter-unread]");
    const allChoice = page.locator("[data-testid=filter-segment-all], [data-testid=quick-filter-all]");
    await unreadChoice.click();
    await expect(unreadChoice).toHaveAttribute("aria-pressed", "true");
    await expect(archivedOn).toBeVisible();
    await expect(read).toHaveCount(0);
    await expect(target).toBeVisible();
    await axeBothModes(page, "[data-testid=list-header]");
    await allChoice.click();
    await expect(allChoice).toHaveAttribute("aria-pressed", "true");
    await expect(archivedOn).toBeVisible();
    await expect(read.first()).toBeVisible();
    // its reader offers the way back (Archive would do nothing here), and e does nothing (Codex code review)
    await target.click();
    await expect(page.getByTestId("action-archive")).toHaveCount(0);
    await page.keyboard.press("e");
    await expect(target).toBeVisible();
    await page.getByTestId("action-inbox").click();
    await expect(target).toHaveCount(0);
    // Archived off: the category's Inbox again, the row with it
    await menu.click();
    await expect(archivedItem).toHaveAttribute("aria-checked", "true");
    await archivedItem.click();
    await expect(archivedOn).toHaveCount(0);
    await expect(target).toBeVisible();
  });
});

test.describe("a category hidden from the Inbox (plan 83)", () => {
  test("right-click → Show in Inbox off: its rows leave the Inbox and its count; the category keeps them; Undo brings them back", async ({ app: page, server }) => {
    const db = sqlDb(server.backend.store);
    // the category with the most Inbox threads in the seed
    const { id: cat, name } = db.get<{ id: number; name: string }>(
      `SELECT c.id, c.name FROM categories c JOIN thread_categories tc ON tc.category_id = c.id JOIN threads t ON t.id = tc.thread_id
       WHERE t.in_inbox = 1 GROUP BY c.id ORDER BY count(*) DESC LIMIT 1`,
    )!;
    const hiddenUnread = () =>
      db.get<{ c: number }>(
        "SELECT count(*) AS c FROM threads t WHERE t.in_inbox = 1 AND t.tab = 0 AND t.unread_count > 0 AND NOT EXISTS (SELECT 1 FROM thread_categories h JOIN categories k ON k.id = h.category_id WHERE h.thread_id = t.id AND k.show_in_inbox = 0)",
      )!.c;
    const inboxCount = page.getByTestId("nav-inbox").locator("[data-slot=nav-count]");
    await expect(inboxCount).toHaveText(String(hiddenUnread()));
    const inCat = page.locator(`[data-testid=thread-row]:has([data-cat-dot="${cat}"])`);
    // (its mail is newsletters: All holds them, plan 578)
    await choosePill(page, "all");
    await expect(inCat.first()).toBeVisible();

    await page.getByTestId(`nav-category-${cat}`).click({ button: "right" });
    const item = page.getByTestId("category-menu-show-in-inbox");
    await expect(item).toHaveAttribute("aria-checked", "true");
    await item.click();
    await expect(page.getByTestId("snack").filter({ hasText: `${name} is hidden from the Inbox` })).toBeVisible();
    await expect(inCat).toHaveCount(0);
    await expect(page.getByTestId(`nav-category-hidden-${cat}`)).toBeVisible();
    expect(db.get("SELECT show_in_inbox FROM categories WHERE id = ?", cat)).toEqual({ show_in_inbox: 0 });
    await expect(inboxCount).toHaveText(String(hiddenUnread()));
    await expect(rows(page).first()).toBeVisible();

    // where the mail is now: the category's own list
    await page.getByTestId(`nav-category-${cat}`).click();
    await expect(page.getByTestId("list-title")).toHaveText(name);
    // (its rows don't repeat the category they're in)
    await expect(rows(page).first()).toBeVisible();
    await expect(inCat).toHaveCount(0);
    // a search from here looks everywhere: there the rows say it again
    await search(page, `category:"${name}"`);
    await expect(inCat.first()).toBeVisible();
    await page.getByRole("button", { name: "Clear search" }).click();
    await expect(inCat).toHaveCount(0);
    await page.getByTestId("nav-inbox").click();
    await expect(inCat).toHaveCount(0);

    await page.keyboard.press("z");
    await expect(inCat.first()).toBeVisible();
    await expect(page.getByTestId(`nav-category-hidden-${cat}`)).toHaveCount(0);
    expect(db.get("SELECT show_in_inbox FROM categories WHERE id = ?", cat)).toEqual({ show_in_inbox: 1 });
  });

  test("right-click → Delete…: Cancel keeps it; Delete removes it, keeps its mail, and its open list goes back to the Inbox", async ({ app: page, server }) => {
    const db = sqlDb(server.backend.store);
    const { id: cat, name } = db.get<{ id: number; name: string }>("SELECT id, name FROM categories WHERE name = 'Facturas'")!;
    const threads = () => db.get<{ c: number }>("SELECT count(*) AS c FROM threads")!.c;
    const before = threads();
    const nav = page.getByTestId(`nav-category-${cat}`);
    await nav.click();
    await expect(page.getByTestId("list-title")).toHaveText(name);

    await nav.click({ button: "right" });
    await page.getByTestId("category-menu-delete").click();
    const dialog = page.getByTestId("category-delete-dialog");
    await expect(dialog).toContainText(`Delete “${name}”?`);
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(nav).toBeVisible();

    // the row has focus, and the delete answers after the dialog has handed it back
    await nav.focus();
    const handlers = (server.backend.server as unknown as { handlers: Record<string, (...a: unknown[]) => Promise<unknown>> }).handlers;
    const remove = handlers["categories.delete"]!;
    handlers["categories.delete"] = async (...a) => (await new Promise((r) => setTimeout(r, 300)), remove(...a));
    await nav.click({ button: "right" });
    await page.getByTestId("category-menu-delete").click();
    await page.getByTestId("category-delete-dialog-confirm").click();
    await expect(page.getByTestId("snack").filter({ hasText: `“${name}” deleted` })).toBeVisible();
    await expect(nav).toHaveCount(0);
    await expect(page.getByTestId("nav-inbox")).toBeFocused();
    // the Inbox (whose title is a greeting in some designs)
    expect(await page.evaluate(() => (window as unknown as { __terno: { getApp(): { categoryId: number | null; view: string } } }).__terno.getApp())).toMatchObject({ categoryId: null, view: "inbox" });
    expect(db.get("SELECT id FROM categories WHERE id = ?", cat)).toBeUndefined();
    expect(threads()).toBe(before);
  });

  test("Settings → Categories: the Show in Inbox switch hides it, and says so in the row", async ({ app: page, server }) => {
    const db = sqlDb(server.backend.store);
    const facturas = db.get<{ id: number }>("SELECT id FROM categories WHERE name = 'Facturas'")!.id;
    await page.getByTestId("open-settings").click();
    await page.getByTestId("tab-categories").click();
    const item = page.getByTestId(`category-stats-${facturas}`);
    await item.getByTestId("category-toggle").click();
    const toggle = item.getByRole("switch", { name: "Show in Inbox" });
    await expect(toggle).toBeChecked();
    await toggle.click();
    await expect(toggle).not.toBeChecked();
    await expect.poll(() => db.get("SELECT show_in_inbox FROM categories WHERE id = ?", facturas)).toEqual({ show_in_inbox: 0 });
    await expect(item.getByTestId("category-toggle")).toContainText("Hidden from the Inbox");
    await toggle.click();
    await expect.poll(() => db.get("SELECT show_in_inbox FROM categories WHERE id = ?", facturas)).toEqual({ show_in_inbox: 1 });
  });

});
