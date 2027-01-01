/** Plan 590: what opens beside List's list: where the keys, the checks and the history are, at any width (the Codex code review). */
import type { Page } from "@playwright/test";
import { sqlDb } from "../../backend-dev/src/server";
import { expect, rows, scenario, test } from "./fixtures";

test.use({ layout: "list" });

const listPage = (page: Page) => page.getByTestId("list-page");
const row = (page: Page, id: string) => page.locator(`[data-testid=thread-row][data-thread-id="${id}"]`);
async function openRow(page: Page, n: number): Promise<string> {
  const id = (await rows(page).nth(n).getAttribute("data-thread-id"))!;
  await rows(page).nth(n).click();
  await expect(page.getByTestId("reader-subject")).toBeVisible();
  return id;
}
/** The list as narrow (Home) or as wide (End) as its edge lets it be. */
async function edge(page: Page, key: "Home" | "End") {
  await page.getByTestId("pane-handle-list").focus();
  await page.keyboard.press(key);
}

test("beside the list: the row clicked stays under the pointer; Esc ends the checks before a draft; Forward after Unread; the bar fits the narrowest list", async ({ app: page }) => {
  await scenario("the fifth row of a list at its top, and back at the top after", async () => {
    const at = async (id: string) => (await row(page, id).boundingBox())!.y;
    const id = (await rows(page).nth(4).getAttribute("data-thread-id"))!;
    const was = await at(id);
    await openRow(page, 4);
    await expect(row(page, id)).not.toHaveAttribute("data-wide");
    expect(Math.abs((await at(id)) - was)).toBeLessThanOrEqual(1);
    await page.keyboard.press("Escape");
    await expect(row(page, id)).toHaveAttribute("data-wide", "true");
    await expect.poll(() => at(id)).toBe(was);
    expect(await page.locator("[data-testid=thread-list] [role=listbox]").evaluate((el) => el.scrollTop)).toBe(0);
  });
  await scenario("a row checked beside a new message: Esc in the list ends the check, the next one leaves the message", async () => {
    await page.keyboard.press("c");
    await expect(page.getByTestId("compose-title")).toBeVisible();
    await page.getByTestId("compose-subject").fill("Kept");
    await rows(page).nth(3).click({ modifiers: ["ControlOrMeta"] });
    await page.locator("[data-testid=thread-list] [role=listbox]").focus();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("selection-dock")).toHaveCount(0);
    await expect(page.getByTestId("compose-subject")).toHaveValue("Kept");
    await page.keyboard.press("Escape");
    await expect(listPage(page)).toHaveCount(0);
  });
  await scenario("Unread chosen with one open, closed, then Forward: it opens again", async () => {
    const id = await openRow(page, 2);
    await page.keyboard.press("Shift+U");
    await page.keyboard.press("Escape");
    await expect(listPage(page)).toHaveCount(0);
    await page.keyboard.press("ControlOrMeta+BracketRight");
    await expect(listPage(page)).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`#/thread/${id}$`));
    await page.keyboard.press("Shift+A");
    await page.keyboard.press("Escape");
  });
  await scenario("the list at its narrowest: every part of the selection's bar is inside it, what has no room behind its menu", async () => {
    await openRow(page, 1);
    await edge(page, "Home");
    await expect.poll(async () => (await page.locator("#app-list").boundingBox())!.width).toBeLessThan(310);
    await rows(page).nth(2).click({ modifiers: ["ControlOrMeta"] });
    const bar = page.getByTestId("selection-dock");
    await expect(bar).toBeVisible();
    const box = (await bar.boundingBox())!;
    for (const b of await bar.locator("button").all()) {
      const r = (await b.boundingBox())!;
      expect(r.x).toBeGreaterThanOrEqual(box.x);
      expect(r.x + r.width).toBeLessThanOrEqual(box.x + box.width);
    }
    expect(await bar.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    await expect(page.getByTestId("bar-archive")).toBeVisible();
    await page.getByTestId("bar-more").click();
    await expect(page.getByTestId("selection-more-menu").getByTestId("bar-move")).toBeVisible();
    await page.keyboard.press("Escape");
    await page.getByTestId("bar-clear").click();
    await expect(bar).toHaveCount(0);
  });
});

test("a window too narrow for both: no command takes rows under what's open, and / is the search's, not the mail's", async ({ app: page, server }) => {
  const inbox = () => sqlDb(server.backend.store).get<{ n: number }>("SELECT count(*) AS n FROM threads WHERE in_inbox = 1")!.n;
  await page.setViewportSize({ width: 800, height: 700 });
  const before = inbox();
  await openRow(page, 1);
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("/");
  await expect(listPage(page)).toHaveCount(0);
  await expect(page.getByTestId("search-input")).toBeFocused();
  await page.keyboard.type("e");
  await expect(page.getByTestId("search-input")).toHaveValue("e");
  expect(inbox()).toBe(before);
});
