/**
 * Plan 585: Prism's glass, measured in the running app: each pane is painted once, by its card, over a lit ground; covers
 * and dialogs are glass, the palette isn't; with less transparency asked for, everything is opaque; and a picture of
 * another design inside it draws solid.
 */
import type { Locator, Page } from "@playwright/test";
import { E2E_NOW } from "./constants";
import { expect, ingestConversation, openRow, rows, scenario, selectThread, test } from "./fixtures";

/** An element's own paint: its fill's alpha, its background image, its blur */
const paint = (el: Locator) => el.evaluate((node) => {
  const s = getComputedStyle(node);
  const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
  canvas.fillStyle = s.backgroundColor;
  canvas.fillRect(0, 0, 1, 1);
  return { alpha: Math.round((canvas.getImageData(0, 0, 1, 1).data[3]! / 255) * 100) / 100, image: s.backgroundImage, filter: s.backdropFilter, radius: s.borderTopLeftRadius };
});
/** The fills painted between an element and its pane's card, the card's included */
const fillsUpToCard = (el: Locator) => el.evaluate((node) => {
  const fills: string[] = [];
  for (let e: Element | null = node; e; e = e.parentElement) {
    const color = getComputedStyle(e).backgroundColor;
    if (!/(?:, 0|\/ 0)\)$/.test(color)) fills.push(color);
    if (e.classList.contains("pane-card")) return fills;
  }
  throw new Error("in no pane's card");
});
const lessTransparency = async (page: Page, on: boolean) => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: on ? "reduce" : "no-preference" }, { name: "prefers-reduced-motion", value: "reduce" }] });
};

test.describe("Prism (plan 585)", () => {
  test.use({ design: "prism" });

  test("glass: each pane painted once over a lit ground, what floats is frosted, the palette solid, all of it opaque when asked", async ({ app: page }) => {
    await openRow(page, 2);
    const card = page.locator(".pane-card").first();
    await scenario("one translucent fill a pane, 8 px apart, on a ground with three lights", async () => {
      const own = await paint(card);
      expect(own.alpha).toBeCloseTo(0.7, 1);
      expect(own.filter).toBe("none");
      expect(own.radius).toBe("16px");
      expect(await fillsUpToCard(page.locator("[data-keep-scroll=list]"))).toHaveLength(1);
      expect(await fillsUpToCard(page.getByTestId("reader-subject"))).toHaveLength(1);
      const ground = page.locator(".app-panes-carded").first();
      expect((await paint(ground)).image.match(/radial-gradient/g)).toHaveLength(3);
      const [list, reader] = [(await page.locator(".pane-card").nth(0).boundingBox())!, (await page.locator(".pane-card").nth(1).boundingBox())!];
      expect(Math.round(reader.x - (list.x + list.width))).toBe(8);
    });
    await scenario("a dialog is glass; a picture of another design in it is solid", async () => {
      await page.getByTestId("open-settings").click();
      const dialog = page.getByTestId("settings-dialog");
      const own = await paint(dialog);
      expect(own.alpha).toBeGreaterThanOrEqual(0.9);
      expect(own.alpha).toBeLessThan(1);
      expect(own.filter).toContain("blur");
      await page.getByTestId("tab-appearance").click();
      const solid = page.getByTestId("design-card-macos").locator("[data-design=macos]");
      expect(await solid.evaluate((el) => getComputedStyle(el).getPropertyValue("--ground-image").trim())).toBe("none");
      expect(await page.getByTestId("design-card-prism").locator("[data-design=prism]").evaluate((el) => getComputedStyle(el).getPropertyValue("--ground-image"))).toContain("radial-gradient");
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
    });
    await scenario("the command palette is one even surface, its hints too", async () => {
      await page.keyboard.press("ControlOrMeta+k");
      const palette = page.locator("[data-slot=dialog-content]").filter({ has: page.getByTestId("palette-input") });
      expect(await paint(palette)).toMatchObject({ alpha: 1, filter: "none" });
      await page.keyboard.press("Escape");
    });
    await scenario("less transparency (the system's setting): panes, controls, covers and dialogs are opaque", async () => {
      await lessTransparency(page, true);
      expect((await paint(card)).alpha).toBe(1);
      expect((await paint(page.getByTestId("compose-button"))).alpha).toBe(1);
      await page.getByTestId("open-settings").click();
      expect(await paint(page.getByTestId("settings-dialog"))).toMatchObject({ alpha: 1, filter: "none" });
      await page.keyboard.press("Escape");
      await lessTransparency(page, false);
      expect((await paint(card)).alpha).toBeLessThan(1);
    });
  });

  test("over a scrolled conversation the line is glass, what hides a row's words is opaque even over the desktop; opaque when asked", async ({ app: page, server }) => {
    const id = await ingestConversation(server, { subject: "Prism al leer", count: 12, html: 1, now: E2E_NOW });
    await selectThread(page, id, 'subject:"Prism al leer"');
    await page.getByTestId("expand-all").click();
    // the mail's own page lets the pane show through, never a whiter box on it
    const mail = page.locator("iframe[data-mail]").first();
    await expect(mail).toHaveAttribute("data-mail", "themed");
    expect(await mail.evaluate((el) => { const d = (el as HTMLIFrameElement).contentDocument!; return [d.documentElement, d.body].map((e) => getComputedStyle(e).backgroundColor); })).toEqual(["rgba(0, 0, 0, 0)", "rgba(0, 0, 0, 0)"]);
    const line = page.getByTestId("reader-context");
    await page.locator("[data-reader-scroller]").evaluate((el) => (el.scrollTop = el.scrollHeight));
    await expect(line).toHaveAttribute("data-shown");
    const own = await paint(line);
    expect(own.alpha).toBeGreaterThan(0.7);
    expect(own.alpha).toBeLessThan(1);
    expect(own.filter).toContain("blur");
    // the packaged app's window: the shell lets the desktop through, the patch never does (Codex on the code)
    await page.evaluate(() => document.documentElement.setAttribute("data-vibrancy", ""));
    expect((await paint(page.locator(".app-panes-carded").first())).alpha).toBeLessThan(1);
    await page.locator(".pane-card").first().evaluate((el) => {
      const patch = document.createElement("div");
      patch.className = "pane-patch";
      patch.dataset.testid = "patch-probe";
      el.append(patch);
    });
    expect((await paint(page.getByTestId("patch-probe"))).alpha).toBe(1);
    await lessTransparency(page, true);
    expect(await paint(line)).toMatchObject({ alpha: 1, filter: "none" });
  });

  test.describe("in List", () => {
    test.use({ layout: "list" });
    test("plan 590: a conversation opens on a glass of its own, beside the list's, as in Split", async ({ app: page }) => {
      const card = page.locator("#app-list");
      await expect(card).toHaveClass(/pane-card-list/);
      await rows(page).nth(2).click();
      await expect(page.getByTestId("reader-subject")).toBeVisible();
      await expect(card).toHaveClass(/pane-card-list/);
      await expect(page.getByTestId("list-reading")).toHaveClass(/pane-card(?!-)/);
      const [list, reading] = [(await card.boundingBox())!, (await page.getByTestId("list-reading").boundingBox())!];
      expect(reading.x).toBeGreaterThan(list.x + list.width);
    });
  });

  test("on a Mac, the title bar's Mail and Calendar stay on the window buttons' line, however wide the style's gap is", async ({ app: page, server }) => {
    await server.backend.server.invoke("settings.update", { calendarEnabled: true }, { clientId: "setup", origin: "dev" });
    await page.evaluate(() => document.documentElement.classList.add("is-mac"));
    const box = (await page.getByTestId("surface-switch").filter({ visible: true }).boundingBox())!;
    expect(Math.abs(box.y + box.height / 2 - 26)).toBeLessThanOrEqual(0.5);
  });
});
