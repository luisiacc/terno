/**
 * Plan 80: a category's Review list answers its suggestions from the rows: ✓
 * files the conversation, Always ▾ files the same subject from the sender (or
 * everything from them) now and in the future, with one Undo for both.
 */
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import type { DevServer } from "../../backend-dev/src/server";
import { sqlDb } from "../../backend-dev/src/server";
import { expect, focusList, test, openReview, suggestedIn } from "./fixtures";

const ctx = { clientId: "test", origin: "dev" } as const;
const SUBJECT = "Tu recibo de Rappi";
const toast = (page: Page, text: string | RegExp) => page.locator("[data-testid=snack]").filter({ hasText: text });

/**
 * Three uncategorized Rappi receipts with a pending Facturas suggestion; two of them (and only those) share one
 * subject. A fresh page (counts at boot) on the Review list. The two fold into one row (plan 323); unless asked not to,
 * "1 more" unfolds them, so each answers itself.
 */
async function reviewing(page: Page, server: DevServer, { unfold = true }: { unfold?: boolean } = {}) {
  const db = sqlDb(server.backend.store);
  const facturas = db.get<{ id: number }>("SELECT id FROM categories WHERE name = 'Facturas'")!.id;
  const threads = db
    .all<{ id: number }>(
      `SELECT t.id FROM threads t WHERE t.in_inbox = 1 AND t.last_from_email = 'recibos@rappi.com'
       AND NOT EXISTS (SELECT 1 FROM thread_categories WHERE thread_id = t.id) ORDER BY t.last_date DESC LIMIT 3`,
    )
    .map((r) => r.id);
  expect(threads).toHaveLength(3);
  for (const [i, t] of threads.entries()) {
    if (i < 2) {
      db.run("UPDATE messages SET subject = ?, subject_norm = lower(?) WHERE thread_id = ?", SUBJECT, SUBJECT, t);
      // the row's own subject too (what To sort folds by, plan 323)
      db.run("UPDATE threads SET subject = ? WHERE id = ?", SUBJECT, t);
    }
    db.run("INSERT OR REPLACE INTO cls_decisions (thread_id, category_id, kind, p, explain_json, at) VALUES (?, ?, 'suggest', 0.91, '[]', ?)", t, facturas, Date.now());
  }
  const sameSubject = db.get<{ c: number }>(
    `SELECT count(DISTINCT m.thread_id) c FROM messages m JOIN threads t ON t.id = m.thread_id
     WHERE m.from_email = 'recibos@rappi.com' AND m.subject_norm = lower(?) AND m.is_sent = 0 AND t.in_trash = 0 AND t.in_spam = 0
     AND NOT EXISTS (SELECT 1 FROM thread_categories WHERE thread_id = t.id AND category_id = ?)`,
    SUBJECT,
    facturas,
  )!.c;
  const fromRappi = () =>
    db.get<{ c: number }>(
      `SELECT count(DISTINCT m.thread_id) c FROM messages m JOIN threads t ON t.id = m.thread_id
       WHERE m.from_email = 'recibos@rappi.com' AND m.is_sent = 0 AND t.in_trash = 0 AND t.in_spam = 0
       AND NOT EXISTS (SELECT 1 FROM thread_categories WHERE thread_id = t.id AND category_id = ?)`,
      facturas,
    )!.c;
  const filed = (t: number) => db.get<{ added_by: string }>("SELECT added_by FROM thread_categories WHERE thread_id = ? AND category_id = ?", t, facturas)?.added_by ?? null;
  // the filters about this sender (the demo mailbox has its own)
  const filters = () =>
    db.all<{ name: string; rule_json: string }>("SELECT name, rule_json FROM filters WHERE rule_json LIKE '%recibos@rappi.com%' ORDER BY id").map((f) => ({ name: f.name, rule: JSON.parse(f.rule_json) as unknown }));
  await page.reload();
  await page.locator("[data-ready]").waitFor();
  await openReview(page, facturas);
  await expect(page.getByTestId("list-title")).toHaveText("Sort into categories");
  await expect(page.getByTestId("review-category")).toContainText("Facturas");
  await expect(page.getByTestId("thread-row")).toHaveCount(2);
  if (unfold) {
    await page.getByTestId("row-review-more").click();
    await expect(page.getByTestId("thread-row")).toHaveCount(3);
  }
  return { db, facturas, threads, sameSubject, fromRappi, filed, filters };
}

/** the open thread (the list's cursor), if any */
const cursor = async (page: Page) => (await page.locator("[data-testid=thread-row][data-cursor]").count()) ? Number(await page.locator("[data-testid=thread-row][data-cursor]").getAttribute("data-thread-id")) : null;

const row = (page: Page, id: number) => page.locator(`[data-testid=thread-row][data-thread-id="${id}"]`);
/** A row's answers: buttons laid over it from outside the list (plan 158: an option holds no button) */
const answer = (page: Page, id: number, which: "accept" | "always" | "reject") => page.locator(`[data-testid=row-review-${which}][data-thread-id="${id}"]`);

test.describe("Review list: answering from the rows (plan 80)", () => {
  test("another Review list of the same size: its buttons answer its own rows, never the last list's (plan 158)", async ({ app: page, server }) => {
    const db = sqlDb(server.backend.store);
    const facturas = db.get<{ id: number }>("SELECT id FROM categories WHERE name = 'Facturas'")!.id;
    const other = db.get<{ id: number }>("SELECT id FROM categories WHERE id != ? ORDER BY id LIMIT 1", facturas)!.id;
    db.run("DELETE FROM cls_decisions WHERE category_id = ? AND kind = 'suggest'", other);
    const mine = db.all<{ id: number }>(
      `SELECT t.id FROM threads t WHERE t.in_inbox = 1 AND t.last_from_email != 'recibos@rappi.com'
       AND NOT EXISTS (SELECT 1 FROM thread_categories WHERE thread_id = t.id) ORDER BY t.last_date DESC LIMIT 3`,
    ).map((r) => r.id);
    for (const t of mine) db.run("INSERT OR REPLACE INTO cls_decisions (thread_id, category_id, kind, p, explain_json, at) VALUES (?, ?, 'suggest', 0.91, '[]', ?)", t, other, Date.now());
    await reviewing(page, server);
    await openReview(page, other);
    await expect(page.getByTestId("thread-row")).toHaveCount(3);
    const shown = await page.getByTestId("thread-row").evaluateAll((rows) => rows.map((r) => Number((r as HTMLElement).dataset.threadId)).sort());
    await expect.poll(() => page.getByTestId("row-review-accept").evaluateAll((b) => b.map((x) => Number((x as HTMLElement).dataset.threadId)).sort())).toEqual(shown);
  });

  test("the answers are real buttons: named, Tab reaches the open row's, Enter answers, y still does, axe-clean (plan 158)", async ({ app: page, server }) => {
    const { threads, filed } = await reviewing(page, server);
    await expect(page.getByRole("button", { name: "Add to Facturas" })).toHaveCount(3);
    // laid over the row's own room for them
    const slot = await row(page, threads[0]!).locator("[data-review-slot] > span").first().boundingBox();
    const button = await answer(page, threads[0]!, "accept").boundingBox();
    expect(Math.abs(slot!.x - button!.x) + Math.abs(slot!.y - button!.y)).toBeLessThanOrEqual(1);
    const violations = (await new AxeBuilder({ page }).include("[data-testid=thread-list]").analyze()).violations.map((v) => v.id);
    expect(violations).toEqual([]);
    await row(page, threads[0]!).click();
    await focusList(page);
    await page.keyboard.press("Tab");
    await expect(answer(page, threads[0]!, "accept")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(row(page, threads[0]!)).toHaveCount(0);
    await expect.poll(() => filed(threads[0]!)).toBe("suggestion");
    await expect(page.getByRole("listbox", { name: "Conversations", exact: true })).toBeFocused();
    const next = (await cursor(page))!;
    await page.keyboard.press("y");
    await expect(row(page, next)).toHaveCount(0);
  });

  test("only Review rows have the controls; ✓ files it as accepted, the row leaves, nothing opens", { tag: "@variant" }, async ({ app: page, server }) => {
    await expect(page.getByTestId("thread-row").first()).toBeVisible();
    await expect(page.getByTestId("row-review-accept")).toHaveCount(0);
    const { facturas, threads, filed } = await reviewing(page, server);
    await expect(page.getByTestId("row-review-accept")).toHaveCount(3);
    await expect(answer(page, threads[0]!, "accept")).toHaveAttribute("title", "Add to Facturas");

    // a row that isn't the open one: pressing its ✓ opens nothing
    const open = await cursor(page);
    const target = threads.find((t) => t !== open)!;
    await answer(page, target, "accept").click();
    await expect(row(page, target)).toHaveCount(0);
    await expect(page.getByTestId("thread-row")).toHaveCount(2);
    await expect.poll(() => filed(target)).toBe("suggestion");
    expect(await cursor(page)).toBe(open);
    await expect(page.getByTestId("category-snackbar")).toBeVisible();
    await expect.poll(() => suggestedIn(page, facturas)).toBe(2);
    // the snackbar's undo puts it back in Review
    await page.getByTestId("snackbar-undo").click();
    await expect.poll(() => filed(target)).toBeNull();
    await expect(row(page, target)).toHaveCount(1);
  });

  test("y and n in Review answer this category's suggestion; the row leaves and the selection moves on", async ({ app: page, server }) => {
    const { db, threads, filed } = await reviewing(page, server);
    await row(page, threads[0]!).dispatchEvent("mousedown");
    await expect(row(page, threads[0]!)).toHaveAttribute("data-cursor", "true");
    await focusList(page);
    await page.keyboard.press("y");
    await expect(row(page, threads[0]!)).toHaveCount(0);
    await expect(row(page, threads[1]!)).toHaveAttribute("data-cursor", "true");
    await expect.poll(() => filed(threads[0]!)).toBe("suggestion");
    // Esc puts the snackbar away once it's up; without it, Esc leaves Review for the category (plan 158)
    await expect(page.getByTestId("category-snackbar")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("category-snackbar")).toHaveCount(0);
    await page.keyboard.press("n");
    await expect(row(page, threads[1]!)).toHaveCount(0);
    await expect.poll(() => db.get("SELECT label, source FROM cls_examples WHERE thread_id = ?", threads[1]!)).toEqual({ label: -1, source: "reject" });
    expect(filed(threads[1]!)).toBeNull();
  });

  test("× says it isn't this category (plan 200): on its pill, from the pointer, from Tab, and in the thread menu; nothing filed, the row leaves", async ({ app: page, server }) => {
    const { db, threads, filed } = await reviewing(page, server);
    const rejected = (t: number) => db.get("SELECT label, source FROM cls_examples WHERE thread_id = ?", t);
    // (the rows' own: the reader's chip on the open row says it too)
    await expect(page.getByTestId("row-review-reject").and(page.getByRole("button", { name: "Not Facturas", exact: true }))).toHaveCount(3);
    // laid exactly over the row's drawn ×, the pills' height, inside the list's column
    const drawn = (await row(page, threads[0]!).locator("[data-review-slot] > span").nth(2).boundingBox())!;
    const button = (await answer(page, threads[0]!, "reject").boundingBox())!;
    for (const k of ["x", "y", "width", "height"] as const) expect(Math.abs(drawn[k] - button[k])).toBeLessThanOrEqual(1);
    expect(button.height).toBe(24);
    const list = (await page.getByTestId("thread-list").boundingBox())!;
    expect(button.x + button.width).toBeLessThanOrEqual(list.x + list.width);
    const always = (await answer(page, threads[0]!, "always").boundingBox())!;
    expect(always.x + always.width).toBeLessThanOrEqual(button.x);

    // a row that isn't the open one: pressed, it leaves, nothing is filed, nothing opens
    const open = await cursor(page);
    const target = threads.find((t) => t !== open)!;
    await answer(page, target, "reject").click();
    await expect(row(page, target)).toHaveCount(0);
    await expect.poll(() => rejected(target)).toEqual({ label: -1, source: "reject" });
    expect(filed(target)).toBeNull();
    expect(await cursor(page)).toBe(open);

    // the open row's, by Tab past its other two answers; Enter, and the list has focus back
    const mine = threads.find((t) => t !== target)!;
    await row(page, mine).click();
    await focusList(page);
    for (const which of ["accept", "always", "reject"] as const) {
      await page.keyboard.press("Tab");
      await expect(answer(page, mine, which)).toBeFocused();
    }
    await page.keyboard.press("Enter");
    await expect(row(page, mine)).toHaveCount(0);
    await expect.poll(() => rejected(mine)).toEqual({ label: -1, source: "reject" });
    await expect(page.getByRole("listbox", { name: "Conversations", exact: true })).toBeFocused();

    // and the thread menu, under its yes
    const last = threads.find((t) => t !== target && t !== mine)!;
    await row(page, last).click({ button: "right" });
    await expect(page.getByTestId("thread-menu").getByTestId("menu-review-reject")).toHaveText("Not Facturas");
    await page.getByTestId("thread-menu").getByTestId("menu-review-reject").click();
    await expect(row(page, last)).toHaveCount(0);
    await expect.poll(() => rejected(last)).toEqual({ label: -1, source: "reject" });
    expect(filed(last)).toBeNull();
  });

  test("the switcher lists the categories in the sidebar's order, not by count; the one in view at 0 stays in its own place (plan 200)", async ({ app: page, server }) => {
    const db = sqlDb(server.backend.store);
    const order = await page.locator("[data-testid^=nav-category-]:not([data-testid^=nav-category-hidden-])").evaluateAll((els) => els.map((e) => Number(e.getAttribute("data-testid")!.slice("nav-category-".length))));
    const [a, b, c] = order as [number, number, number];
    db.run("DELETE FROM cls_decisions WHERE kind = 'suggest'");
    const free = db.all<{ id: number }>("SELECT t.id FROM threads t WHERE t.in_inbox = 1 AND NOT EXISTS (SELECT 1 FROM thread_categories WHERE thread_id = t.id) ORDER BY t.last_date DESC LIMIT 6").map((t) => t.id);
    expect(free).toHaveLength(6);
    // by count: c (3), a (2), b (1); the sidebar's: a, b, c
    for (const [i, t] of free.entries()) db.run("INSERT INTO cls_decisions (thread_id, category_id, kind, p, explain_json, at) VALUES (?, ?, 'suggest', 0.8, '[]', ?)", t, i < 3 ? c : i < 5 ? a : b, Date.now());
    await page.reload();
    await page.locator("[data-ready]").waitFor();
    await openReview(page, b);
    await expect(page.getByTestId("thread-row")).toHaveCount(1);
    const listed = () => page.locator("[data-testid^=review-category-]").evaluateAll((els) => els.map((e) => Number(e.getAttribute("data-testid")!.slice("review-category-".length))));
    await page.getByTestId("review-category").click();
    expect(await listed()).toEqual([a, b, c]);
    await page.keyboard.press("Escape");
    // its one answered: still a choice, at 0, where it was
    await page.getByTestId("thread-row").first().dispatchEvent("mousedown");
    await focusList(page);
    await page.keyboard.press("n");
    await expect(page.getByTestId("thread-row")).toHaveCount(0);
    await page.getByTestId("review-category").click();
    expect(await listed()).toEqual([a, b, c]);
    await expect(page.getByTestId(`review-category-${b}`)).toContainText("0");
    await page.keyboard.press("Escape");
  });

  test("Always ▾ offers the same subject first, then all from the sender, counted; Escape gives the list back", async ({ app: page, server }) => {
    const { threads, sameSubject, fromRappi } = await reviewing(page, server);
    const all = fromRappi();
    expect(sameSubject).toBe(2);
    expect(all).toBeGreaterThan(sameSubject);
    const open = await cursor(page);
    await answer(page, threads[1]!, "always").click();
    const menu = page.getByTestId("review-always-menu");
    await expect(menu).toBeVisible();
    await expect(menu).toContainText("Add to Facturas, now and in the future");
    const items = menu.getByRole("menuitem");
    await expect(items).toHaveCount(2);
    // plan 91: the label every offer list uses
    await expect(items.nth(0)).toContainText(`Same sender and subject${SUBJECT}`);
    await expect(items.nth(1)).toContainText("Everything from Rappirecibos@rappi.com");
    await expect(page.getByTestId("review-always-subject-count")).toHaveText(String(sameSubject));
    await expect(page.getByTestId("review-always-sender-count")).toHaveText(String(Math.min(all, 1000)));
    // the press didn't open the row; shortcuts wait while the menu is open (j would move the cursor)
    expect(await cursor(page)).toBe(open);
    await page.keyboard.press("j");
    expect(await cursor(page)).toBe(open);
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(page.locator("[data-testid=thread-list] [role=listbox]")).toBeFocused();
    await expect(page.getByTestId("thread-row")).toHaveCount(3);
    // a click outside closes it (modal, as the thread menu: the click goes no further) and the list keeps the focus
    await answer(page, threads[1]!, "always").click();
    await expect(menu).toBeVisible();
    await page.mouse.click(5, 5);
    await expect(menu).toHaveCount(0);
    await expect(page.locator("[data-testid=thread-list] [role=listbox]")).toBeFocused();
    await expect(page.getByTestId("thread-row")).toHaveCount(3);
  });

  test("Always → same subject files exactly those now and saves the filter; one Undo takes back both", async ({ app: page, server }) => {
    const { facturas, threads, filed, filters } = await reviewing(page, server);
    await answer(page, threads[1]!, "always").click();
    await page.getByTestId("review-always-subject").click();
    await expect(toast(page, "2 added to Facturas, future mail too")).toBeVisible();
    for (const t of threads.slice(0, 2)) await expect.poll(() => filed(t)).toBe("bulk");
    expect(filed(threads[2]!)).toBeNull();
    expect(filters()).toEqual([
      {
        name: `Rappi · ${SUBJECT} → Facturas`,
        rule: { match: "all", conditions: [{ field: "from", op: "equals", value: "recibos@rappi.com" }, { field: "subject", op: "equals", value: SUBJECT }], actions: [{ type: "addCategory", categoryId: facturas }] },
      },
    ]);
    // what was filed left Review: only the receipt with another subject is still there
    await expect(page.getByTestId("thread-row")).toHaveCount(1);
    await expect(row(page, threads[2]!)).toHaveCount(1);

    await toast(page, "future mail too").getByRole("button", { name: "Undo, and stop adding future mail" }).click();
    await expect.poll(() => filters()).toEqual([]);
    for (const t of threads.slice(0, 2)) await expect.poll(() => filed(t)).toBeNull();
    await expect(page.getByTestId("thread-row")).toHaveCount(3);
  });

  test("Always → all from the sender, with z as its undo; the thread menu offers the same answers", async ({ app: page, server }) => {
    const { facturas, threads, filed, filters, fromRappi } = await reviewing(page, server);
    await row(page, threads[2]!).click({ button: "right" });
    const menu = page.getByTestId("thread-menu");
    await expect(menu.getByTestId("menu-review-accept")).toHaveText("Add to Facturas");
    await menu.getByTestId("menu-review-always").hover();
    const sub = page.getByTestId("menu-review-always-list");
    await expect(sub.getByTestId("menu-review-always-subject")).toBeVisible();
    await sub.getByTestId("menu-review-always-sender").click();
    await expect(toast(page, /added to Facturas, future mail too/)).toBeVisible();
    await expect.poll(() => fromRappi()).toBe(0);
    expect(filters()).toEqual([{ name: "Rappi → Facturas", rule: { match: "all", conditions: [{ field: "from", op: "equals", value: "recibos@rappi.com" }], actions: [{ type: "addCategory", categoryId: facturas }] } }]);
    await expect(page.getByTestId("thread-row")).toHaveCount(0);

    await focusList(page);
    await page.keyboard.press("z");
    await expect.poll(() => filters()).toEqual([]);
    await expect.poll(() => filed(threads[2]!)).toBeNull();
    await expect(page.getByTestId("thread-row")).toHaveCount(3);
  });
});

test("the controls and the open menu are axe-clean and read well in light and dark", async ({ app: page, server }) => {
  for (const theme of ["light", "dark"] as const) {
    await server.backend.server.invoke("settings.update", { theme }, ctx);
    const { threads } = await reviewing(page, server);
    await row(page, threads[0]!).dispatchEvent("mousedown");
    await row(page, threads[1]!).hover();
    await answer(page, threads[1]!, "always").click();
    await expect(page.getByTestId("review-always-subject-count")).toBeVisible();
    const r = await new AxeBuilder({ page }).setLegacyMode().include("[data-testid=review-always-menu]").include("[data-testid=thread-list]").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    expect(r.violations.map((v) => `${theme} ${v.id}: ${v.nodes.map((n) => n.html.slice(0, 120)).join(", ")}`)).toEqual([]);
    await page.keyboard.press("Escape");
  }
});

test.describe("To sort folds look-alike mail and leaves out hidden accounts (plan 323)", () => {
  test("one sender's same subject is one row: it says how many, ✓ files them all, Undo brings it back, “1 more” unfolds it", async ({ app: page, server }) => {
    const { facturas, threads, filed } = await reviewing(page, server, { unfold: false });
    const more = page.getByTestId("row-review-more");
    const head = Number(await more.getAttribute("data-thread-id"));
    expect(threads.slice(0, 2)).toContain(head);
    await expect(row(page, head).locator("[data-review-more]")).toHaveText("1 more");
    await expect(more).toHaveAccessibleName("Show the other one on its own");
    await expect(answer(page, head, "accept")).toHaveAccessibleName("Add 2 to Facturas");
    await expect(answer(page, head, "reject")).toHaveAccessibleName("None of these 2 are Facturas");
    // the open row's reader chip answers for the same two (plan 323), and says so
    await expect(page.getByTestId("reader-subject")).toHaveText(SUBJECT);
    await expect(page.getByTestId("suggestion-reject")).toHaveAccessibleName("None of these 2 are Facturas");

    await answer(page, head, "accept").click();
    await expect(page.getByTestId("thread-row")).toHaveCount(1);
    for (const t of threads.slice(0, 2)) await expect.poll(() => filed(t)).toBe("suggestion");
    await expect.poll(() => suggestedIn(page, facturas)).toBe(1);
    await expect(page.getByTestId("category-snackbar")).toContainText("2 conversations added to Facturas");
    await page.getByTestId("snackbar-undo").click();
    for (const t of threads.slice(0, 2)) await expect.poll(() => filed(t)).toBeNull();
    await expect(page.getByTestId("thread-row")).toHaveCount(2);

    // folded, axe-clean; open, Tab walks its answers to “1 more”, Enter unfolds it and gives the list focus back; the open
    // row is never folded away, and each row answers alone
    const folded = Number(await more.getAttribute("data-thread-id"));
    const violations = (await new AxeBuilder({ page }).include("[data-testid=thread-list]").analyze()).violations.map((v) => v.id);
    expect(violations).toEqual([]);
    await row(page, folded).click({ position: { x: 24, y: 8 } });
    await focusList(page);
    for (const which of ["accept", "always", "reject"] as const) {
      await page.keyboard.press("Tab");
      await expect(answer(page, folded, which)).toBeFocused();
    }
    await page.keyboard.press("Tab");
    await expect(more).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("thread-row")).toHaveCount(3);
    await expect(more).toHaveCount(0);
    await expect(page.getByRole("listbox", { name: "Conversations", exact: true })).toBeFocused();
    expect(await cursor(page)).toBe(folded);
    await expect(page.getByRole("button", { name: "Add to Facturas", exact: true })).toHaveCount(3);
  });

  test("× on a folded row says no for both; an account out of the all-accounts Inbox has nothing to sort", async ({ app: page, server }) => {
    const { db, facturas, threads, filed } = await reviewing(page, server, { unfold: false });
    const head = Number(await page.getByTestId("row-review-more").getAttribute("data-thread-id"));
    await answer(page, head, "reject").click();
    await expect(page.getByTestId("thread-row")).toHaveCount(1);
    for (const t of threads.slice(0, 2)) await expect.poll(() => db.get("SELECT label, source FROM cls_examples WHERE thread_id = ?", t)).toEqual({ label: -1, source: "reject" });
    expect(filed(threads[0]!)).toBeNull();

    // the receipt left is in an account taken out of the all-accounts Inbox: gone from To sort and its number, back with it
    const account = db.get<{ a: number }>("SELECT account_id AS a FROM threads WHERE id = ?", threads[2]!)!.a;
    await expect.poll(() => suggestedIn(page, facturas)).toBe(1);
    const dev = { clientId: "setup", origin: "dev" as const };
    try {
      await server.backend.server.invoke("accounts.update", { id: account, unified: false }, dev);
      await expect.poll(() => suggestedIn(page, facturas)).toBe(0);
      await expect(page.getByTestId("thread-row")).toHaveCount(0);
    } finally {
      await server.backend.server.invoke("accounts.update", { id: account, unified: true }, dev);
    }
    await expect.poll(() => suggestedIn(page, facturas)).toBe(1);
  });
});

test.describe("To sort in List, beside what's open (plan 590)", () => {
  test.use({ layout: "list" });
  test("a one-line row's answers are whole, clear of its date and inside the list at every width; each button is over its own; “1 more” unfolds", async ({ app: page, server }) => {
    const { threads, filed } = await reviewing(page, server, { unfold: false });
    await expect(page.getByTestId("row-review-more")).toBeVisible();
    const head = Number(await page.getByTestId("row-review-more").getAttribute("data-thread-id"));
    const other = threads[2]!;
    await row(page, other).getByTestId("row-subject").click();
    await expect(page.getByTestId("list-page")).toBeVisible();
    const edge = page.getByTestId("pane-handle-list");
    await edge.focus();
    await page.keyboard.press("Home");
    await page.keyboard.press("Shift+ArrowRight");
    await page.keyboard.press("ArrowRight");
    // the answers are glyphs here: the header says of which category
    await expect.poll(() => page.getByTestId("review-category").getByText("Facturas").first().evaluate((el) => el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().width > 30)).toBe(true);
    await page.keyboard.press("Home");
    for (const step of ["", "Shift+ArrowRight", "Shift+ArrowRight", "Shift+ArrowRight"]) {
      if (step) await page.keyboard.press(step);
      // the buttons follow the rows' pills, and nothing is over another
      await expect.poll(() => page.evaluate((id) => {
        const list = document.querySelector("[data-testid=thread-list] [role=listbox]")!.getBoundingClientRect();
        const r = document.querySelector(`[data-testid=thread-row][data-thread-id="${id}"]`)!;
        const pills = [...r.querySelector("[data-review-slot]")!.children].map((el) => el.getBoundingClientRect());
        const buttons = ["accept", "always", "reject"].map((w) => document.querySelector(`[data-testid=row-review-${w}][data-thread-id="${id}"]`)!.getBoundingClientRect());
        const date = r.querySelector("[data-testid=row-date]")!.getBoundingClientRect();
        const subject = r.querySelector("[data-testid=row-subject]")!.getBoundingClientRect();
        return {
          whole: pills.every((p) => p.width >= 24 && p.right <= list.right),
          clear: date.width === 0 || pills[2]!.right <= date.left,
          over: pills.every((p, i) => Math.abs(p.left - buttons[i]!.left) < 1 && Math.abs(p.width - buttons[i]!.width) < 1),
          subject: subject.width > 20 && subject.right <= pills[0]!.left,
        };
      }, other)).toEqual({ whole: true, clear: true, over: true, subject: true });
    }
    await expect(answer(page, head, "accept")).toHaveAccessibleName("Add 2 to Facturas");
    await page.getByTestId("row-review-more").click();
    await expect(page.getByTestId("thread-row")).toHaveCount(3);
    await answer(page, threads[1]!, "accept").click();
    await expect.poll(() => filed(threads[1]!)).toBe("suggestion");
  });
});
