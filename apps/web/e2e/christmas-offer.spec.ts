/** Plan 465: the sidebar's December card, its Try (the First snowfall into First Snow) and Undo, and when it's gone. */
import type { Page } from "@playwright/test";
import { expect, scenario, test } from "./fixtures";

const ctx = { clientId: "setup", origin: "dev" as const };
const DECEMBER = new Date(2026, 11, 14, 12);

/** the page's clock in December (or another day), read from the first frame on */
async function at(page: Page, day: Date): Promise<void> {
  await page.clock.setFixedTime(day);
  await page.reload();
  await page.locator("[data-ready]").waitFor();
}

test.describe("the Christmas card", () => {

  test("Try: First Snow comes in, Undo puts the palette back, and the card is gone for the year", async ({ app: page }) => {
    const card = page.getByTestId("christmas-offer");
    const html = page.locator("html");
    let before = "";
    await scenario("not in October", async () => {
      await expect(page.getByTestId("sidebar")).toBeVisible();
      await expect(card).toHaveCount(0);
    });
    await scenario("in December, above the footer, with First Snow's tree in its own colours", async () => {
      await at(page, DECEMBER);
      await expect(card).toBeVisible();
      await expect(card).toContainText("Make it Christmas");
      await expect(card).toContainText("First Snow dresses Terno in evergreen and red for the season.");
      await expect(page.getByTestId("christmas-offer-try")).toHaveText("Try Christmas theme");
      // the picture is First Snow's whatever the window wears
      await expect(page.getByTestId("christmas-offer-picture")).toHaveAttribute("data-theme", "first-snow-light");
      const [cardBottom, footerTop] = await Promise.all([card.boundingBox().then((b) => b!.y + b!.height), page.getByTestId("open-settings").boundingBox().then((b) => b!.y)]);
      expect(footerTop).toBeGreaterThanOrEqual(cardBottom);
      before = (await html.getAttribute("data-theme"))!;
      expect(before).not.toBe("first-snow-light");
    });
    await scenario("Try (motion off here): First Snow at once, its scene, focus in the footer, a snack with Undo", async () => {
      await page.getByTestId("christmas-offer-try").click();
      await expect(html).toHaveAttribute("data-theme", "first-snow-light");
      await expect(card).toHaveCount(0);
      await expect(page.getByTestId("sidebar-scene")).toHaveAttribute("data-sidebar-scene", "first-snow");
      await expect(html).not.toHaveAttribute("data-celebrating");
      expect(await page.evaluate(() => document.activeElement?.getAttribute("data-testid"))).toMatch(/^open-(ask|settings)$/);
      const snack = page.getByTestId("snack");
      await expect(snack.getByTestId("snack-message")).toHaveText("First Snow is on");
      await snack.getByRole("button", { name: "Undo First Snow" }).click();
      await expect(html).toHaveAttribute("data-theme", before);
      await expect(page.getByTestId("sidebar-scene")).toHaveCount(0);
    });
    await scenario("used: not offered again this year, even back in the old colours", async () => {
      await page.reload();
      await page.locator("[data-ready]").waitFor();
      await expect(page.getByTestId("sidebar")).toBeVisible();
      await expect(card).toHaveCount(0);
    });
  });

  test("× hides it for the year; never outside December", async ({ app: page }) => {
    const card = page.getByTestId("christmas-offer");
    await scenario("not in November; in December", async () => {
      await at(page, new Date(2026, 10, 30, 12));
      await expect(page.getByTestId("sidebar")).toBeVisible();
      await expect(card).toHaveCount(0);
      await at(page, DECEMBER);
      await expect(card).toBeVisible();
    });
    await scenario("× hides it, focus to the footer, and it stays hidden after a reload", async () => {
      await page.getByTestId("christmas-offer-dismiss").focus();
      await page.keyboard.press("Enter");
      await expect(card).toHaveCount(0);
      expect(await page.evaluate(() => document.activeElement?.getAttribute("data-testid"))).toMatch(/^open-(ask|settings)$/);
      await page.reload();
      await page.locator("[data-ready]").waitFor();
      await expect(page.getByTestId("sidebar")).toBeVisible();
      await expect(card).toHaveCount(0);
    });
  });

  // the owner (2026-12-15): "make it seeable even on dark mode": the palettes are light ones, so Try brings the light with it
  test("in a dark window: offered too; Try brings the light with First Snow, Undo puts the dark back", async ({ app: page, server }) => {
    const card = page.getByTestId("christmas-offer");
    const html = page.locator("html");
    await server.backend.server.invoke("settings.update", { theme: "dark" }, ctx);
    await at(page, DECEMBER);
    await expect(html).toHaveClass(/\bdark\b/);
    await expect(card).toBeVisible();
    await page.getByTestId("christmas-offer-try").click();
    await expect(html).toHaveAttribute("data-theme", "first-snow-light");
    await expect(html).not.toHaveClass(/\bdark\b/);
    await expect(page.getByTestId("sidebar-scene")).toHaveAttribute("data-sidebar-scene", "first-snow");
    await page.getByTestId("snack").getByRole("button", { name: "Undo First Snow" }).click();
    await expect(html).toHaveClass(/\bdark\b/);
    await expect(page.getByTestId("sidebar-scene")).toHaveCount(0);
  });

  // Codex's code review: on First Snow's deep green the page's ring is lost (1.48:1); a row the keyboard reaches is ringed in
  // the sidebar's own (globals.css sidebar-ground)
  test("First Snow: a sidebar row reached with Tab is ringed in the sidebar's ring", async ({ app: page, server }) => {
    await server.backend.server.invoke("settings.update", { theme: "light", lightTheme: "first-snow-light" }, ctx);
    await page.reload();
    await page.locator("[data-ready]").waitFor();
    // the Inbox row, come back to with the keyboard (Tab away, Shift+Tab back): its ring shows
    const inbox = page.getByTestId("nav-inbox");
    await inbox.focus();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Shift+Tab");
    await expect(inbox).toBeFocused();
    const ring = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement;
      const probe = document.createElement("i");
      probe.style.color = "var(--sidebar-ring)";
      document.documentElement.append(probe);
      const want = getComputedStyle(probe).color;
      const page = getComputedStyle(document.documentElement).getPropertyValue("--ring").trim();
      probe.style.color = "var(--ring)";
      const pageRing = getComputedStyle(probe).color;
      probe.remove();
      const cs = getComputedStyle(el);
      return { inSidebar: !!el.closest("[data-testid=sidebar]"), outline: cs.outlineStyle !== "none" ? cs.outlineColor : null, shadow: cs.boxShadow, want, pageRing, page };
    });
    expect(ring.inSidebar).toBe(true);
    expect(ring.want).not.toBe(ring.pageRing);
    expect(ring.outline ?? ring.shadow).toContain(ring.want);
  });

  test.describe("beside Pro's offer", () => {
    test.use({ backendOptions: { pro: true, ownerClaims: true } });

    // the owner (2026-12-15): "this christmass box should not be related to the pro box offerings, this is just a nicety"
    test("the Pro box stays where it is while the card shows, the card above it", async ({ app: page }) => {
      await expect(page.getByTestId("pro-offer")).toBeVisible();
      await at(page, DECEMBER);
      const card = page.getByTestId("christmas-offer");
      await expect(card).toBeVisible();
      await expect(page.getByTestId("pro-offer")).toBeVisible();
      const [cardBottom, proTop] = await Promise.all([card.boundingBox().then((b) => b!.y + b!.height), page.getByTestId("pro-offer").boundingBox().then((b) => b!.y)]);
      expect(proTop).toBeGreaterThanOrEqual(cardBottom);
    });
  });

  test.describe("with motion on", () => {
    test.use({ reducedMotion: "no-preference" });

    test("the First snowfall plays and leaves nothing behind: no snow, no transition, no animation", async ({ app: page, server }) => {
      await server.backend.server.invoke("settings.update", { motionMs: 75 }, ctx);
      await at(page, DECEMBER);
      const html = page.locator("html");
      await expect(html).toHaveAttribute("data-motion", "on");
      await page.getByTestId("christmas-offer-try").click();
      await expect(html).toHaveAttribute("data-celebrating", "");
      await expect(page.locator("canvas.celebrate-snow")).toHaveCount(1);
      await expect(html).toHaveAttribute("data-theme", "first-snow-light");
      // over in well under ten seconds (lib/celebrate/timeline.ts SNOWFALL_MAX_MS), everything at rest
      await expect(html).not.toHaveAttribute("data-celebrating", { timeout: 10_000 });
      await expect(page.locator("canvas.celebrate-snow")).toHaveCount(0);
      expect(await page.evaluate(() => document.getAnimations().filter((a) => a.effect && (a.effect as KeyframeEffect).target?.closest?.("[data-sidebar-scene]")).length)).toBe(0);
      await expect(page.getByTestId("sidebar-scene").locator("line")).toHaveCount(0);
      await expect(page.getByTestId("snack").getByTestId("snack-message")).toHaveText("First Snow is on");

      // then the scene answers a hover (sidebar-scene/hover.ts): near the moon it tips to the left and back
      const scene = page.getByTestId("sidebar-scene");
      const turn = () => scene.locator("[data-tilt]").evaluate((el) => Math.round((Math.asin(new DOMMatrix(getComputedStyle(el).transform).b) * 180) / Math.PI));
      await scene.getByTestId("scene-moon").hover();
      await expect.poll(turn).toBe(-24);
      await page.mouse.move(600, 400);
      await expect.poll(turn).toBe(0);
      // on the tree, each bauble swings on its hook once, top down, the lights stay as they are, and the star shines
      // while the pointer stays (the owner: "the adornments, the red circles, they can jiggle around a bit, not the lights")
      const woken = () =>
        scene.evaluate((el) => ({
          baubles: [...el.querySelectorAll<SVGGraphicsElement>("[data-ornament]")].map((b) => [b.getBBox().y, Number(b.getAnimations()[0]?.effect?.getTiming().delay ?? -1)]),
          lights: el.querySelectorAll("[data-part=light]").length,
          lightsMoving: [...el.querySelectorAll("[data-part=light]")].filter((l) => l.getAnimations({ subtree: true }).length).length,
          flakes: [...el.querySelectorAll("[data-flake]")].filter((f) => f.getAnimations().length).length,
          star: new DOMMatrix(getComputedStyle(el.querySelector("[data-part=star]")!).transform).a,
        }));
      const settled = () => scene.evaluate((el) => el.getAnimations({ subtree: true }).filter((a) => a.effect instanceof KeyframeEffect && a.effect.target?.closest("[data-ornament], [data-flake]")).length);
      const swingsTopDown = (baubles: number[][]) => {
        expect(baubles.every(([, delay]) => delay! >= 0)).toBe(true);
        const byDelay = [...baubles].sort((a, b) => a[1]! - b[1]!).map(([y]) => y!);
        expect(byDelay).toEqual([...byDelay].sort((a, b) => a - b));
      };
      await scene.getByTestId("scene-tree").hover({ position: { x: 60, y: 110 } });
      const fs = await woken();
      expect(fs.baubles).toHaveLength(13);
      swingsTopDown(fs.baubles);
      expect([fs.lights, fs.lightsMoving]).toEqual([12, 0]);
      await expect.poll(async () => (await woken()).star).toBeCloseTo(1.1);
      await expect.poll(settled).toBe(0);

      // Glass Bauble's globe wakes its tree the same way, and its snow swirls
      await page.mouse.move(600, 400);
      await server.backend.server.invoke("settings.update", { lightTheme: "glass-bauble-light" }, ctx);
      await page.reload();
      await page.locator("[data-ready]").waitFor();
      await expect(scene).toHaveAttribute("data-sidebar-scene", "glass-bauble");
      await scene.getByTestId("scene-tree").hover();
      const gb = await woken();
      expect(gb.baubles).toHaveLength(9);
      swingsTopDown(gb.baubles);
      expect([gb.lights, gb.lightsMoving]).toEqual([5, 0]);
      expect(gb.flakes).toBe(15);
      await expect.poll(async () => (await woken()).star).toBeCloseTo(1.1);
      await expect.poll(settled).toBe(0);
    });
  });
});
