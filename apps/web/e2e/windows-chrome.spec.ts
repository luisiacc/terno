/**
 * Plan 366: on Windows the system's minimise, maximise and close sit over the rightmost pane's title band (the Window
 * Controls Overlay). That band's controls end before them; a centred column keeps its left edge on the text below it.
 * The overlay exists only in a Windows window: here the marks the app sets there are set by hand, and the reach Windows'
 * env(titlebar-area-*) values would give is a test style. Without the marks (every test before it) nothing moves.
 */
import type { Locator, Page } from "@playwright/test";
import { expect, rows, test } from "./fixtures";

/** three 46 px caption buttons */
const REACH = 138;
const SHOTS = process.env.WCO_SHOTS;

async function windowsChrome(page: Page, card: string): Promise<void> {
  await page.evaluate(
    ({ card, reach }) => {
      document.documentElement.dataset.wco = "";
      document.querySelector(card)!.setAttribute("data-window-controls", "");
      const style = document.createElement("style");
      // what env(titlebar-area-x/width) give for a 138 px overlay, less the shell's 2 px right inset
      style.textContent = `[data-window-controls] { --bar-end: ${reach - 2}px !important; }`;
      document.head.append(style);
      // where the buttons would be (seen in the screenshots only)
      const stand = document.createElement("div");
      stand.style.cssText = `position:fixed;top:0;right:0;width:${reach}px;height:52px;background:rgb(255 0 0 / .12);pointer-events:none;z-index:9999`;
      document.body.append(stand);
    },
    { card, reach: REACH },
  );
  // two frames: the style, then any refit it causes (the reader toolbar's words)
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
}

const right = async (el: Locator) => {
  const b = (await el.boundingBox())!;
  return b.x + b.width;
};
const left = async (el: Locator) => (await el.boundingBox())!.x;

async function shot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.screenshot({ path: `${SHOTS}/${name}-${scheme}.png` });
  }
  await page.emulateMedia({ colorScheme: "light" });
}

test.describe("plan 366: room for Windows' window buttons", () => {
  test("Split: the reader's toolbar ends before them, its first control stays on the text's edge; a wide reader doesn't move", async ({ app: page }) => {
    await page.setViewportSize({ width: 1180, height: 760 });
    await rows(page).first().click();
    const toolbar = page.locator("[data-reader-toolbar]");
    const first = toolbar.locator(":scope > *").first();
    const last = toolbar.locator(":scope > *").last();
    await expect(last).toBeVisible();
    const before = { first: await left(first), last: await right(last) };
    await windowsChrome(page, "main.pane-card");
    expect(await left(first)).toBeCloseTo(before.first, 0);
    expect(await right(last)).toBeLessThanOrEqual(1180 - REACH);
    await shot(page, "split-reader");

    // wide: the column's own margin already clears the buttons, nothing moves
    await page.setViewportSize({ width: 2200, height: 900 });
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const wide = await right(last);
    expect(wide).toBeLessThanOrEqual(2200 - REACH);
    await page.evaluate(() => document.querySelector("main.pane-card")!.removeAttribute("data-window-controls"));
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    expect(await right(last)).toBeCloseTo(wide, 0);
  });

  test("Split at the narrowest window: the toolbar still ends before them, with Archive and Reply in it (Codex code review #1)", async ({ app: page }) => {
    // MIN_WINDOW's width (apps/desktop/src/window-size.ts): the reader is as narrow as Split makes it
    await page.setViewportSize({ width: 980, height: 600 });
    await rows(page).first().click();
    const toolbar = page.locator("[data-reader-toolbar]");
    await expect(toolbar.locator(":scope > *").last()).toBeVisible();
    await windowsChrome(page, "main.pane-card");
    const shown = toolbar.locator(":scope > *:visible");
    expect(await right(shown.last())).toBeLessThanOrEqual(980 - REACH);
    await expect(page.getByTestId("action-archive")).toBeVisible();
    await expect(toolbar.getByTestId("action-reply")).toBeVisible();
    await shot(page, "split-narrow");
    // the steps past "tight" are Windows' alone: without the mark nothing hides that didn't before
    await page.evaluate(() => document.querySelector("main.pane-card")!.removeAttribute("data-window-controls"));
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    await expect(toolbar).not.toHaveAttribute("data-tighter");
  });

  test.describe("List", () => {
    test.use({ layout: "list" });
    test("the list's header ends before them, and so does an open conversation's toolbar", async ({ app: page }) => {
      await page.setViewportSize({ width: 1180, height: 760 });
      await windowsChrome(page, "#app-list");
      const header = page.getByTestId("list-header");
      const controls = header.locator("button:visible");
      const n = await controls.count();
      expect(n).toBeGreaterThan(0);
      for (let i = 0; i < n; i++) expect(await right(controls.nth(i))).toBeLessThanOrEqual(1180 - REACH);
      await shot(page, "list-header");
      await rows(page).first().click();
      const last = page.locator("[data-reader-toolbar] > *").last();
      await expect(last).toBeVisible();
      // plan 590: beside the list, it is the rightmost card
      await windowsChrome(page, "[data-testid=list-reading]");
      expect(await right(last)).toBeLessThanOrEqual(1180 - REACH);
      await shot(page, "list-reader");
      // the reader at its narrowest, the buttons taking a third of its bar: × still ends the row, and Archive starts it
      await page.getByTestId("pane-handle-list").focus();
      await page.keyboard.press("End");
      await expect.poll(async () => (await page.getByTestId("list-reading").boundingBox())!.width).toBeLessThan(420);
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      expect(await right(page.getByTestId("reader-close"))).toBeLessThanOrEqual(1180 - REACH);
      await expect(page.getByTestId("action-archive")).toBeVisible();
      await shot(page, "list-reader-narrow");
      // one more button in the row (Move to Inbox, from a Gmail tab): × stays clear still
      await page.evaluate(() => {
        const archive = document.querySelector("[data-testid=action-archive]")!;
        archive.after(archive.cloneNode(true));
        const bar = document.querySelector<HTMLElement>("[data-reader-toolbar]")!;
        bar.style.paddingInlineEnd = `${parseFloat(getComputedStyle(bar).paddingRight) + 1}px`;
        bar.style.width = `${bar.clientWidth - 1}px`;
      });
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      expect(await right(page.getByTestId("reader-close"))).toBeLessThanOrEqual(1180 - REACH);
    });
  });

  test("a dialog centres below them", async ({ app: page }) => {
    await page.setViewportSize({ width: 1180, height: 600 });
    await page.getByTestId("open-settings").click();
    const dialog = page.getByTestId("settings-dialog");
    await expect(dialog).toBeVisible();
    await dialog.evaluate((node) => Promise.all(node.getAnimations().map((a) => a.finished)));
    const before = (await dialog.boundingBox())!.y;
    // what env(titlebar-area-height) gives on Windows: --dialog-shift is half of it
    await page.evaluate(() => {
      document.documentElement.dataset.wco = "";
      const style = document.createElement("style");
      style.textContent = ":root[data-wco] { --dialog-shift: 26px !important; }";
      document.head.append(style);
    });
    await expect.poll(async () => (await dialog.boundingBox())!.y).toBeCloseTo(before + 26, 0);
    expect((await dialog.boundingBox())!.y).toBeGreaterThanOrEqual(52);
    await shot(page, "dialog");
  });
});
