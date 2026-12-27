/**
 * Plan 473: Back and Forward (⌘[ / ⌘], the browser's) go through the places you visited, in both layouts: each
 * place comes back where its visit was left. List's conversation is a page above its place (two Backs from it to the
 * place before), Split's isn't (one). A search stays outside history.
 */
import type { Page } from "@playwright/test";
import type { DevServer } from "../../backend-dev/src/server";
import { sqlDb } from "../../backend-dev/src/server";
import { expect, focusList, rows, scenario, search, selectedRow, test, fresh } from "./fixtures";

const categoryId = (server: DevServer, name: string) => sqlDb(server.backend.store).get<{ id: number }>("SELECT id FROM categories WHERE name = ?", name)!.id;
const active = (page: Page, testId: string) => expect(page.getByTestId(testId)).toHaveAttribute("aria-current", "page");
const back = (page: Page) => page.keyboard.press("ControlOrMeta+BracketLeft");
const forward = (page: Page) => page.keyboard.press("ControlOrMeta+BracketRight");

/** the cursor on a row, as a hand puts it there (a press: Split opens it, List only moves the cursor) */
async function cursorOn(page: Page, index: number): Promise<string> {
  const row = rows(page).nth(index);
  const id = (await row.getAttribute("data-thread-id"))!;
  await row.dispatchEvent("mousedown");
  await row.dispatchEvent("mouseup");
  await expect(selectedRow(page)).toHaveAttribute("data-thread-id", id);
  return id;
}

for (const layout of ["split", "list"] as const) {
  test.describe(layout, () => {
    test.use({ layout });

    test("Back and Forward go through places, each where it was left; a search stays outside", async ({ app: page, server }) => {
      const viajes = `nav-category-${categoryId(server, "Viajes")}`;
      await scenario("Inbox → Sent → a category: Back, Back is the Inbox on the row it was left on; Forward goes the other way", async () => {
        await rows(page).first().waitFor();
        const left = await cursorOn(page, 2);
        if (layout === "list") await expect(page.getByTestId("list-page")).toHaveCount(0);
        await page.getByTestId("nav-sent").click();
        await active(page, "nav-sent");
        await rows(page).first().waitFor();
        await page.getByTestId(viajes).click();
        await active(page, viajes);
        await rows(page).first().waitFor();
        await back(page);
        await active(page, "nav-sent");
        await back(page);
        await active(page, "nav-inbox");
        await expect(selectedRow(page)).toHaveAttribute("data-thread-id", left);
        // Split: the conversation it had open, open again
        if (layout === "split") await expect(page.getByTestId("reader")).toBeVisible();
        await forward(page);
        await active(page, "nav-sent");
        await forward(page);
        await active(page, viajes);
        // nothing further either way than this tab's own steps
        await forward(page);
        await active(page, viajes);
      });

      await scenario(`a conversation in a category: ${layout === "list" ? "two Backs" : "one Back"} to the Inbox`, async () => {
        await fresh(page);
        await page.getByTestId(viajes).click();
        await active(page, viajes);
        await rows(page).first().waitFor();
        const row = rows(page).first();
        if (layout === "list") await row.click();
        else await row.dispatchEvent("mousedown");
        await expect(page.getByTestId("reader-subject")).toBeVisible();
        await back(page);
        if (layout === "list") {
          await expect(page.getByTestId("list-page")).toHaveCount(0);
          await active(page, viajes);
          await back(page);
        }
        await active(page, "nav-inbox");
      });

      await scenario("⌘[ on a search's results goes nowhere; a place picked from them is a step from where it was typed", async () => {
        await fresh(page);
        await search(page, "a");
        // (from the results, not the field: ⌘[ while typing is the field's)
        await focusList(page);
        await back(page);
        await page.waitForTimeout(300);
        await expect(page.getByTestId("search-input")).toHaveValue("a");
        await expect(page.getByTestId("search-stats")).toHaveCount(1);
        await page.getByTestId("nav-sent").click();
        await active(page, "nav-sent");
        await back(page);
        await active(page, "nav-inbox");
        await expect(page.getByTestId("search-stats")).toHaveCount(0);
      });

      await scenario("Back past a reload opens on the place that step was", async () => {
        await fresh(page);
        await page.getByTestId(viajes).click();
        await active(page, viajes);
        await page.getByTestId("nav-sent").click();
        await active(page, "nav-sent");
        await page.reload();
        await page.locator("[data-ready]").waitFor();
        // a reload itself opens where the app always does (its step is that place now)
        await active(page, "nav-inbox");
        await back(page);
        await page.locator("[data-ready]").waitFor();
        await active(page, viajes);
      });

      await scenario("the browser's Back and Forward are the same steps (the web)", async () => {
        await fresh(page);
        await page.getByTestId("nav-sent").click();
        await active(page, "nav-sent");
        await page.goBack();
        await active(page, "nav-inbox");
        await page.goForward();
        await active(page, "nav-sent");
      });
    });

    test("plan 581: a key right after ⌘[ or g i never acts on the mail of the place being left, however late the backend", async ({ app: page, server }) => {
      const acted: number[] = [];
      await page.routeWebSocket(/.*/, (ws) => {
        const s = ws.connectToServer();
        ws.onMessage((m) => {
          const call = JSON.parse(String(m)) as { m?: string; p?: { threadIds?: number[] } };
          if (call.m === "threads.act") acted.push(...(call.p?.threadIds ?? []));
          s.send(m);
        });
        s.onMessage((m) => void setTimeout(() => ws.send(m), 60));
      });
      await page.reload();
      await page.locator("[data-ready]").waitFor();
      const viajes = `nav-category-${categoryId(server, "Viajes")}`;
      const ways: [string, () => Promise<void>][] = [["⌘[", () => back(page)], ["g i", async () => (await page.keyboard.press("g"), page.keyboard.press("i"))]];
      for (const [name, go] of ways)
        await scenario(`${name}, then e at once: the category's mail stays; e again, once there, archives the Inbox's`, async () => {
          await page.getByTestId(viajes).click();
          await active(page, viajes);
          await rows(page).first().waitFor();
          const left = Number(await cursorOn(page, 0));
          await focusList(page);
          acted.length = 0;
          await go();
          await page.keyboard.press("e");
          await active(page, "nav-inbox");
          await expect(selectedRow(page)).toBeVisible();
          await page.waitForTimeout(200);
          expect(acted).not.toContain(left);
          const now = Number(await selectedRow(page).getAttribute("data-thread-id"));
          await page.keyboard.press("e");
          await expect.poll(() => acted).toContain(now);
        });
    });
  });
}
