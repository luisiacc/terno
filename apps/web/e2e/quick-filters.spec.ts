/**
 * Plan 15: the quick filters (plan 12's unread filter, generalized): with
 * attachments and starred beside unread. macOS and Atelier choose them from
 * the "Filtered by" menu, Lumen from chips; one state per mailbox either way,
 * the open thread kept while it is open, select-all and the palette included.
 */
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import type { DevServer } from "../../backend-dev/src/server";
import { sqlDb } from "../../backend-dev/src/server";
import { expect, navTo, focusList, selectedRow, test, fresh, scenario, pickFilter, expectFilter, showingFilter, choosePill } from "./fixtures";

const ctx = { clientId: "setup", origin: "dev" as const };
const db = (server: DevServer) => sqlDb(server.backend.store);
const inboxWhere = (server: DevServer, where: string) => db(server).all<{ id: number }>(`SELECT id FROM threads WHERE in_inbox = 1 AND ${where}`).map((r) => r.id);
const loadedIds = (page: Page) => page.evaluate(() => (window as unknown as { __terno: { loadedIds(): number[] } }).__terno.loadedIds());
const showing = showingFilter;

test.describe("macOS: the criterion menu", () => {
  test("macOS's criterion menu: attachments and starred, a starred one unstarred, an empty mailbox, the palette", async ({ app: page, server }) => {
    const fresh = async () => {
      await page.evaluate(() => localStorage.removeItem("terno:list-filter"));
      await page.reload();
      await page.locator("[data-ready]").waitFor();
      await page.getByTestId("thread-row").first().waitFor();
    };
    await scenario("Filter → With attachments, then Starred: only those rows, the open one kept; its × turns it off", async () => {
      await pickFilter(page, "unread");
      await showing(page, "unread");
      await pickFilter(page, "attachments");
      await showing(page, "attachments");
      await expectFilter(page, "attachments", "With attachments");
      const open = Number(await selectedRow(page).getAttribute("data-thread-id"));
      const withFiles = new Set(inboxWhere(server, "has_attachments = 1"));
      expect((await loadedIds(page)).filter((id) => id !== open).every((id) => withFiles.has(id))).toBe(true);
      await pickFilter(page, "starred");
      await showing(page, "starred");
      const starred = new Set(inboxWhere(server, "is_starred = 1"));
      const shown = await loadedIds(page);
      expect(shown.filter((id) => id !== open).every((id) => starred.has(id))).toBe(true);
      // the unread toggle (the palette's) from another filter: Unread
      await focusList(page);
      await page.keyboard.press("ControlOrMeta+k");
      await page.getByTestId("palette-unread-filter").click();
      await showing(page, "unread");
      await expectFilter(page, "unread");
      // All, one click, clears any
      await pickFilter(page, "starred");
      await pickFilter(page, "all");
      await showing(page, null);
      await expectFilter(page, "all");
    });
    await scenario("a starred thread unstarred while open stays until the selection moves; select-all counts the starred ones", async () => {
      await fresh();
      const unstarred = inboxWhere(server, "is_starred = 0").slice(0, 3);
      await server.backend.server.invoke("threads.act", { threadIds: unstarred, action: "star" }, ctx);
      await pickFilter(page, "starred");
      await showing(page, "starred");
      const first = page.locator("[data-testid=thread-row]").first();
      const id = Number(await first.getAttribute("data-thread-id"));
      await first.dispatchEvent("mousedown");
      await expect(selectedRow(page)).toHaveAttribute("data-thread-id", String(id));
      await focusList(page);
      await page.keyboard.press("s");
      await expect.poll(() => db(server).get<{ s: number }>(`SELECT is_starred AS s FROM threads WHERE id = ${id}`)!.s).toBe(0);
      await expect(page.locator(`[data-thread-id="${id}"]`)).toBeVisible();
      await page.keyboard.press("j");
      await expect(page.locator(`[data-thread-id="${id}"]`)).toHaveCount(0);
      await page.keyboard.press("ControlOrMeta+a");
      const n = inboxWhere(server, "is_starred = 1").length;
      if (n > (await loadedIds(page)).length) await expect(page.getByTestId("select-all-scope-button")).toContainText("Important · Starred");
    });
    await scenario("an empty filtered mailbox says what's missing and clears back to everything", async () => {
      await fresh();
      const c = (await server.backend.server.invoke("categories.create", { name: "Viajes", color: "violet" }, ctx)) as { id: number };
      await page.locator(`[data-drop-target="${c.id}"]`).click();
      await pickFilter(page, "attachments");
      await expect(page.getByTestId("unread-empty")).toHaveAttribute("data-filter", "attachments");
      await expect(page.getByTestId("unread-empty")).toContainText("No conversations with attachments");
      await page.getByTestId("unread-empty-clear").click();
      await expect(page.getByTestId("filter-segment-all")).toBeFocused();
      await expectFilter(page, "all");
    });
    await scenario("the palette offers the other filters; its unread toggle switches to Unread; Show all turns any filter off", async () => {
      await fresh();
      await page.keyboard.press("ControlOrMeta+k");
      await page.getByTestId("palette-filter-attachments").click();
      await showing(page, "attachments");
      await page.keyboard.press("ControlOrMeta+k");
      await expect(page.getByTestId("palette-filter-attachments")).toHaveCount(0);
      // with another filter on, the unread toggle switches to Unread (Codex review #6)
      await expect(page.getByTestId("palette-unread-filter")).toContainText("Show unread only");
      await page.getByTestId("palette-unread-filter").click();
      await showing(page, "unread");
      await page.keyboard.press("ControlOrMeta+k");
      await page.getByTestId("palette-filter-starred").click();
      await showing(page, "starred");
      await page.keyboard.press("ControlOrMeta+k");
      await page.getByTestId("palette-filter-all").click();
      await showing(page, null);
    });
  });

});

test.describe("Lumen: chips", () => {
  test.use({ design: "lumen" });

  test("Lumen's chips: one at a time, per mailbox, axe; no Starred chip in Starred", async ({ app: page, server }) => {
    await scenario("one choice at a time, by click or arrow keys; per mailbox, across a reload; axe-clean", async () => {
      const chips = page.getByTestId("quick-filters");
      await expect(chips).toBeVisible();
      await expect(page.getByTestId("filter-menu")).toHaveCount(0);
      // plan 578: the Inbox's one All is its pill; no chip is on
      await expect(page.getByTestId("quick-filter-all")).toHaveCount(0);
      await expect(chips.locator("[aria-pressed=true]")).toHaveCount(0);
      // People isn't obvious: its chip says what it keeps on hover
      await page.getByTestId("quick-filter-people").hover();
      await expect(page.getByTestId("quick-filter-people-tip")).toHaveText("Only mail from people: no newsletters, notifications or automated mail");
      await page.mouse.move(0, 0);
      await page.getByTestId("quick-filter-unread").click();
      await showing(page, "unread");
      await expect(page.getByTestId("quick-filter-unread")).toHaveAttribute("aria-pressed", "true");
      // arrow keys move the focus along the chips; Enter picks
      await page.getByTestId("quick-filter-unread").focus();
      await page.keyboard.press("ArrowRight");
      await expect(page.getByTestId("quick-filter-people")).toBeFocused();
      await page.keyboard.press("Enter");
      await showing(page, "people");
      // what doesn't fit is behind More (With attachments, since plan 281 named People "From people"); chosen there, its
      // chip shows on the strip
      await expect(chips.getByTestId("quick-filter-attachments")).toHaveCount(0);
      // the keyboard's way there: Tab from the strip's chips to More, Enter opens it, the arrows reach it, Enter picks it
      await page.keyboard.press("Tab");
      await expect(page.getByTestId("quick-filter-more")).toBeFocused();
      await page.keyboard.press("Enter");
      const attachments = page.getByTestId("quick-filter-attachments");
      await expect.poll(async () => (await attachments.evaluate((el) => el === document.activeElement)) || (await page.keyboard.press("ArrowDown"), false)).toBe(true);
      await page.keyboard.press("Enter");
      await showing(page, "attachments");
      await expect(chips.getByTestId("quick-filter-attachments")).toHaveAttribute("aria-pressed", "true");
      // pressing the chosen chip again turns it off here (elsewhere All is a chip, and one choice is always on); it goes back
      // behind More, and the keyboard with it
      await page.getByTestId("quick-filter-attachments").focus();
      await page.keyboard.press("Enter");
      await showing(page, null);
      await expect(chips.getByTestId("quick-filter-attachments")).toHaveCount(0);
      await expect(page.getByTestId("quick-filter-more")).toBeFocused();
      await page.getByTestId("quick-filter-more").click();
      await page.getByTestId("quick-filter-attachments").click();
      await showing(page, "attachments");
      const results = await new AxeBuilder({ page }).setLegacyMode().include("[data-testid=list-header]").analyze();
      expect(results.violations).toEqual([]);
      await navTo(page, "archive");
      await expect(page.getByTestId("quick-filter-all")).toHaveAttribute("aria-pressed", "true");
      await page.getByTestId("quick-filter-all").click();
      await expect(page.getByTestId("quick-filter-all")).toHaveAttribute("aria-pressed", "true");
      await page.reload();
      await page.locator("[data-ready]").waitFor();
      await page.getByTestId("nav-inbox").click();
      await expect(page.getByTestId("quick-filter-attachments")).toHaveAttribute("aria-pressed", "true");
      await showing(page, "attachments");
      // the All pill turns it off too
      await choosePill(page, "all");
      await showing(page, null);
      void server;
    });
    await scenario("the Starred view has no Starred chip", async () => {
      await fresh(page);
      await page.getByTestId("nav-starred").click();
      await expect(page.getByTestId("quick-filter-unread")).toBeVisible();
      await expect(page.getByTestId("quick-filter-starred")).toHaveCount(0);
    });
  });

});
