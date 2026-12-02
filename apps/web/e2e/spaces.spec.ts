/**
 * Plan 326: spaces. Off by default; on in Settings → Spaces, a space is made of some accounts, and the window in it shows
 * Terno as if only they were connected: the sidebar, the list, search and its counts; ⌃1–⌃9 and ⌃0 switch; the space is
 * remembered; a notice of mail outside it opens where the mail is.
 */
import type { Page } from "@playwright/test";
import { sqlDb, type DevServer } from "../../backend-dev/src/server";
import { axeBothModes, expect, focusList, rows, scenario, search, test } from "./fixtures";

type Hooks = { __terno: { getApp(): { spaceId: string | null; counts: { inboxUnread: number }; wholeCounts: { inboxUnread: number } }; openFromNotice(id: number | null, accountId?: number): void } };
/** the square that's where the window is */
const pressed = (page: Page) => page.getByTestId("space-squares").locator("[aria-pressed=true]");
const squareNames = (page: Page) => page.getByTestId("space-squares").locator("[data-space-square]").evaluateAll((els) => els.map((el) => el.getAttribute("aria-label")));
/** a space's row in Settings */
const toggle = (page: Page, name: string) => page.locator("[data-testid^=space-item-]", { hasText: name }).getByTestId("space-toggle");
const app = (page: Page) => page.evaluate(() => (window as unknown as Hooks).__terno.getApp());
const accountIds = (page: Page) => page.locator('[data-testid^="nav-account-"]').evaluateAll((els) => els.map((el) => Number(el.getAttribute("data-testid")!.slice("nav-account-".length))));
const rowIds = (page: Page) => rows(page).evaluateAll((els) => els.map((el) => Number(el.getAttribute("data-thread-id"))));
const accountsOf = (server: DevServer, ids: readonly number[]) => (ids.length ? sqlDb(server.backend.store).all<{ account_id: number }>(`SELECT DISTINCT account_id FROM threads WHERE id IN (${ids.join(",")})`).map((r) => r.account_id) : []);
const unreadIn = (server: DevServer, account: number) => sqlDb(server.backend.store).get<{ c: number }>("SELECT count(*) AS c FROM threads WHERE in_inbox = 1 AND unread_count > 0 AND account_id = ?", account)!.c;

async function makeSpace(page: Page, name: string, accounts: readonly number[]) {
  const form = page.getByTestId("space-new-form");
  if (!(await form.isVisible())) await page.getByTestId("space-new").click();
  await page.getByTestId("space-new-name").fill(name);
  for (const id of accounts) await page.getByTestId(`space-new-account-${id}`).click();
  await page.getByTestId("space-create").click();
  await expect(page.locator("[data-testid=space-name]", { hasText: name })).toBeVisible();
}

test.describe("spaces", () => {
  test("off by default; made in Settings; a space's window is its accounts' (sidebar, list, search, counts); keys, reload, notices", async ({ app: opened, server }) => {
    let page = opened;
    const all = await accountIds(page);
    expect(all.length).toBeGreaterThan(2);
    const [a, b, c] = all as [number, number, number];

    await scenario("off by default: no switcher, Settings says so", async () => {
      await expect(page.getByTestId("space-squares")).toHaveCount(0);
      await page.getByTestId("open-settings").click();
      await page.getByTestId("tab-spaces").click();
      await expect(page.getByTestId("spaces-use")).not.toBeChecked();
      await expect(page.getByTestId("spaces-list")).toHaveCount(0);
    });

    await scenario("turned on, two spaces made; the switcher shows every account first", async () => {
      await page.getByTestId("spaces-use").click();
      await expect(page.getByTestId("spaces-list")).toBeVisible();
      await expect(page.getByTestId("space-new-form")).toBeVisible();
      // (one with no account first: the sidebar leaves it out, and its ⌃ keys go to those shown: Astra review #14)
      await makeSpace(page, "Later", []);
      await makeSpace(page, "Work", [a, b]);
      await makeSpace(page, "Home", [c]);
      await expect(toggle(page, "Later")).not.toContainText("⌃");
      await expect(toggle(page, "Work")).toContainText("⌃1");
      await expect(toggle(page, "Home")).toContainText("⌃2");
      await axeBothModes(page, "[data-testid=settings-dialog]");
      await page.keyboard.press("Escape");
      await expect(pressed(page)).toHaveAccessibleName("All accounts");
    });

    await scenario("⌃1: the space's sidebar, list and counts; its search finds none of another account's mail", async () => {
      await focusList(page);
      await page.keyboard.press("Control+1");
      await expect(pressed(page)).toHaveAccessibleName("Work");
      await expect.poll(async () => (await accountIds(page)).sort()).toEqual([a, b].sort());
      await expect.poll(async () => new Set(accountsOf(server, await rowIds(page))).has(c)).toBe(false);
      // Astra review #5: its accounts reordered go into their places among all of them (the others stay)
      const stored = () => sqlDb(server.backend.store).all<{ id: number }>("SELECT id FROM accounts ORDER BY position, id").map((r) => r.id);
      const before = stored();
      const shown = await accountIds(page);
      await page.getByTestId(`nav-account-${shown[0]}`).focus();
      await page.keyboard.press("Alt+ArrowDown");
      await expect.poll(() => accountIds(page)).toEqual([shown[1], shown[0]]);
      await expect.poll(stored).toEqual(before.map((id) => (id === shown[0] ? shown[1] : id === shown[1] ? shown[0] : id)));
      await page.keyboard.press("Alt+ArrowUp");
      await expect.poll(stored).toEqual(before);
      await expect.poll(async () => (await app(page)).counts.inboxUnread).toBe(unreadIn(server, a) + unreadIn(server, b));
      expect((await app(page)).wholeCounts.inboxUnread).toBeGreaterThanOrEqual(unreadIn(server, a) + unreadIn(server, b) + unreadIn(server, c));
      await search(page, "the");
      await expect.poll(async () => (await rowIds(page)).length).toBeGreaterThan(0);
      expect(accountsOf(server, await rowIds(page))).not.toContain(c);
      await expect(page.getByTestId("search-stats")).toContainText("Work");
      await axeBothModes(page, "#app-sidebar");
      // widened: every account, the query kept
      await page.getByTestId("solo-search-all").click();
      await expect(pressed(page)).toHaveAccessibleName("All accounts");
      await expect.poll(async () => accountsOf(server, await rowIds(page))).toContain(c);
      await page.keyboard.press("Escape");
      await focusList(page);
      await page.keyboard.press("Control+1");
      await expect(pressed(page)).toHaveAccessibleName("Work");
    });

    await scenario("the squares and ⌃0: every account again; ⌃2 the second space; each square shows its mark", async () => {
      await expect(page.getByTestId("space-squares").locator("[data-space-square]")).toHaveText(["W", "H"]);
      await page.getByTestId("space-square-all").click();
      await expect(pressed(page)).toHaveAccessibleName("All accounts");
      await expect.poll(async () => (await accountIds(page)).length).toBe(all.length);
      await focusList(page);
      await page.keyboard.press("Control+2");
      await expect(pressed(page)).toHaveAccessibleName("Home");
      await expect.poll(() => accountIds(page)).toEqual([c]);
      await page.keyboard.press("Control+0");
      await expect(pressed(page)).toHaveAccessibleName("All accounts");
    });

    await scenario("reordered by ⌥→ and by dragging; the ⌃ keys follow; a mark set in Settings shows", async () => {
      await page.locator("[data-space-square]").first().focus();
      await page.keyboard.press("Alt+ArrowRight");
      await expect.poll(() => squareNames(page)).toEqual(["Home", "Work"]);
      await expect(page.locator("[data-space-square]").last()).toBeFocused();
      await page.keyboard.press("Control+1");
      await expect(pressed(page)).toHaveAccessibleName("Home");
      // dragged back to the front
      const work = page.locator("[data-space-square]").last();
      const box = (await work.boundingBox())!;
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width / 2 - 14, box.y + box.height / 2, { steps: 3 });
      await page.mouse.move(box.x + box.width / 2 - 30, box.y + box.height / 2, { steps: 3 });
      await page.mouse.up();
      await expect.poll(() => squareNames(page)).toEqual(["Work", "Home"]);
      // the drag went nowhere: still Home
      await expect(pressed(page)).toHaveAccessibleName("Home");
      // a press let go off the square (straight down) is no press: still Home
      const other = (await page.locator("[data-space-square]").first().boundingBox())!;
      await page.mouse.move(other.x + other.width / 2, other.y + other.height / 2);
      await page.mouse.down();
      await page.mouse.move(other.x + other.width / 2, other.y + 60, { steps: 4 });
      await page.mouse.up();
      await expect(pressed(page)).toHaveAccessibleName("Home");
      // Astra review #9: and over the row again with no button held, that press moves nothing
      await page.mouse.move(other.x + other.width / 2 + 40, other.y + other.height / 2, { steps: 6 });
      await expect(page.locator("[data-space-square][data-lifted]")).toHaveCount(0);
      expect(await squareNames(page)).toEqual(["Work", "Home"]);
      // ← → go along the toolbar
      await page.getByTestId("space-square-all").focus();
      await page.keyboard.press("ArrowRight");
      await expect(page.locator("[data-space-square]").first()).toBeFocused();
      await page.getByTestId("open-settings").click();
      await page.getByTestId("tab-spaces").click();
      await toggle(page, "Work").click();
      // more than two characters is said, never cut silently
      await page.getByTestId("space-mark").fill("ABC");
      await page.getByTestId("space-mark").press("Tab");
      await expect(page.getByTestId("space-mark")).toHaveAttribute("aria-invalid", "true");
      await page.getByTestId("space-mark").fill("💼");
      await page.getByTestId("space-mark").press("Tab");
      await page.keyboard.press("Escape");
      await expect(page.locator("[data-space-square]").first()).toHaveText("💼");
    });

    await scenario("the + makes a space on the spot and goes there", async () => {
      await page.getByTestId("space-square-new").click();
      await expect(page.getByTestId("space-new-popover")).toBeVisible();
      await expect(page.getByTestId("space-new-name")).toBeFocused();
      await page.getByTestId("space-new-name").fill("Side");
      await page.getByTestId(`space-new-account-${b}`).click();
      await page.getByTestId("space-create").click();
      await expect(page.getByTestId("space-new-popover")).toHaveCount(0);
      await expect(pressed(page)).toHaveAccessibleName("Side");
      await expect.poll(() => accountIds(page)).toEqual([b]);
      await axeBothModes(page, "#app-sidebar");
      // Astra review #13: two ⌥→ before the first's answer are two places
      await page.locator("[data-space-square]").first().focus();
      await page.keyboard.press("Alt+ArrowRight");
      await page.keyboard.press("Alt+ArrowRight");
      await expect.poll(() => squareNames(page)).toEqual(["Home", "Side", "Work"]);
      await page.keyboard.press("Alt+ArrowLeft");
      await page.keyboard.press("Alt+ArrowLeft");
      await expect.poll(() => squareNames(page)).toEqual(["Work", "Home", "Side"]);
      await page.keyboard.press("Control+0");
    });

    await scenario("an account dragged onto another space's square moves there, said with an Undo", async () => {
      await focusList(page);
      await page.keyboard.press("Control+1");
      await expect(pressed(page)).toHaveAccessibleName("Work");
      await expect.poll(async () => (await accountIds(page)).sort()).toEqual([a, b].sort());
      const home = page.locator("[data-space-square]", { hasText: "H" });
      const row = (await page.getByTestId(`nav-account-${a}`).boundingBox())!;
      const target = (await home.boundingBox())!;
      await page.mouse.move(row.x + 30, row.y + row.height / 2);
      await page.mouse.down();
      await page.mouse.move(row.x + 30, row.y + row.height / 2 - 20, { steps: 4 });
      // every square that takes it is outlined; the one under the pointer is the target
      await expect(page.locator("html")).toHaveAttribute("data-dragging-out", "");
      await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 8 });
      await expect(home).toHaveAttribute("data-drop-state", "over");
      // Work itself (where it is) says so
      const work = page.locator("[data-space-square]", { hasText: "💼" });
      const w = (await work.boundingBox())!;
      await page.mouse.move(w.x + w.width / 2, w.y + w.height / 2, { steps: 4 });
      await expect(work).toHaveAttribute("data-drop-state", "already");
      await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 4 });
      await page.mouse.up();
      await expect(page.locator("html")).not.toHaveAttribute("data-dragging-out");
      await expect(page.getByText(/moved to Home/).first()).toBeVisible();
      await expect.poll(() => accountIds(page)).toEqual([b]);
      // still in Work, which no longer has it; Home does
      await expect(pressed(page)).toHaveAccessibleName("Work");
      await page.getByRole("button", { name: "Undo" }).first().click();
      await expect.poll(async () => (await accountIds(page)).sort()).toEqual([a, b].sort());
      // another space under a drag ends it: nothing moves
      const ra = (await page.getByTestId(`nav-account-${a}`).boundingBox())!;
      await page.mouse.move(ra.x + 30, ra.y + ra.height / 2);
      await page.mouse.down();
      await page.mouse.move(ra.x + 30, ra.y + ra.height / 2 - 20, { steps: 4 });
      await expect(page.locator("html")).toHaveAttribute("data-dragging-out", "");
      await page.keyboard.press("Control+2");
      await expect(page.locator("html")).not.toHaveAttribute("data-dragging-out");
      await page.mouse.up();
      await expect.poll(() => accountIds(page)).toEqual([c]);
      // a space's only account can be dragged out too: Home's one into Work
      const rc = (await page.getByTestId(`nav-account-${c}`).boundingBox())!;
      const into = (await page.locator("[data-space-square]").first().boundingBox())!;
      await page.mouse.move(rc.x + 30, rc.y + rc.height / 2);
      await page.mouse.down();
      await page.mouse.move(rc.x + 30, rc.y + rc.height / 2 - 20, { steps: 4 });
      await page.mouse.move(into.x + into.width / 2, into.y + into.height / 2, { steps: 8 });
      await page.mouse.up();
      await expect(page.getByText(/moved to Work/).first()).toBeVisible();
      // Home has none now: the window is every account's
      await expect(pressed(page)).toHaveAccessibleName("All accounts");
      await page.getByRole("button", { name: "Undo" }).first().click();
      await expect.poll(async () => (await server.backend.store.settings.get<{ spaces?: { name: string; accounts: number[] }[] }>("app", {})).spaces?.find((x) => x.name === "Home")?.accounts).toEqual([c]);
      // (and the window has it: Home is a square again)
      await expect.poll(() => squareNames(page)).toEqual(["Work", "Home", "Side"]);
      await page.keyboard.press("Control+0");
    });

    await scenario("remembered after a reload and in a new window (as after quitting), on the space's own Inbox", async () => {
      await focusList(page);
      await page.keyboard.press("Control+2");
      await expect(pressed(page)).toHaveAccessibleName("Home");
      await page.reload();
      await page.locator("[data-ready]").waitFor();
      await expect(pressed(page)).toHaveAccessibleName("Home");
      await expect.poll(() => accountIds(page)).toEqual([c]);
      // a window opened fresh, the page closed first: the same space, its accounts only
      const url = page.url();
      const next = await page.context().newPage();
      await page.close();
      await next.goto(url);
      await next.locator("[data-ready]").waitFor();
      await expect(pressed(next)).toHaveAccessibleName("Home");
      await expect.poll(() => accountIds(next)).toEqual([c]);
      await next.reload();
      await next.locator("[data-ready]").waitFor();
      page = next;
      await focusList(page);
      await page.keyboard.press("Control+1");
      await expect(pressed(page)).toHaveAccessibleName("Work");
    });

    await scenario("a notice of mail outside the space opens it in the space that holds it", async () => {
      const thread = sqlDb(server.backend.store).get<{ id: number }>("SELECT id FROM threads WHERE account_id = ? AND in_inbox = 1 ORDER BY last_date DESC LIMIT 1", c)!.id;
      await page.evaluate(([id, account]) => (window as unknown as Hooks).__terno.openFromNotice(id!, account), [thread, c]);
      await expect(pressed(page)).toHaveAccessibleName("Home");
      await expect.poll(async () => (await app(page)).spaceId).not.toBeNull();
      // Codex code review #8: a reminder's notice names no account: its conversation's is read, and it opens there too
      await focusList(page);
      await page.keyboard.press("Control+1");
      await expect(pressed(page)).toHaveAccessibleName("Work");
      await page.evaluate((id) => (window as unknown as Hooks).__terno.openFromNotice(id), thread);
      await expect(pressed(page)).toHaveAccessibleName("Home");
    });

    await scenario("turned off: every account, no switcher, the spaces kept", async () => {
      await page.getByTestId("open-settings").click();
      await page.getByTestId("tab-spaces").click();
      await page.getByTestId("spaces-use").click();
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("space-squares")).toHaveCount(0);
      await expect.poll(async () => (await accountIds(page)).length).toBe(all.length);
      expect((await server.backend.store.settings.get<{ spaces?: unknown[] }>("app", {})).spaces).toHaveLength(4);
    });
  });
});
