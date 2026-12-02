/**
 * Plan 22: sender icons. The backend's real fetcher runs against e2e/icon-stub.ts (no internet):
 * a few seeded senders' sites have icons, the rest 404. Classic rows have no avatar to ask an icon for, so what
 * rows ask is proved in the designs with avatars (@variant); where the icon sits, in every design (@design).
 */
import type { Page } from "@playwright/test";
import { DESIGNS } from "../../../packages/ui/src/designs/index";
import { expect, focusList, navTo, rows, search, test } from "./fixtures";

const ctx = { clientId: "setup", origin: "dev" as const };

async function design(page: Page) {
  const id = await page.locator("html").getAttribute("data-design");
  return DESIGNS.find((d) => d.id === id)!;
}

async function reload(page: Page) {
  await page.reload();
  await page.locator("[data-ready]").waitFor();
  await rows(page).first().waitFor();
}

test.describe("sender icons", () => {
  test("turned off: the list and the reader ask nothing, nothing is requested", { tag: "@variant" }, async ({ app: page, server }) => {
    await rows(page).nth(2).dispatchEvent("mousedown", { button: 0 });
    await expect(page.getByTestId("reader-subject")).toBeVisible();
    await page.getByTestId("thread-list").locator("[role=listbox]").evaluate((el) => (el.scrollTop = 4000));
    await page.waitForTimeout(500);
    expect(server.icons.requests).toEqual([]);
    await expect(page.getByTestId("sender-icon")).toHaveCount(0);
  });

  test("turned on, icons appear in the avatar's own box (no layout shift); unknown sites and freemail keep their initials; one request chain per site", { tag: "@design" }, async ({ app: page, server }) => {
    const d = await design(page);
    await server.backend.server.invoke("settings.update", { senderIcons: true }, ctx);
    await reload(page);
    if (d.variants.row !== "classic") {
      const withIcon = page.locator("[data-testid=thread-row]:has([data-testid=sender-icon])").first();
      await expect(withIcon).toBeVisible();
      await expect(withIcon).toHaveCSS("height", `${d.rows.comfortable}px`);
      // the icon sits exactly on the avatar, which is the same size as an initials one
      const box = async (row: ReturnType<typeof rows>) => (await row.getByTestId("sender-avatar").boundingBox())!;
      const plain = page.locator("[data-testid=thread-row]:not(:has([data-testid=sender-icon]))").first();
      const [a, b] = [await box(withIcon), await box(plain)];
      expect([a.width, a.height, a.x]).toEqual([b.width, b.height, b.x]);
      const icon = (await withIcon.getByTestId("sender-icon").boundingBox())!;
      expect(icon).toEqual(a);
      // the person writing from a company isn't its logo: their initials
      const person = page.locator("[data-testid=thread-row]", { hasText: "Nicolás Mendoza" }).first();
      if (await person.count()) await expect(person.getByTestId("sender-icon")).toHaveCount(0);
      // freemail people never get their provider's icon
      const freemail = page.locator("[data-testid=thread-row]", { has: page.locator("[data-testid=row-from]") }).filter({ hasNot: page.getByTestId("sender-icon") });
      expect(await freemail.count()).toBeGreaterThan(0);
    }
    // the reader: the open message's avatar
    const iconRow = page.locator("[data-testid=thread-row]", { hasText: /Xataka|Figma|GitHub|Stripe|Linear|Vercel|Spotify|Uber/ }).first();
    await iconRow.dispatchEvent("mousedown", { button: 0 });
    await expect(page.getByTestId("reader").getByTestId("sender-icon").first()).toBeVisible();
    // each site once, never a freemail provider, never a query string
    const pages = server.icons.requests.filter((u) => new URL(u).pathname === "/");
    expect(new Set(pages).size).toBe(pages.length);
    expect(server.icons.requests.some((u) => /gmail\.com|outlook\.com|hotmail\.com|icloud\.com/.test(new URL(u).hostname))).toBe(false);
    expect(server.icons.requests.every((u) => !new URL(u).search)).toBe(true);
    // plan 252: drawn by its shape, its drawn part centered on the avatar: a circle (Linear) and a full-bleed touch
    // icon (GitHub) are a disc of 74 % of it, inset on the plate; a glyph with holes (Figma's ring, 80 % of its image,
    // centered at 42 % of it) is a mark whose drawn part is 48 % of it
    if (d.variants.row !== "classic") {
      for (const [q, name, fit, share, center] of [
        ["from:linear.app", "Linear", "fill", 0.74, 0.5],
        ["from:github.com", "GitHub", "fill", 0.74, 0.5],
        ["from:figma.com", "Figma", "mark", 0.48 / 0.8, 0.42],
      ] as const) {
        await search(page, q);
        const row = rows(page).filter({ hasText: name }).first();
        await expect(rows(page).filter({ hasNotText: name })).toHaveCount(0);
        const icon = row.getByTestId("sender-icon");
        await expect(icon).toHaveAttribute("data-icon-fit", fit);
        // a fill's inset disc keeps the plate's edge around it
        await expect(icon.getByTestId("sender-icon-disc")).toHaveCount(fit === "fill" ? 1 : 0);
        const disc = (await row.getByTestId("sender-avatar").boundingBox())!;
        const img = (await icon.locator("img").boundingBox())!;
        // (measured on a 48 px square: within a pixel of it)
        const near = disc.width / 24;
        expect(Math.abs(img.width - disc.width * share), q).toBeLessThan(near);
        expect(Math.abs(img.x + img.width * center - (disc.x + disc.width / 2)), q).toBeLessThan(near);
        expect(Math.abs(img.y + img.height * center - (disc.y + disc.height / 2)), q).toBeLessThan(near);
      }
    }
  });

  test("the Spam view asks for nothing", { tag: "@variant" }, async ({ app: page, server }) => {
    await server.backend.server.invoke("settings.update", { senderIcons: true }, ctx);
    await reload(page);
    await page.waitForTimeout(400);
    const before = server.icons.requests.length;
    await navTo(page, "spam");
    await expect(page.getByTestId("list-title")).toHaveText("Spam");
    await rows(page).first().waitFor();
    await rows(page).first().dispatchEvent("mousedown", { button: 0 });
    await expect(page.getByTestId("reader-subject")).toBeVisible();
    await page.waitForTimeout(500);
    expect(server.icons.requests.slice(before)).toEqual([]);
    await expect(page.getByTestId("sender-icon")).toHaveCount(0);
  });
});

test.describe("a fresh install's default", () => {
  test.use({ siteIcons: true });
  test("Settings → Appearance: website icons are on by default, say what the site sees, and one tap turns them off; no Photos from Contacts without a source", async ({ app: page }) => {
    await focusList(page);
    await page.keyboard.press("Meta+,");
    await page.getByTestId("tab-appearance").click();
    const row = page.getByTestId("site-icons-row");
    await row.scrollIntoViewIfNeeded();
    await expect(row).toContainText("That site sees your IP address and nothing else.");
    // plan 328: no Contacts source on this host (the web build's backend): no Photos from Contacts row
    await expect(page.getByTestId("contact-photos-row")).toHaveCount(0);
    const sw = page.getByTestId("site-icons-switch");
    await expect(sw).toBeChecked();
    await sw.click();
    await expect(sw).not.toBeChecked();
    await page.getByTestId("forget-icons").click();
    await expect(page.getByText("Saved icons forgotten").first()).toBeVisible();
  });
});
