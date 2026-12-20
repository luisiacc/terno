/** Plan 97: terno.app as deployed (the built pages behind the Worker). */
import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { contrast } from "@terno/ui/themes/color";
import { expect, test } from "@playwright/test";
import { COPY } from "../src/copy";
import { BEACON_REPORTS, BEACON_SCRIPT, csp } from "../src/csp";
import { CLOSING_DOWNLOAD } from "../src/parts/calm";
import { DESIGNS, GITHUB, SITE_DESIGN } from "../src/site";
import { WEB_ANALYTICS_TOKEN } from "../src/web-analytics";
import { WINDOWS_STORE } from "../src/windows";

/** plan 367: the waitlist's tests run until Windows ships (the Store's ID set in src/windows.ts) */
const WAITLIST = WINDOWS_STORE ? "the waitlist closes once Windows ships (plan 367)" : "";

const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

for (const design of DESIGNS)
  for (const colorScheme of ["light", "dark"] as const)
    for (const width of [1440, 390, 320])
      test(`${design} (${colorScheme}, ${width}px) is axe-clean and reaches the download by keyboard`, async ({ page }) => {
        await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
        await page.setViewportSize({ width, height: 900 });
        const errors: string[] = [];
        page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
        await page.goto(`/designs/${design}/`);
        const axe = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
        expect(axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
        // nothing wider than the screen
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
        await page.keyboard.press("Tab");
        await expect(page.locator(":focus")).toHaveAttribute("href", "#main");
        // the downloads are a Tab away from the top: the Mac's main button (the suite's agent is a Mac's; plan 359: the
        // button that opens its choice), then "Other systems" (the owner, 2026-12-11); on a phone the calm page's link to
        // copy, its only download action (the thirteenth round)
        const reached: string[] = [];
        const phoneOnly = width < 640 && design !== "midnight";
        const goal = phoneOnly ? "copy" : "other";
        for (let i = 0; i < 25 && !reached.includes(goal); i++) {
          await page.keyboard.press("Tab");
          reached.push(await page.locator(":focus").evaluate((e) => e.getAttribute("href") ?? (e.hasAttribute("data-copy") ? "copy" : e.closest("[data-testid=mac-menu]") ? "mac" : e.closest("[data-testid=other-menu]") ? "other" : "")));
        }
        if (phoneOnly) expect(reached.filter((h) => h.startsWith("/download/") || h === "mac" || h === "other")).toEqual([]);
        else {
          expect(reached.indexOf("mac")).toBeGreaterThan(-1);
          expect(reached.indexOf("mac")).toBeLessThan(reached.indexOf("other"));
          // closed, neither menu's downloads are in the way, nor another computer's hidden main button
          expect(reached.filter((h) => h.startsWith("/download/"))).toEqual([]);
        }
        expect(reached).toContain(goal);
        // the CSP refuses nothing the page uses
        expect(errors.filter((e) => /Content Security Policy/i.test(e))).toEqual([]);
      });

test("the waitlist joins in place with JS, from the hero's link to its own page (plan 341)", async ({ page }) => {
  test.skip(!!WAITLIST, WAITLIST);
  await page.goto("/");
  await page.getByRole("link", { name: "Windows · Join the waitlist" }).click();
  await expect(page).toHaveURL(/\/waitlist\/$/);
  const form = page.locator("form[data-waitlist]");
  await form.getByLabel("Email").fill("js@example.com");
  // Windows only (plan 254): no platform to choose
  await expect(form.locator("select")).toHaveCount(0);
  await form.getByRole("button", { name: "Join the waitlist" }).click();
  await expect(form.getByRole("status")).toHaveText("You’re on the list. We’ll write when it’s ready.");
  await expect(page).toHaveURL(/\/waitlist\/$/);
});

test("on /waitlist/ under a dark system, the in-place outcome reads in light's colors (Codex review, plan 341)", async ({ page }) => {
  test.skip(!!WAITLIST, WAITLIST);
  await page.emulateMedia({ colorScheme: "dark" });
  // the outcome is the Worker's; here it's given, so both colors are seen
  let answer: Record<string, unknown> = { ok: true };
  await page.route("**/api/waitlist", (route) => route.fulfill({ json: answer }));
  await page.goto("/waitlist/");
  const form = page.locator("main form");
  const status = form.getByRole("status");
  for (const [json, color] of [[{ ok: true }, "rgb(21, 128, 61)"], [{ error: "busy" }, "rgb(185, 28, 28)"]] as const) {
    answer = json;
    await form.getByLabel("Email").fill("light@example.com");
    await form.getByRole("button", { name: "Join the waitlist" }).click();
    await expect(status).not.toBeEmpty();
    await expect.poll(() => status.evaluate((s) => getComputedStyle(s).color)).toBe(color);
  }
});

test("a light-only page stays light under Chrome's automatic dark theme (Codex review, plan 341)", async ({ page }) => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setAutoDarkModeOverride", { enabled: true });
  await page.emulateMedia({ colorScheme: "dark" });
  for (const path of [...(WINDOWS_STORE ? [] : ["/waitlist/"]), "/privacy/"]) {
    await page.goto(path);
    // a darkened page would paint its white as near-black; the screenshot is what the visitor sees
    const shot = await page.screenshot({ clip: { x: 0, y: 200, width: 20, height: 20 } });
    const png = await page.evaluate(async (b64) => {
      const img = new Image();
      img.src = `data:image/png;base64,${b64}`;
      await img.decode();
      const c = document.createElement("canvas");
      c.width = img.width;
      c.height = img.height;
      const g = c.getContext("2d")!;
      g.drawImage(img, 0, 0);
      return [...g.getImageData(5, 5, 1, 1).data].slice(0, 3);
    }, shot.toString("base64"));
    expect(png.reduce((a, b) => a + b, 0), path).toBeGreaterThan(700);
  }
});

test("the waitlist works without JS and says how it went", async ({ browser }) => {
  test.skip(!!WAITLIST, WAITLIST);
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  // from the hero's link (plan 341, ninth round)
  await page.goto("/es/");
  await page.getByRole("link", { name: "Windows · Únete a la lista" }).click();
  await expect(page).toHaveURL(/\/es\/waitlist\/$/);
  const form = page.locator("form[data-waitlist]");
  await form.getByLabel("Correo").fill("nojs@example.com");
  await form.getByRole("button", { name: "Unirme a la lista" }).click();
  await expect(page).toHaveURL(/\/es\/waitlist\/#thanks$/);
  await expect(page.locator("#thanks")).toBeVisible();
  await expect(page.locator("#invalid")).toBeHidden();
  await context.close();
});

test("routing: real 404s, trailing slashes, the download stand-in, robots and sitemap", async ({ request }) => {
  expect((await request.get("/no-such-page/")).status()).toBe(404);
  // a Spanish miss gets the Spanish 404 (Cloudflare's nearest 404.html), its way home in Spanish (Codex review, plan 341)
  const es = await request.get("/es/no-such-page/");
  expect(es.status()).toBe(404);
  expect(await es.text()).toContain(COPY.es.pages.notFound.title);
  expect(await es.text()).toContain('href="/es/"');
  const privacy = await request.get("/privacy", { maxRedirects: 0 });
  expect(privacy.status()).toBeGreaterThanOrEqual(301);
  expect(privacy.headers().location).toBe("/privacy/");
  expect((await request.get("/download/mac", { maxRedirects: 0 })).headers().location).toMatch(/\/download\/$|Terno-.*-arm64\.dmg$/);
  // plan 359: the Intel Mac's, or the Mac's stand-in while no release has it
  expect((await request.get("/download/mac-intel?lang=es", { maxRedirects: 0 })).headers().location).toMatch(/\/es\/download\/$|Terno-.*-x64\.dmg$/);
  // plan 367: Windows' is the Store's web installer once it ships; before, the Mac's stand-in, never a 404
  const windows = await request.get("/download/windows?lang=es", { maxRedirects: 0 });
  expect([windows.status(), windows.headers()["cache-control"]]).toEqual([302, "no-store"]);
  expect(windows.headers().location).toBe(WINDOWS_STORE ? `https://get.microsoft.com/installer/download/${WINDOWS_STORE.productId}` : new URL("/es/download/", windows.url()).href);
  // plan 254: the Linux page is a page in each language, each package a redirect to its file (or back to the page),
  // and only the Worker's own package paths exist
  for (const path of ["/download/linux/", "/es/download/linux/"]) expect((await request.get(path)).status(), path).toBe(200);
  const bare = await request.get("/download/linux", { maxRedirects: 0 });
  expect(bare.headers().location).toBe("/download/linux/");
  for (const [path, file] of [["/download/linux/deb", "linux-amd64.deb"], ["/download/linux/deb-arm64", "linux-arm64.deb"], ["/download/linux/rpm", "linux-x86_64.rpm"], ["/download/linux/rpm-arm64", "linux-aarch64.rpm"]] as const) {
    const res = await request.get(path, { maxRedirects: 0 });
    expect(res.status(), path).toBe(302);
    expect(res.headers()["cache-control"], path).toBe("no-store");
    expect(res.headers().location, path).toMatch(new RegExp(`/download/linux/#unavailable$|Terno-[\\d.]+-${file.replace(".", "\\.")}$`));
  }
  expect((await request.get("/es/download/linux/no-such-package", { maxRedirects: 0 })).status()).toBe(404);
  expect((await request.get("/download/linux/snap", { maxRedirects: 0 })).status()).toBe(404);
  // previews stay crawlable so search engines can read their noindex (a Disallow would hide it)
  expect(await (await request.get("/robots.txt")).text()).not.toContain("/designs/");
  for (const design of DESIGNS) {
    const preview = await request.get(`/designs/${design}/`);
    expect(preview.status()).toBe(200);
    expect(await preview.text()).toContain('<meta name="robots" content="noindex"/>');
  }
  // the dropped candidates are gone
  for (const gone of ["atelier", "bento"]) expect((await request.get(`/designs/${gone}/`)).status()).toBe(404);
  const sitemap = await (await request.get("/sitemap.xml")).text();
  expect(sitemap).toContain("<loc>https://terno.app/es/</loc>");
  expect(sitemap).toContain("<loc>https://terno.app/download/linux/</loc>");
  expect(sitemap).toContain("<loc>https://terno.app/es/download/linux/</loc>");
  expect(sitemap).not.toContain("/designs/");
});

test("a picture switches between light and dark and opens full size (click, double-click, Esc)", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/designs/lumen/");
  // People's page in front on its stage (plan 482)
  const shot = page.locator("[data-shot]:has(img[src^='/shots/people-page-'])");
  // the wrapper has no box (display: contents): scroll its picture
  await shot.locator("img[data-mode=light]").scrollIntoViewIfNeeded();
  await expect(shot.locator("img[data-mode=light]")).toBeVisible();
  await expect(shot.locator("img[data-mode=dark]")).toBeHidden();
  await expect(shot.getByRole("button", { name: "Light" })).toHaveAttribute("aria-pressed", "true");
  await shot.getByRole("button", { name: "Dark" }).click();
  await expect(shot.locator("img[data-mode=dark]")).toBeVisible();
  await expect(shot.locator("img[data-mode=light]")).toBeHidden();
  await expect(shot.getByRole("button", { name: "Dark" })).toHaveAttribute("aria-pressed", "true");
  const box = page.locator("dialog[data-lightbox]");
  await shot.locator("img[data-mode=dark]").dblclick();
  await expect(box).toBeVisible();
  await expect(box.locator("img")).toHaveAttribute("src", /people-page-dark@3x\.webp$/);
  await page.keyboard.press("Escape");
  await expect(box).toBeHidden();
  await shot.getByRole("button", { name: "Enlarge picture" }).click();
  await expect(box).toBeVisible();
  await box.getByRole("button", { name: "Close" }).click();
  await expect(box).toBeHidden();
});

test("Midnight is dark even when the system is light, pictures included", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/designs/midnight/");
  const bg = await page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor);
  const [r, g, b] = bg.match(/\d+/g)!.map(Number);
  expect(r! + g! + b!).toBeLessThan(60);
  const hero = page.locator("[data-shot]").first();
  await expect(hero.locator("img[data-mode=dark]")).toBeVisible();
  await expect(hero.locator("img[data-mode=light]")).toBeHidden();
});

test("only the shown mode of a picture downloads; the other waits for the switch", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  const fetched: string[] = [];
  page.on("request", (r) => r.url().includes("/shots/") && fetched.push(new URL(r.url()).pathname));
  await page.goto("/designs/lumen/");
  await page.waitForLoadState("networkidle");
  // the hero's picture, the email app's Inbox beside What matters (plans 341, 377), comes in its light mode only
  expect(fetched.some((f) => f.startsWith("/shots/hero-light"))).toBe(true);
  expect(fetched.filter((f) => f.includes("-dark"))).toEqual([]);
});

test("on a phone the hero picture's tools stay on screen, and Midnight's stay readable on hover", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const design of DESIGNS) {
    await page.goto(`/designs/${design}/`);
    const box = await page.locator(".site-shot-tools").first().boundingBox();
    expect(box, design).not.toBeNull();
    expect(box!.x, design).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, design).toBeLessThanOrEqual(390);
    // at the bottom right of the picture
    const frame = await page.locator(".site-shot-tools").first().evaluate((t) => (t as HTMLElement).offsetParent!.getBoundingClientRect().bottom);
    expect(frame - (box!.y + box!.height), design).toBeLessThan(40);
  }
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/designs/midnight/");
  const inactive = page.locator("[data-shot]").first().getByRole("button", { name: "Light" });
  await inactive.hover();
  // light on the dark toolbar (it was near-black there before), after the 80 ms color transition
  await expect.poll(() => inactive.evaluate((b) => getComputedStyle(b).color)).toBe("rgb(255, 255, 255)");
});

test("the calm page follows the system's light or dark (plan 341)", async ({ page }) => {
  for (const design of ["letter", "lumen"] as const)
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.goto(`/designs/${design}/`);
      const bg = await page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor);
      const sum = bg.match(/\d+/g)!.slice(0, 3).map(Number).reduce((a, b) => a + b, 0);
      if (scheme === "light") expect(sum, `${design} ${bg}`).toBeGreaterThan(700);
      else expect(sum, `${design} ${bg}`).toBeLessThan(100);
      // the picture shown is this scheme's, the other waits (Codex code review #11)
      const shot = page.locator("[data-shot]").first();
      await shot.locator(`img[data-mode=${scheme}]`).scrollIntoViewIfNeeded();
      await expect(shot.locator(`img[data-mode=${scheme}]`), `${design} ${scheme}`).toBeVisible();
      await expect(shot.locator(`img[data-mode=${scheme === "light" ? "dark" : "light"}]`), `${design} ${scheme}`).toBeHidden();
    }
});

test("every live page, the home page included, is Letter in light, even when the system is dark (plan 341, the owner)", async ({ page }) => {
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    for (const path of ["/", "/es/", "/privacy/", "/es/privacy/", "/terms/", "/es/terms/", "/download/", "/download/linux/", "/waitlist/", "/waitlist/#thanks", "/no-such-page/", "/es/no-such-page/"]) {
      await page.goto(path);
      const [html, text, meta, design, colorScheme] = await page.evaluate(() => {
        const main = document.querySelector("main")!;
        return [getComputedStyle(document.documentElement).backgroundColor, getComputedStyle(main).color, document.querySelector('meta[name="color-scheme"]')?.getAttribute("content"), document.documentElement.dataset.design, getComputedStyle(document.documentElement).colorScheme];
      });
      const sum = (c: string) => c.match(/\d+/g)!.slice(0, 3).map(Number).reduce((a, b) => a + b, 0);
      const where = `${path} (system ${scheme})`;
      // the CSS value reads back as Chrome serializes it ("light only")
      expect([design, meta, colorScheme], where).toEqual(["letter", "only light", "light only"]);
      expect(sum(html), `${where} background ${html}`).toBeGreaterThan(700);
      expect(sum(text), `${where} text ${text}`).toBeLessThan(150);
      // the parts with their own surfaces too: the Linux cards' commands, the waitlist's outcome
      for (const part of await page.locator(".site-cmd, .site-outcome:target").all()) {
        const bg = await part.evaluate((e) => getComputedStyle(e).backgroundColor);
        expect(sum(bg), `${where} ${bg}`).toBeGreaterThan(600);
      }
    }
  }
  // the home page's pictures are their light captures too, and their switch says so; the other is a click away
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/");
  const shot = page.locator("[data-shot]").first();
  await shot.locator("img[data-mode=light]").scrollIntoViewIfNeeded();
  await expect(shot.locator("img[data-mode=light]")).toBeVisible();
  await expect(shot.locator("img[data-mode=dark]")).toBeHidden();
  await expect(shot.getByRole("button", { name: "Light" })).toHaveAttribute("aria-pressed", "true");
  await shot.getByRole("button", { name: "Dark" }).click();
  await expect(shot.locator("img[data-mode=dark]")).toBeVisible();
});

for (const colorScheme of ["light", "dark"] as const)
  for (const width of [1440, 390])
    test(`the download stand-in, the waitlist's outcomes and the 404 (system ${colorScheme}, ${width}px) are axe-clean and fit (plan 341)`, async ({ page }) => {
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      await page.setViewportSize({ width, height: 900 });
      for (const path of ["/download/", "/es/download/", ...(WINDOWS_STORE ? [] : ["/waitlist/", "/waitlist/#thanks", "/waitlist/#invalid", "/es/waitlist/#thanks"]), "/no-such-page/"]) {
        await page.goto(path);
        const axe = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
        expect(axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`), path).toEqual([]);
        expect(await page.evaluate(() => document.documentElement.scrollWidth), path).toBeLessThanOrEqual(width);
      }
    });

test("on a 320 px phone each Linux command wraps beside its copy button, never under it, and a waitlist outcome lands clear of the bar (Codex review, plan 341)", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  for (const path of ["/download/linux/", "/es/download/linux/"]) {
    await page.goto(path);
    for (const cmd of await page.locator(".site-cmd").all()) {
      const [code, button] = await Promise.all([cmd.locator("code").boundingBox(), cmd.locator("button[data-copy]").boundingBox()]);
      expect(code!.x + code!.width, path).toBeLessThanOrEqual(button!.x);
    }
  }
  // from 360 px up a file's name stays whole, on a line of its own if it must
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/download/linux/");
  for (const word of await page.locator(".site-cmd code .site-cmd-word").all()) expect(await word.evaluate((w) => w.getClientRects().length), await word.textContent() ?? "").toBe(1);
  await page.setViewportSize({ width: 320, height: 568 });
  for (const target of WINDOWS_STORE ? [] : ["thanks", "invalid"]) {
    await page.goto(`/waitlist/#${target}`);
    const [top, bar] = await page.evaluate((id) => [document.getElementById(id)!.getBoundingClientRect().top, document.querySelector("header")!.getBoundingClientRect().bottom], target);
    expect(top, target).toBeGreaterThanOrEqual(bar);
  }
});

for (const [path, anchor] of [["/privacy/", "google"], ["/es/privacy/", "google"], ["/terms/", "acceptable-use"], ["/es/terms/", "acceptable-use"]] as const)
  for (const colorScheme of ["light", "dark"] as const)
    for (const width of [1440, 390])
      test(`the legal page ${path} (system ${colorScheme}, ${width}px) is axe-clean, fits the screen and its contents scroll to each section, clear of the header`, async ({ page }) => {
        await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
        await page.setViewportSize({ width, height: 900 });
        await page.goto(path);
        const axe = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
        expect(axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
        await page.locator(`main nav a[href="#${anchor}"]`).click();
        await expect(page.locator(`section#${anchor} h2`)).toBeInViewport();
        const [top, bar] = await page.evaluate((id) => [document.querySelector(`section#${id} h2`)!.getBoundingClientRect().top, document.querySelector("header")!.getBoundingClientRect().bottom], anchor);
        expect(top).toBeGreaterThanOrEqual(bar);
      });

test("Midnight's Pro link lands on Terno Pro, clear of a sticky header (plan 97)", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const design of ["midnight"])
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`/designs/${design}/`);
      const link = page.locator('header a[href="#pro"]');
      // Lumen and Midnight keep the phone's bar to Download and the language
      if (!(await link.isVisible())) continue;
      await link.click();
      await expect(page).toHaveURL(/#pro$/);
      const title = page.locator("#pro h2");
      await expect(title).toBeInViewport();
      const [chip, bar] = await page.evaluate(() => [
        document.querySelector("#pro p")!.getBoundingClientRect().top,
        getComputedStyle(document.querySelector("header")!).position === "sticky" ? document.querySelector("header")!.getBoundingClientRect().bottom : 0,
      ]);
      expect(chip, `${design} ${width}`).toBeGreaterThanOrEqual(bar);
    }
});

test("Midnight's “What matters” link lands on its section in Pro, clear of a sticky header", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const design of ["midnight"])
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`/designs/${design}/`);
      await page.getByRole("link", { name: "New “What matters”: only the email that needs you" }).click();
      await expect(page).toHaveURL(/#what-matters$/);
      // its title is Pro's h2 since the owner dropped Pro's own header (2026-12-01)
      const title = page.locator("#what-matters h2").first();
      await expect(title).toBeInViewport();
      const [top, bar] = await page.evaluate(() => [
        document.querySelector("#what-matters")!.getBoundingClientRect().top,
        getComputedStyle(document.querySelector("header")!).position === "sticky" ? document.querySelector("header")!.getBoundingClientRect().bottom : 0,
      ]);
      expect(top, `${design} ${width}`).toBeGreaterThanOrEqual(bar);
    }
});

test("the live page has no design-preview bar; a preview has it", async ({ page }) => {
  for (const [path, count] of [["/", 0], ["/es/", 0], ["/designs/letter/", 1]] as const) {
    await page.goto(path);
    await expect(page.locator(".site-preview-bar"), path).toHaveCount(count);
  }
});

// the twelfth round: the header's Download goes to the downloads nearest what's on screen, not always back to the top
test("the calm page's Download goes to the nearest downloads: the hero's at the top, the closing's near the end (plan 341)", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const design of ["letter", "lumen"])
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`/designs/${design}/`);
      // (Lumen's header scrolls away with the page: its Download is clicked from the top, so the hero's is the nearest)
      const sticky = await page.evaluate(() => getComputedStyle(document.querySelector("header")!).position === "sticky");
      for (const id of sticky ? ["get", "download"] : ["download"]) {
        // scroll so that place sits a little below the middle of the screen, as a reader reaches it
        await page.evaluate((i) => {
          const el = document.getElementById(i)!;
          scrollTo(0, scrollY + el.getBoundingClientRect().top - innerHeight * 0.6);
        }, id);
        await page.locator('header a[href="#download"]').click();
        await expect(page, `${design} ${width} ${id}`).toHaveURL(new RegExp(`#${id}$`));
        const [top, bar] = await page.evaluate((i) => [document.getElementById(i)!.getBoundingClientRect().top, document.querySelector("header")!.getBoundingClientRect().bottom], id);
        expect(top, `${design} ${width} ${id}`).toBeGreaterThanOrEqual(design === "letter" ? bar - 1 : 0);
        // at the top of the screen, or as near as the page's end lets it come (the closing's)
        // (its action shown: the desktop buttons, menus' summaries since 2026-12-11, or on a phone the link to copy)
        await expect(page.locator(`#${id}`).locator("a:visible, button:visible, summary:visible").first(), `${design} ${width} ${id}`).toBeInViewport();
      }
    }
});

// the thirteenth round (Codex review): side by side, the two plans' buttons and the lines under them start level
test("pricing's two cards line up: their buttons and the lines under them start at the same height (plan 341)", async ({ page }) => {
  for (const path of ["/", "/es/", "/designs/lumen/"]) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(path);
    const top = (sel: string) => page.locator(sel).evaluate((e) => Math.round(e.getBoundingClientRect().top));
    expect(await top("[data-testid=plan-free] [data-testid=plan-mac-menu] summary"), path).toBe(await top("[data-testid=plan-pro] [data-testid=plan-mac-menu] summary"));
    expect(await top("[data-testid=free-terms]"), path).toBe(await top("[data-testid=pro-terms]"));
  }
});

// the owner's follow-ups (plans 341, 377): the hero is sharp where it needs to be and no heavier than that: a Retina
// desktop takes its 2× file, a screen at 300 % (a 4K one) its 3× file, a 1× phone its 1× file
test("the hero's picture: the 2× file on a Retina desktop, the 3× file at 300 %, the 1× file on a 1× phone (plans 341, 377)", async ({ browser }) => {
  // at 300 % Lumen shows it at 1024 px, which its 2× file (3200) covers; Letter's 1088 needs the 3× file
  const cases = [["desktop 2×", 1440, 900, 2, { "/": "flow-light@2x.webp", "/designs/lumen/": "hero-light@2x.webp" }], ["4K at 300 %", 1280, 720, 3, { "/": "flow-light@3x.webp", "/designs/lumen/": "hero-light@2x.webp" }], ["phone 1×", 390, 844, 1, { "/": "flow-light.webp", "/designs/lumen/": "hero-light.webp" }]] as const;
  for (const [label, width, height, dpr, files] of cases)
    for (const path of ["/", "/designs/lumen/"] as const) {
      const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: dpr });
      const page = await context.newPage();
      await page.goto(path);
      const img = page.locator("[data-testid=hero-shot] img[data-mode=light]").first();
      await expect.poll(() => img.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0), { message: `${label} ${path}` }).toBe(true);
      const file = (await img.evaluate((i: HTMLImageElement) => i.currentSrc)).split("/shots/")[1]!;
      expect(file, `${label} ${path}`).toBe(files[path] + (path === "/" ? "?v=3" : ""));
      // never softer than the screen: the file (1600 px across at 1×) has a pixel for each device pixel it covers
      const across = (path === "/" ? 1440 : 1600) * Number(/@(\d)x\./.exec(file)?.[1] ?? 1);
      expect(across, `${label} ${path}`).toBeGreaterThanOrEqual((await img.evaluate((i: HTMLImageElement) => i.getBoundingClientRect().width)) * dpr);
      await context.close();
    }
});

// the twelfth round: on a laptop the app's picture starts above the fold, under the hero's words and buttons
test("on a laptop the hero's app picture shows above the fold (plan 341)", async ({ page }) => {
  for (const design of ["letter", "lumen"])
    for (const height of [800, 900]) {
      await page.setViewportSize({ width: 1440, height });
      await page.goto(`/designs/${design}/`);
      const top = await page.locator("[data-testid=hero-shot]").evaluate((f) => f.getBoundingClientRect().top);
      expect(top, `${design} ${height}`).toBeLessThan(height - 120);
    }
});

// the twelfth round: on a phone Terno says it's for Mac and Linux and offers its link to copy, the desktop files after,
// quiet; pricing's buttons lead there, never to a .dmg. On Linux pricing's buttons are Linux's, the Mac's below
test("on a phone the downloads are the link to copy alone; on Linux pricing downloads for Linux (plan 341)", async ({ browser }) => {
  const iphone = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
  for (const design of ["letter", "lumen"]) {
    const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, userAgent: iphone, reducedMotion: "reduce" });
    await phone.grantPermissions(["clipboard-read", "clipboard-write"]).catch(() => {});
    const page = await phone.newPage();
    await page.goto(`/designs/${design}/`);
    const hero = page.locator("#download");
    const get = hero.locator("[data-testid=phone-get]");
    await expect(get, design).toBeVisible();
    await expect(get, design).toContainText(COPY.en.calm.phone.lead);
    const copy = get.getByRole("button", { name: COPY.en.calm.phone.copy });
    // the link to copy alone (the thirteenth round): no Mac or Linux file a phone can't open, here or at the closing
    await expect(copy, design).toBeVisible();
    for (const where of ["#download", "#get"]) {
      await expect(page.locator(`${where} [data-testid=phone-get] button[data-copy]`), `${design} ${where}`).toBeVisible();
      await expect(page.locator(`${where} a[href^="/download/"]`), `${design} ${where}`).toHaveCount(WINDOWS_STORE ? 8 : 6); // each computer's main button and its entry in "Other systems", the Mac's two each
      for (const a of await page.locator(`${where} a[href^="/download/"]`).all()) await expect(a, `${design} ${where}`).toBeHidden();
    }
    await copy.click();
    await expect(get.locator("[data-copy-status]"), design).toHaveText(COPY.en.calm.phone.copied);
    if (design === "letter") expect(await page.evaluate(() => navigator.clipboard.readText()).catch(() => "https://terno.app/"), design).toBe("https://terno.app/");
    // pricing's buttons lead to the closing's downloads (plan 359: a link in place of the Mac's choice), the other
    // computer's line hidden
    for (const plan of ["plan-free", "plan-pro"]) {
      await expect(page.locator(`[data-testid=${plan}] [data-testid=plan-mac-menu]`), `${design} ${plan}`).toBeHidden();
      await expect(page.locator(`[data-testid=${plan}] a[data-get=primary]`), `${design} ${plan}`).toBeVisible();
      await expect(page.locator(`[data-testid=${plan}] a[data-get=primary]`), `${design} ${plan}`).toHaveAttribute("href", "#get");
      await expect(page.locator(`[data-testid=${plan}] a[data-get=other]`), `${design} ${plan}`).toBeHidden();
    }
    await phone.close();
  }
  const linux = await browser.newContext({ viewport: { width: 1440, height: 900 }, userAgent: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36" });
  const page = await linux.newPage();
  await page.goto("/");
  await expect(page.locator("#download [data-testid=phone-get]")).toBeHidden();
  for (const plan of ["plan-free", "plan-pro"]) {
    await expect(page.locator(`[data-testid=${plan}] [data-testid=plan-mac-menu]`), plan).toBeHidden();
    await expect(page.locator(`[data-testid=${plan}] a[data-get=primary]`), plan).toBeVisible();
    await expect(page.locator(`[data-testid=${plan}] a[data-get=primary]`), plan).toHaveAttribute("href", "/download/linux/");
    const other = page.locator(`[data-testid=${plan}] a[data-get=other]`);
    // plan 359: the Mac's line leads to the downloads, where its choice is (Apple chip or Intel)
    await expect(other, plan).toHaveAttribute("href", "#download");
    await expect(other, plan).toHaveText(WINDOWS_STORE ? COPY.en.pricing.pro.alsoOthers.linux : COPY.en.pricing.pro.alsoMac);
    await expect(page.locator(`[data-testid=${plan}] a[data-get=windows]`), plan).toHaveCount(WINDOWS_STORE ? 1 : 0);
    if (WINDOWS_STORE) await expect(page.locator(`[data-testid=${plan}] a[data-get=windows]`), plan).toBeHidden();
  }
  await linux.close();
});

// plan 359: one Mac button, a choice under it: Apple chip or Intel, and how to tell. Mouse, keyboard, no script, both
// themes, and nothing clipped where it sits low in a card (pricing, Midnight's closing)
test("the Mac download opens a choice of Apple chip or Intel, by mouse and keyboard, axe-clean open (plan 359)", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await page.goto("/designs/letter/");
    const menu = page.locator("#download [data-testid=mac-menu]");
    const summary = menu.locator("summary");
    await expect(summary).toContainText(COPY.en.download.mac);
    await expect(summary).toContainText(COPY.en.download.macSub);
    await expect(menu.getByTestId("mac-intel")).toBeHidden();
    await summary.click();
    await expect(menu.getByTestId("mac-apple")).toBeVisible();
    await expect(menu.getByTestId("mac-apple")).toHaveAttribute("href", "/download/mac");
    await expect(menu.getByTestId("mac-apple")).toContainText(COPY.en.download.apple);
    await expect(menu.getByTestId("mac-intel")).toHaveAttribute("href", "/download/mac-intel");
    await expect(menu.getByTestId("mac-intel")).toContainText(COPY.en.download.intel);
    await expect(menu).toContainText(COPY.en.download.which);
    // the hero's choice, open, over the picture: axe-clean in each theme
    const axe = await new AxeBuilder({ page }).include("#download").withTags(AXE_TAGS).analyze();
    expect(axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`), colorScheme).toEqual([]);
    // a click elsewhere closes it
    await page.locator("h1").click();
    await expect(menu).not.toHaveAttribute("open");
    // by keyboard: Enter opens, Tab goes through the two downloads in order, Escape closes and returns to the button
    await summary.focus();
    await page.keyboard.press("Enter");
    await expect(menu).toHaveAttribute("open");
    await page.keyboard.press("Tab");
    await expect(page.locator(":focus")).toHaveAttribute("href", "/download/mac");
    await page.keyboard.press("Tab");
    await expect(page.locator(":focus")).toHaveAttribute("href", "/download/mac-intel");
    await page.keyboard.press("Escape");
    await expect(menu).not.toHaveAttribute("open");
    await expect(summary).toBeFocused();
  }
  // Tab past the last download closes it, so nothing it covered (pricing's "Also for Linux") is focused under it
  await page.goto("/");
  const plan = page.locator("[data-testid=plan-free] [data-testid=plan-mac-menu]");
  await plan.locator("summary").focus();
  await page.keyboard.press("Enter");
  for (let i = 0; i < 3; i++) await page.keyboard.press("Tab");
  await expect(page.locator(":focus")).toHaveAttribute("data-get", "other");
  await expect(plan).not.toHaveAttribute("open");
  // Spanish: each download in the page's language
  await page.goto("/es/");
  await page.locator("#download [data-testid=mac-menu] summary").click();
  await expect(page.locator("#download [data-testid=mac-intel]")).toHaveAttribute("href", "/download/mac-intel?lang=es");
  // low in a card, the panel shows whole and its links can be clicked (pricing; Midnight's closing card)
  for (const [path, where] of [["/", "[data-testid=plan-pro] [data-testid=plan-mac-menu]"], ["/designs/midnight/", ".mn-closing [data-testid=mac-menu]"], ["/designs/midnight/", "#download [data-testid=mac-menu]"], ["/designs/lumen/", "#download [data-testid=mac-menu]"], ["/designs/lumen/", "[data-testid=plan-free] [data-testid=plan-mac-menu]"]] as const) {
    await page.goto(path);
    const chooser = page.locator(where);
    await chooser.locator("summary").scrollIntoViewIfNeeded();
    await chooser.locator("summary").click();
    const intel = chooser.getByTestId("mac-intel");
    await expect(intel, path).toBeVisible();
    // nothing over it, the hint at its foot included (Midnight's hero window, Codex code review): the point a click
    // lands on is the link, and the hint's last line is the hint's
    for (const target of [intel, chooser.locator(".site-mac-hint")])
      expect(await target.evaluate((el) => {
        const r = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(r.left + r.width / 2, r.bottom - 4));
      }), `${path} ${where}`).toBe(true);
  }
});

test("without JS the Mac's choice still opens and pricing's Linux link stays (plan 359)", async ({ browser }) => {
  for (const width of [1440, 320]) {
    const context = await browser.newContext({ javaScriptEnabled: false, viewport: { width, height: 900 } });
    const page = await context.newPage();
    await page.goto("/");
    for (const where of ["#download [data-testid=mac-menu]", "[data-testid=plan-free] [data-testid=plan-mac-menu]"]) {
      const chooser = page.locator(where);
      await chooser.locator("summary").scrollIntoViewIfNeeded();
      await chooser.locator("summary").click();
      for (const id of ["mac-apple", "mac-intel"]) await expect(chooser.getByTestId(id), `${width} ${where}`).toBeVisible();
      await chooser.locator("summary").click();
    }
    // the owner, 2026-12-11: the Mac's main button and "Other systems" with the rest, in both places (a phone with no
    // script shows the desktop buttons too)
    for (const where of ["#download", `#${CLOSING_DOWNLOAD}`]) {
      const menu = page.locator(`${where} [data-testid=other-menu]`);
      await expect(page.locator(`${where} [data-platforms] > [data-os]:visible`), `${width} ${where}`).toHaveCount(1);
      await expect(page.locator(`${where} [data-platforms] > [data-testid=mac-menu]`), `${width} ${where}`).toBeVisible();
      await menu.locator("summary").scrollIntoViewIfNeeded();
      await menu.locator("summary").click();
      const shown = [...(WINDOWS_STORE ? ["other-windows"] : []), "other-linux"];
      await expect(menu.locator(".site-mac-panel a:visible"), `${width} ${where}`).toHaveCount(shown.length);
      for (const id of shown) await expect(menu.getByTestId(id), `${width} ${where}`).toBeVisible();
      await menu.locator("summary").click();
    }
    await expect(page.locator("[data-testid=plan-free] a[data-get=other]"), String(width)).toHaveAttribute("href", WINDOWS_STORE ? "#download" : "/download/linux/");
    if (WINDOWS_STORE) {
      await expect(page.locator("[data-testid=plan-free] a[data-get=other]"), String(width)).toHaveText(COPY.en.pricing.pro.alsoOthers.mac);
      await expect(page.locator("[data-testid=plan-free] a[data-get=windows]"), String(width)).toBeHidden();
    }
    await expect(page.locator("[data-testid=plan-free] a[data-get=primary]"), String(width)).toBeHidden();
    expect(await page.evaluate(() => document.documentElement.scrollWidth), String(width)).toBeLessThanOrEqual(width);
    await context.close();
  }
});

test("the calm page's Pricing link lands clear of the header (plan 341; Download: the nearest downloads, above)", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const design of ["letter", "lumen"])
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`/designs/${design}/`);
      for (const [href, target] of [["#pricing", "#pricing h2"]] as const) {
        const link = page.locator(`header a[href="${href}"]`);
        // Lumen keeps the phone's bar to the language and Download
        if (!(await link.isVisible())) continue;
        await link.click();
        await expect(page.locator(target).first(), `${design} ${width} ${href}`).toBeInViewport();
        const [top, bar] = await page.evaluate((t) => [
          document.querySelector(t)!.getBoundingClientRect().top,
          getComputedStyle(document.querySelector("header")!).position === "sticky" ? document.querySelector("header")!.getBoundingClientRect().bottom : 0,
        ], target);
        expect(top, `${design} ${width} ${href}`).toBeGreaterThanOrEqual(bar);
      }
    }
});

test("Midnight's header: GitHub is a named icon, and no language menu (the owner, plan 341: the footer has the language)", async ({ page }) => {
  await page.goto("/designs/midnight/");
  await expect(page.getByRole("link", { name: "Source code on GitHub" })).toHaveAttribute("href", /github\.com/);
  await expect(page.locator("header details[data-menu], header [hreflang]")).toHaveCount(0);
  await page.locator("footer").getByRole("link", { name: "Español" }).click();
  await expect(page).toHaveURL(/\/es\/$/);
});

// the owner (plan 341): the header holds Pricing, the questions, (Privacy from 640 px) and Download, on one row, never
// wrapped or past the screen's edge, in either language; the questions open and close by keyboard, each on its own
test("the header stays one row on a phone, and the questions open and close by keyboard (plan 341)", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const path of ["/", "/es/", "/designs/lumen/", "/privacy/", "/es/privacy/"])
    for (const width of [390, 320, 640, 1440]) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto(path);
      const fit = await page.evaluate(() => {
        const nav = document.querySelector("header nav")!;
        const links = [...nav.querySelectorAll("a")].filter((a) => a.checkVisibility());
        // one row = one middle line (the GitHub icon is shorter than the words beside it)
        const middles = new Set(links.map((a) => { const r = a.getBoundingClientRect(); return Math.round((r.top + r.bottom) / 2); }));
        return { rows: middles.size, right: Math.max(...links.map((a) => a.getBoundingClientRect().right)) <= innerWidth, count: links.length };
      });
      // (Lumen, a preview, keeps its phone bar to the questions and Download: with Pricing it overflows at 320 px; the
      // others keep the GitHub icon down to 380 px, where Spanish's words leave it no room)
      const horizon = path === "/" || path === "/es/";
      if (horizon) {
        const visible = await page.locator("header nav a:visible").evaluateAll(links => links.map(a => a.getAttribute("href")));
        expect(visible, `${path} ${width}`).toEqual([
          ...(width >= 768 ? ["#features"] : []), "#pricing", "#faq",
          ...(width >= 640 ? [path + "privacy/"] : []), ...(width >= 380 ? [GITHUB] : []), "#download",
        ]);
      }
      const desktopLinks = horizon && width >= 768 ? 6 : 5;
      const phoneLinks = path.includes("lumen") ? 2 : width < 380 ? 3 : 4;
      expect(fit, `${path} ${width}`).toEqual({ rows: 1, right: true, count: width < 640 ? phoneLinks : desktopLinks });
    }
  for (const path of ["/", "/es/"]) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(path);
    await page.locator('header a[href="#faq"]').click();
    await expect(page.locator("#faq h2")).toBeInViewport();
    const first = page.locator("#faq details").first();
    await first.locator("summary").focus();
    await page.keyboard.press("Enter");
    await expect(first, path).toHaveAttribute("open", "");
    await expect(first.locator("p"), path).toBeVisible();
    await expect(page.locator("#faq details[open]"), path).toHaveCount(1);
    await page.keyboard.press("Enter");
    await expect(first, path).not.toHaveAttribute("open");
  }
});

test("a picture's tools stay out of its way until it's pointed at or tabbed into (plan 194)", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const shot = page.locator("[data-shot]").first();
  await shot.locator("img").filter({ visible: true }).first().scrollIntoViewIfNeeded();
  const tools = shot.locator(".site-shot-tools");
  const opacity = () => tools.evaluate((t) => getComputedStyle(t).opacity);
  await page.mouse.move(0, 0);
  await expect.poll(opacity).toBe("0");
  await shot.locator("img").filter({ visible: true }).first().hover();
  await expect.poll(opacity).toBe("1");
  await page.mouse.move(0, 0);
  await expect.poll(opacity).toBe("0");
  // the keyboard reaches them, and they show while it's there
  await tools.getByRole("button").first().focus();
  await expect.poll(opacity).toBe("1");
});

test("“What matters”, Follow-ups and People have a real light and dark picture, and the switch shows each (plans 224, 288)", async ({ page }) => {
  for (const [path, scheme] of [["/designs/lumen/", "light"], ["/designs/letter/", "dark"], ["/designs/midnight/", "dark"]] as const) {
    // Midnight is dark whatever the system says; the others follow it
    await page.emulateMedia({ colorScheme: path.includes("midnight") ? "light" : scheme });
    await page.goto(path);
    // the promise's picture is the calm page's (Letter, Lumen), not Midnight's
    // “What matters” is a stage in the calm designs (plan 479): its front, the sheet, carries the switch
    // so is People (plan 482): its page in front; Midnight keeps its pictures
    const names = [path.includes("midnight") ? "ai-what-matters" : "wm-sheet", ...(path.includes("midnight") ? [] : ["ai-promise"]), "ai-followups", path.includes("midnight") ? "ai-people" : "people-page"];
    for (const shot of names.map((name) => page.locator(`[data-shot]:has(img[src^='/shots/${name}-'])`))) {
      const other = scheme === "light" ? "dark" : "light";
      await shot.locator(`img[data-mode=${scheme}]`).scrollIntoViewIfNeeded();
      await expect(shot.locator(`img[data-mode=${scheme}]`), path).toBeVisible();
      await expect(shot.locator(`img[data-mode=${other}]`), path).toBeHidden();
      // every stage's layers (fronts, backs, the recordings'), by stage, as they show before the switch
      const backs = () => page.locator("[data-stage] > div").evaluateAll((els) => els.map((e) => `${e.parentElement!.dataset.stage} ${e.closest("[data-recording]")?.getAttribute("data-recording") ?? ""} ${e.className.split(" ")[0]} ${[...e.querySelectorAll("img")].find((i) => i.checkVisibility())?.dataset.mode}`));
      const backsBefore = await backs();
      await shot.getByRole("button", { name: other === "light" ? "Light" : "Dark" }).click();
      await expect(shot.locator(`img[data-mode=${other}]`), path).toBeVisible();
      await expect(shot.locator(`img[data-mode=${scheme}]`), path).toBeHidden();
      // the stage's pane behind turns with it: one picture, one mode (plan 479)
      // (its own stage's: another stage keeps its mode, Codex review)
      const stage = shot.locator("xpath=ancestor::*[@data-stage][1]");
      if (await stage.count()) {
        const back = stage.locator(".shot-stage-back [data-shot]");
        await expect(back.locator(`img[data-mode=${other}]`), path).toBeVisible();
        await expect(back.locator(`img[data-mode=${scheme}]`), path).toBeHidden();
        const name = await stage.getAttribute("data-stage");
        expect((await backs()).filter((b) => !b.startsWith(`${name} `)), path).toEqual(backsBefore.filter((b) => !b.startsWith(`${name} `)));
      }
      // two different captures, not one picture under two names, each served at 1× and 2× (the 2× is what Enlarge opens)
      const files = await Promise.all(
        ["light", "dark"].map(async (m) => {
          const img = shot.locator(`img[data-mode=${m}]`);
          const urls = await Promise.all([img.getAttribute("src"), img.getAttribute("data-full")]);
          const [one, two] = await Promise.all(urls.map((url) => page.request.get(url!)));
          for (const r of [one!, two!]) {
            expect(r.ok(), `${path} ${r.url()}`).toBe(true);
            expect(r.headers()["content-type"], `${path} ${r.url()}`).toBe("image/webp");
          }
          return one!.body();
        }),
      );
      expect(files[0]!.equals(files[1]!), path).toBe(false);
    }
  }
});

// the owner (plan 341, three blank bands on the live page): every picture on the home page, in English and Spanish and in
// each calm design, loads and shows once scrolled to, on a desk and on a phone; a slot that stays empty or a file that
// fails fails here
for (const [width, height] of [[1440, 900], [390, 844]] as const)
  test(`every picture slot on the home page loads and shows, ${width}px (plan 341)`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const failed: string[] = [];
    // (a 307 is the asset server's own: the browser asks for `%40` in `@2x`, and it points to the canonical path)
    page.on("response", (r) => r.url().includes("/shots/") && r.status() >= 400 && failed.push(`${r.status()} ${r.url()}`));
    // (a recording's film still loading when the test goes to the next page is aborted by the browser, not failed)
    page.on("requestfailed", (r) => r.url().includes("/shots/") && !(/\.mp4\b/.test(r.url()) && r.failure()?.errorText === "net::ERR_ABORTED") && failed.push(`${r.failure()?.errorText} ${r.url()}`));
    for (const path of ["/", "/es/", "/designs/lumen/"]) {
      await page.goto(path);
      const shots = page.locator("main [data-shot]");
      const count = await shots.count();
      // the hero's, “What matters”', who can read your mail's, the AI parts', the two looks and the free app's parts' (the
      // AI tools' connector is drawn, below)
      const gallery = page.locator(".theme-gallery");
      await expect(gallery).toHaveCount(path.includes("lumen") ? 0 : 1);
      expect(count, path).toBeGreaterThanOrEqual(path.includes("lumen") ? 12 : 7);
      if (!path.includes("lumen")) {
        await gallery.scrollIntoViewIfNeeded();
        await gallery.locator("img:visible").evaluateAll((imgs) => Promise.all(imgs.map((img) => (img as HTMLImageElement).decode())));
      }
      for (let i = 0; i < count; i++) {
        // the mode shown (the page's light), loaded from its file and drawn at a real size; scrolled to by the image
        // itself (the slot adds no box: `display: contents`, Codex review)
        const img = shots.nth(i).locator("img:visible");
        // a stage's pane behind isn't shown on a phone (plan 479): the sheet in front is the picture there
        if (width < 640 && (await shots.nth(i).locator("xpath=ancestor::*[contains(@class,'shot-stage-back')]").count())) {
          await expect(img, `${path} #${i}`).toHaveCount(0);
          continue;
        }
        await expect(img, `${path} #${i}`).toHaveCount(1);
        await img.scrollIntoViewIfNeeded();
        await expect
          .poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0), { message: `${path} #${i} ${await img.getAttribute("src")}`, timeout: 10_000 })
          .toBe(true);
        const box = (await img.boundingBox())!;
        expect(box.width * box.height, `${path} #${i}`).toBeGreaterThan(100 * 60);
      }
      // the drawn slot (the AI tools' answer, plan 378): there, shown, at a real size, within the screen
      const art = page.locator("main [data-illustration=agents-ask]");
      await art.scrollIntoViewIfNeeded();
      await expect(art, path).toBeVisible();
      const artBox = (await art.boundingBox())!;
      expect([artBox.width > 200, artBox.height > 150, artBox.x >= 0, artBox.x + artBox.width <= width + 0.5], path).toEqual([true, true, true, true]);
      // the hero shows the email app: its Inbox beside What matters is the first picture on the page, under the words
      // (plans 341, 377)
      const poster = path.includes("lumen") ? "hero-light.webp" : "flow-light.webp?v=3";
      await expect(shots.first().locator(`img[src='/shots/${poster}']`), path).toBeAttached();
    }
    expect(failed).toEqual([]);
  });

// the owner (plan 341, the eleventh round): no word cut at a picture's right edge on a phone; and since there's no phone
// version of the app, no phone crops either: every picture shows whole, at its own aspect ratio, inside the screen
test("on a phone every picture shows whole, at its own aspect ratio (plan 341)", async ({ page }) => {
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    for (const path of ["/", "/es/", ...DESIGNS.map((d) => `/designs/${d}/`)]) {
      await page.goto(path);
      // the AI tools' answer, drawn (plan 378): every part, of every app's conversation, inside the drawing and the screen
      const art = page.locator("main [data-illustration=agents-ask]");
      if (!path.includes("midnight")) {
        await art.scrollIntoViewIfNeeded();
        const outside = await art.evaluate((f) => {
          const b = f.getBoundingClientRect();
          // (a drawing's gradient defines no box of its own; the text for assistive technology isn't drawn)
          return [...f.querySelectorAll("*")]
            .filter((e) => !e.closest(".sr-only"))
            .filter((e) => {
              const r = e.getBoundingClientRect();
              return !(!r.width && !r.height) && !(r.left >= Math.max(0, b.left) - 0.5 && r.right <= Math.min(innerWidth, b.right) + 0.5);
            })
            .map((e) => `${e.tagName} ${e.getAttribute("class") ?? ""}`);
        });
        expect(outside, `${path} ${width} agents`).toEqual([]);
        // and every line of text inside the window that would clip it (Codex review: a box can hold text wider than it)
        const clipped = await art.locator(".ask-window").evaluate((w) => {
          const b = w.getBoundingClientRect();
          const walker = document.createTreeWalker(w, NodeFilter.SHOW_TEXT);
          const out: string[] = [];
          for (let n = walker.nextNode(); n; n = walker.nextNode()) {
            const range = document.createRange();
            range.selectNodeContents(n);
            for (const r of range.getClientRects()) if (r.width && (r.left < b.left - 0.5 || r.right > b.right + 0.5)) out.push(n.textContent!.slice(0, 30));
          }
          return out;
        });
        expect(clipped, `${path} ${width} agents text`).toEqual([]);
      }
      // every picture shown: drawn at its file's proportions, and nothing around it (a frame, the screen) cuts any side of
      // it, except a Midnight peek's foot, which its stage hides at every width by design (and Ask's peek, framed at every
      // width on its panel inside the shot)
      const cuts = await page.locator("main [data-shot] img").evaluateAll((imgs) =>
        imgs
          .filter((i) => i.checkVisibility())
          .flatMap((i) => {
            const img = i as HTMLImageElement;
            const r = img.getBoundingClientRect();
            const name = img.getAttribute("src")!;
            const out: string[] = [];
            if (Math.abs(r.width / r.height - Number(img.getAttribute("width")) / Number(img.getAttribute("height"))) > 0.01) out.push(`${name} ratio`);
            if (r.left < -0.5 || r.right > innerWidth + 0.5) out.push(`${name} off screen`);
            for (let el = img.parentElement; el && el !== document.body; el = el.parentElement) {
              if (el.classList.contains("site-peek-ai-ask")) continue;
              const style = getComputedStyle(el);
              const f = el.getBoundingClientRect();
              if (style.overflowX !== "visible" && (r.left < f.left - 1 || r.right > f.right + 1)) out.push(`${name} cut across by ${el.className}`);
              // a stage's pane behind runs off the stage's foot by design (plan 479)
              const foot = el.classList.contains("site-peek") || (el.classList.contains("shot-stage") && !!img.closest(".shot-stage-back"));
              if (style.overflowY !== "visible" && (r.top < f.top - 1 || (r.bottom > f.bottom + 1 && !foot))) out.push(`${name} cut down by ${el.className}`);
            }
            return out;
          }),
      );
      expect(cuts, `${path} ${width}`).toEqual([]);
      // and no switch or enlarge button over a part's words (Codex review): a tap on the picture still opens it whole
      if (!path.includes("midnight"))
        for (const name of ["ai-draft", "ai-promise", "ai-followups", "ai-ask", "ai-account", "archive-detail", "find-detail", ...(width < 640 ? ["wm-sheet", "people-page"] : [])])
          await expect(page.locator(`main [data-shot]:has(img[src^='/shots/${name}-']) .site-shot-tools`), `${path} ${width} ${name}`).toBeHidden();
    }
  }
});

// plans 479 and 482: “What matters” and People on their stages, a pane behind and the part the words are about in front
for (const [stage, section, back, front] of [["wm", "#what-matters", "wm-inbox", "wm-sheet"], ["people", "section[aria-labelledby=people-title]", "people-list", "people-page"]] as const)
  test(`${stage}'s stage: on a desk the front over the pane at the follow-ups' width; on a phone the front alone, the pane never fetched`, async ({ page, browser }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    const at = page.locator(`${section} [data-stage=${stage}]`);
    await at.scrollIntoViewIfNeeded();
    const [s, b, f, panel] = await Promise.all([at, at.locator(".shot-stage-back"), at.locator(".shot-stage-front"), page.locator(".horizon-followups .horizon-art")].map(async (l) => (await l.boundingBox())!));
    // the section's full measure, as the follow-ups' panel
    expect(Math.abs(s!.width - panel!.width)).toBeLessThan(1);
    // the front is the larger, lower and to the right, over the pane's right part; the Inbox runs off the stage's foot
    // (People's list ends on it)
    expect(f!.width).toBeGreaterThan(b!.width * 1.8);
    expect(f!.y).toBeGreaterThan(b!.y);
    expect(f!.x).toBeLessThan(b!.x + b!.width);
    if (stage === "wm") expect(b!.y + b!.height).toBeGreaterThan(s!.y + s!.height);
    expect(f!.y + f!.height).toBeLessThan(s!.y + s!.height);
    // the front paints over the pane where they meet (the back made hit-testable for the look, Codex review: it isn't)
    const top = await at.evaluate((el, [x, y]) => {
      const back = el.querySelector<HTMLElement>(".shot-stage-back")!;
      back.style.pointerEvents = "auto";
      const hit = document.elementFromPoint(x!, y!)?.closest(".shot-stage-front, .shot-stage-back")?.className ?? "";
      back.style.pointerEvents = "";
      return hit;
    }, [f!.x + 4, f!.y + f!.height / 2]);
    expect(top).toContain("shot-stage-front");
    // a click on the pane behind opens nothing (the front is the picture to enlarge); a click on the front does
    await page.mouse.click(b!.x + 40, b!.y + 200);
    await expect(page.locator("dialog[data-lightbox]")).not.toHaveAttribute("open");
    await page.mouse.click(f!.x + f!.width / 2, f!.y + f!.height / 2);
    await expect(page.locator("dialog[data-lightbox]")).toHaveAttribute("open", "");
    await expect(page.locator("dialog[data-lightbox] img")).toHaveAttribute("src", `/shots/${front}-light@3x.webp`);
    await page.keyboard.press("Escape");
    // a phone, in both calm designs: a fresh page, every picture request seen from the start
    for (const path of ["/", "/designs/lumen/"]) {
      const phone = await browser.newPage({ viewport: { width: 390, height: 844 } });
      const fetched: string[] = [];
      phone.on("request", (r) => /\/shots\/(wm|people)-/.test(r.url()) && fetched.push(new URL(r.url()).pathname));
      await phone.emulateMedia({ colorScheme: "light" });
      await phone.goto(path);
      const shown = phone.locator(`${section} .shot-stage-front img:visible`);
      await shown.scrollIntoViewIfNeeded();
      await shown.evaluate((img: HTMLImageElement) => img.decode());
      await expect(phone.locator(`${section} .shot-stage-back`), path).toBeHidden();
      // the front alone, the stage's width less its 12 px sides (never the desk's share of it, Codex review)
      const [ps, pf] = await Promise.all([phone.locator(`${section} [data-stage]`), shown].map(async (l) => (await l.boundingBox())!));
      expect([pf!.x - ps!.x, ps!.x + ps!.width - pf!.x - pf!.width].map((d) => Math.abs(d - 12) < 1), path).toEqual([true, true]);
      await phone.waitForLoadState("networkidle");
      expect(fetched.filter((u) => u.startsWith(`/shots/${back}`)), path).toEqual([]);
      expect(fetched.filter((u) => u.includes("-dark")), path).toEqual([]);
      expect(fetched.some((u) => u.startsWith(`/shots/${front}-light`)), path).toBe(true);
      await phone.close();
    }
  });

test("People's picture is wide in Midnight (plan 288), and a stage the measure wide in the calm designs (plan 482)", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  for (const design of DESIGNS) {
    await page.goto(`/designs/${design}/`);
    const people = await page.locator(design === "midnight" ? ".site-pro-ai-people" : "[data-stage=people]").evaluate((b) => b.getBoundingClientRect().width);
    expect(people, design).toBeGreaterThan(design === "letter" ? 1150 : 1000);
  }
});

// plan 482: the recordings on a stage of their own, the card the size it was, the player exactly over it
test("the recordings sit on their stage at the size they had, the player over the card at every width", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  for (const width of [1440, 1024, 640, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");
    for (const name of ["demo-draft", "demo-ask"] as const) {
      const where = `${width} ${name}`;
      const demo = page.locator(`[data-recording=${name}]`);
      const card = demo.locator(".shot-stage-solo > .shot-stage-front");
      await demo.locator("[data-midpoint]").evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
      const video = demo.locator("video");
      await expect(video, where).toBeVisible();
      const [s, c, v, img] = await Promise.all([demo.locator(".shot-stage-solo"), card, video, card.locator("img:visible")].map(async (l) => (await l.boundingBox())!));
      // the card inside the sky, the player and the picture exactly the card
      expect([c!.x > s!.x, c!.x + c!.width < s!.x + s!.width, c!.y > s!.y, c!.y + c!.height < s!.y + s!.height], where).toEqual([true, true, true, true]);
      for (const r of [v!, img!]) expect([r.x - c!.x, r.y - c!.y, r.width - c!.width, r.height - c!.height].map((d) => Math.abs(d) < 1), where).toEqual([true, true, true, true]);
      // and paints over the picture (made hit-testable for the look: it isn't, Codex review)
      const top = await video.evaluate((el: HTMLVideoElement) => {
        const r = el.getBoundingClientRect();
        el.style.pointerEvents = "auto";
        const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        el.style.pointerEvents = "";
        return hit === el;
      });
      expect(top, where).toBe(true);
      // at 1440 the card is the 603 px it was before its stage
      if (width === 1440) expect(Math.abs(c!.width - 603), where).toBeLessThan(2);
      await video.evaluate((el: HTMLVideoElement) => el.pause());
    }
  }
});

for (const colorScheme of ["light", "dark"] as const)
  for (const width of [1440, 390, 320])
    test(`/es/ (${colorScheme}, ${width}px) is axe-clean and fits: the longer Spanish copy (plan 224)`, async ({ page }) => {
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/es/");
      await expect(page.locator("h1")).toHaveText(SITE_DESIGN === "letter" ? `${COPY.es.horizon.title} ${COPY.es.horizon.emphasis}` : SITE_DESIGN === "midnight" ? COPY.es.hero.title : COPY.es.calm.hero.title);
      const axe = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
      expect(axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    });

for (const path of ["/download/linux/", "/es/download/linux/"])
  for (const colorScheme of ["light", "dark"] as const)
  for (const width of [1440, 390])
    test(`the Linux page ${path} (system ${colorScheme}, ${width}px) is axe-clean, fits, and links each package with its command (plan 254)`, async ({ page }) => {
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      await page.setViewportSize({ width, height: 900 });
      await page.goto(path);
      const axe = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
      expect(axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      const query = path.startsWith("/es/") ? "?lang=es" : "";
      // each package's button and, beside it in the same item, the command for that very file
      for (const [pkg, command] of [
        ["deb", "sudo apt install ./Terno-*-linux-amd64.deb"],
        ["deb-arm64", "sudo apt install ./Terno-*-linux-arm64.deb"],
        ["rpm", "sudo dnf install ./Terno-*-linux-x86_64.rpm"],
        ["rpm-arm64", "sudo dnf install ./Terno-*-linux-aarch64.rpm"],
      ] as const) {
        const item = page.locator("li").filter({ has: page.locator(`a[href="/download/linux/${pkg}${query}"]`) });
        await expect(item).toHaveCount(1);
        await expect(item.locator("code")).toHaveText(command);
      }
      // a command's copy button puts exactly that command on the clipboard and says so to screen readers (what it
      // writes is recorded: the site's Permissions-Policy blocks clipboard-read, writing is allowed)
      await page.context().grantPermissions(["clipboard-write"]);
      await page.evaluate(() => {
        const write = navigator.clipboard.writeText.bind(navigator.clipboard);
        navigator.clipboard.writeText = (text) => ((window as { copied?: string }).copied = text, write(text));
      });
      const arm = page.locator("li").filter({ has: page.locator(`a[href="/download/linux/rpm-arm64${query}"]`) });
      await arm.locator("button[data-copy]").click();
      await expect(arm.locator("[data-copy-status]")).toHaveText(path.startsWith("/es/") ? "Copiado" : "Copied");
      expect(await page.evaluate(() => (window as { copied?: string }).copied)).toBe("sudo dnf install ./Terno-*-linux-aarch64.rpm");
      // the check reads in either scheme: the outcome's own green, not the dark page's light one in light (Codex review)
      const check = await arm.locator("button[data-copy] svg").last().evaluate((s) => getComputedStyle(s).color);
      // the page is light whatever the system says
      expect(check).toBe("rgb(22, 101, 52)");
      // the notice shows only when a package couldn't be reached (#unavailable), and links to GitHub
      await expect(page.locator("#unavailable")).toBeHidden();
      await page.goto(`${path}#unavailable`);
      await expect(page.locator("#unavailable")).toBeVisible();
      // clear of the sticky bar (Codex review, plan 341)
      const [notice, bar] = await page.evaluate(() => [document.querySelector("#unavailable")!.getBoundingClientRect().top, document.querySelector("header")!.getBoundingClientRect().bottom]);
      expect(notice).toBeGreaterThanOrEqual(bar);
      await expect(page.locator('#unavailable a[href="https://github.com/luisiacc/terno/releases"]')).toHaveCount(1);
      const axeNotice = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
      expect(axeNotice.violations.map((v) => v.id)).toEqual([]);
    });

test("the blog is linked only from the footer on /, renders light and axe-clean, and serves Markdown and llms.txt (plan 361)", async ({ page, request }) => {
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await page.goto("/");
  await expect(page.locator('header a[href="/blog/"]')).toHaveCount(0);
  await page.locator('footer a[href="/blog/"]').click();
  await expect(page).toHaveURL(/\/blog\/$/);

  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    const axe = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
    expect(axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor)).toBe("rgb(255, 255, 255)");
    expect(await page.evaluate(() => getComputedStyle(document.querySelector(".site-plain")!).backgroundColor)).toBe("rgb(255, 255, 255)");
  }

  for (const postPath of [
    "/blog/archive-all-emails-from-one-sender/",
    "/blog/stop-forgetting-to-reply-to-emails/",
    "/blog/connect-claude-code-to-email-mcp/",
    "/blog/icloud-mail-imap-smtp-setup/",
    "/blog/email-workflow-for-software-engineers/",
    "/blog/email-client-setup-ubuntu-debian/",
    "/blog/use-ollama-with-email-local-ai/",
  ]) {
    const errors: string[] = [];
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    await page.goto(postPath);
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      const axe = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
      expect(axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`), `${postPath} ${width}px`).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth), `${postPath} ${width}px`).toBeLessThanOrEqual(width);
    }
    // Every rendered screenshot loads at a real size
    for (const img of await page.locator("main img").all()) {
      await img.scrollIntoViewIfNeeded();
      await expect.poll(() => img.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0), { message: `${postPath} img` }).toBe(true);
    }
    expect(errors.filter((e) => /Content Security Policy/i.test(e))).toEqual([]);
  }

  // Machine-readable feeds and missing-slug 404s through the real Worker
  const llms = await request.get("/llms.txt");
  expect(llms.status()).toBe(200);
  expect(await llms.text()).toContain("https://terno.app/blog/archive-all-emails-from-one-sender.md");

  const md = await request.get("/blog/archive-all-emails-from-one-sender.md");
  expect(md.status()).toBe(200);
  // wrangler dev rewrites the production host to loopback locally; worker.test.ts holds the exact production origin
  expect(md.headers()["link"]).toMatch(/^<https?:\/\/[^>]+\/blog\/archive-all-emails-from-one-sender\/>; rel="canonical"$/);
  expect(await md.text()).toContain("# How to Archive All Emails From One Sender");

  expect((await request.get("/blog/does-not-exist/")).status()).toBe(404);
  expect((await request.get("/blog/does-not-exist.md")).status()).toBe(404);
});

// the owner, 2026-12-11: every place to download has one main button, the visitor's computer's, and an "Other systems"
// menu beside it with the rest (Windows only once it ships: until then a Windows visitor gets the Mac's, as before);
// plan 367: Windows' main button and entry go to the Store's web installer, pricing offers it on Windows, and the
// waitlist's page leads to the downloads
test("the main download follows the visitor's computer, the others in a menu beside it; Windows' goes to the Store (plan 367)", async ({ browser }) => {
  const agents = {
    mac: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    windows: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0",
    linux: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  };
  type Os = keyof typeof agents;
  const offered: Os[] = WINDOWS_STORE ? ["mac", "windows", "linux"] : ["mac", "linux"];
  const mains = { mac: "mac-menu", windows: "download-windows", linux: "download-linux" };
  const entries = { mac: ["other-mac-apple", "other-mac-intel"], windows: ["other-windows"], linux: ["other-linux"] };
  const names = { mac: "Mac", windows: "Windows", linux: "Linux" };
  for (const [agent, userAgent] of Object.entries(agents) as [Os, string][]) {
    const os = offered.includes(agent) ? agent : "mac";
    const others = offered.filter((o) => o !== os);
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, userAgent, reducedMotion: "reduce" });
    const page = await context.newPage();
    for (const path of ["/", "/es/", ...DESIGNS.map((d) => `/designs/${d}/`)]) {
      await page.goto(path);
      const where = `${agent} ${path}`;
      const lang = path === "/es/" ? "es" : "en";
      const blocks = ["#download", path.startsWith("/designs/midnight") ? ".mn-closing" : `#${CLOSING_DOWNLOAD}`];
      for (const block of blocks) {
        const row = page.locator(`${block} [data-platforms]`);
        // one main button shown, the visitor's; the menu's button beside it on the same line, as tall, after it
        for (const [other, id] of Object.entries(mains)) if (other !== "windows" || WINDOWS_STORE) await expect(row.locator(`> [data-testid=${id}]`), `${where} ${block} ${id}`).toBeVisible({ visible: other === os });
        const main = row.locator(`> [data-testid=${mains[os]}]`);
        const menu = row.locator("[data-testid=other-menu]");
        const summary = menu.locator("summary");
        const [a, b] = await Promise.all([main.boundingBox(), summary.boundingBox()]);
        expect([Math.abs(a!.y - b!.y) < 2, Math.abs(a!.height - b!.height) < 2, a!.x < b!.x], `${where} ${block}`).toEqual([true, true, true]);
        // its button names what it holds, to the eye and to a screen reader (the dot between them is the stylesheet's)
        await expect(menu.locator(".site-other-names > span:visible"), `${where} ${block}`).toHaveText(others.map((o) => names[o]));
        await expect(summary, `${where} ${block}`).toHaveAccessibleName(new RegExp(`^${COPY[lang].download.others}\\s*${others.map((o) => names[o]).join("\\s*·\\s*")}$`));
        // open, it holds the other computers' downloads, never the visitor's own (with how to tell a Mac when it has the
        // Mac's), inside the screen; Escape closes it and gives focus back to its button
        await summary.click();
        await expect(menu.locator(".site-mac-panel a:visible"), `${where} ${block}`).toHaveCount(others.flatMap((o) => entries[o]).length);
        for (const id of others.flatMap((o) => entries[o])) await expect(menu.getByTestId(id), `${where} ${block} ${id}`).toBeVisible();
        await expect(menu.locator(".site-mac-hint"), `${where} ${block}`).toBeVisible({ visible: others.includes("mac") });
        await page.keyboard.press("Escape");
        await expect(menu, `${where} ${block}`).not.toHaveAttribute("open");
        await expect(summary, `${where} ${block}`).toBeFocused();
      }
      // opening one menu closes another (a click elsewhere)
      const hero = page.locator(`${blocks[0]} [data-testid=other-menu]`);
      const closing = page.locator(`${blocks[1]} [data-testid=other-menu]`);
      await hero.locator("summary").click();
      await closing.locator("summary").click();
      await expect(hero, where).not.toHaveAttribute("open");
      await expect(closing, where).toHaveAttribute("open");
      await page.keyboard.press("Escape");
      if (WINDOWS_STORE) {
        const windows = lang === "es" ? "/download/windows?lang=es" : "/download/windows";
        await expect(page.locator("#download [data-testid=download-windows]"), where).toHaveAttribute("href", windows);
        await expect(page.locator("#download [data-testid=other-windows]"), where).toHaveAttribute("href", windows);
        await expect(page.locator("a[href*='waitlist'], form[data-waitlist]"), where).toHaveCount(0);
      }
    }
    await context.close();
  }
  // Letter's column at its narrowest desktop width, in the longer Spanish: the open menu stays on the screen (Codex review)
  for (const userAgent of Object.values(agents)) {
    const context = await browser.newContext({ viewport: { width: 640, height: 900 }, userAgent, reducedMotion: "reduce" });
    const page = await context.newPage();
    for (const path of ["/es/", "/"]) {
      await page.goto(path);
      for (const block of ["#download", `#${CLOSING_DOWNLOAD}`]) {
        const menu = page.locator(`${block} [data-testid=other-menu]`);
        await menu.locator("summary").click();
        const box = (await menu.locator(".site-mac-panel").boundingBox())!;
        expect([box.x >= 0, box.x + box.width <= 640], `${userAgent} ${path} ${block}`).toEqual([true, true]);
        await page.keyboard.press("Escape");
      }
    }
    await context.close();
  }
  // an Android tablet in Chrome's desktop mode says it's a Linux PC; its touch screen gives it away, and it keeps the
  // page's main button (the Mac's) as a phone or an iPad does (Codex review)
  const tablet = await browser.newContext({ viewport: { width: 1280, height: 800 }, userAgent: agents.linux, hasTouch: true, isMobile: true, reducedMotion: "reduce" });
  const page = await tablet.newPage();
  await page.goto("/");
  expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(true);
  await expect(page.locator("#download [data-platforms] > [data-testid=mac-menu]")).toBeVisible();
  await expect(page.locator("#download [data-platforms] > [data-testid=download-linux]")).toBeHidden();
  await tablet.close();
  if (!WINDOWS_STORE) return;
  const edge = await browser.newContext({ viewport: { width: 1440, height: 900 }, userAgent: agents.windows, reducedMotion: "reduce" });
  const pricing = await edge.newPage();
  await pricing.goto("/");
  for (const plan of ["plan-free", "plan-pro"]) {
    await expect(pricing.locator(`[data-testid=${plan}] a[data-get=windows]`), plan).toBeVisible();
    await expect(pricing.locator(`[data-testid=${plan}] [data-testid=plan-mac-menu]`), plan).toBeHidden();
    await expect(pricing.locator(`[data-testid=${plan}] a[data-get=primary]`), plan).toBeHidden();
    await expect(pricing.locator(`[data-testid=${plan}] a[data-get=other]`), plan).toHaveText(COPY.en.pricing.pro.alsoOthers.windows);
  }
  const download = await pricing.request.get("/download/windows", { maxRedirects: 0 });
  expect(download.headers().location).toBe(`https://get.microsoft.com/installer/download/${WINDOWS_STORE.productId}`);
  await pricing.goto("/es/waitlist/");
  await expect(pricing).toHaveURL(/\/es\/#download$/);
  await edge.close();
});

// pricing follows the window: a narrow one is a phone's (the downloads show only the link to copy), and widening it
// again gives the computer's buttons back, each as it was (Codex review, plan 367)
test("pricing's buttons follow the window across the phone's width, and back (plan 367)", async ({ browser }) => {
  const agents = {
    mac: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    linux: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    ...(WINDOWS_STORE ? { windows: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36" } : {}),
  };
  for (const [os, userAgent] of Object.entries(agents)) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, userAgent, reducedMotion: "reduce" });
    const page = await context.newPage();
    await page.goto("/");
    const plan = page.locator("[data-testid=plan-free]");
    const state = () =>
      plan.evaluate((card) => {
        const shown = (sel: string) => {
          const el = card.querySelector<HTMLElement>(sel);
          return el ? el.checkVisibility() : null;
        };
        const other = card.querySelector<HTMLAnchorElement>("a[data-get=other]")!;
        return { mac: shown("[data-testid=plan-mac-menu]"), primary: shown("a[data-get=primary]") && card.querySelector("a[data-get=primary]")!.getAttribute("href"), windows: shown("a[data-get=windows]"), other: other.checkVisibility() && `${other.getAttribute("href")} ${other.textContent}` };
      });
    const wide = await state();
    expect(wide.mac, os).toBe(os === "mac");
    expect(wide.windows, os).toBe(WINDOWS_STORE ? os === "windows" : null);
    expect(wide.primary, os).toBe(os === "linux" ? "/download/linux/" : false);
    await page.setViewportSize({ width: 500, height: 900 });
    await expect.poll(state, os).toEqual({ mac: false, primary: "#get", windows: WINDOWS_STORE ? false : null, other: false });
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect.poll(state, os).toEqual(wide);
    await context.close();
  }
});

// plan 378: the AI tools' answer asks in Claude, then ChatGPT, then Gemini, every 6 s while it's on screen; a mark in its
// foot shows that app's and stops it; the window never changes size; nothing the CSP refuses while it moves
test.describe("the AI tools' answer (plan 378)", () => {
  const shown = (page: import("@playwright/test").Page) =>
    page.locator("[data-illustration=agents-ask] .ask-chat").evaluateAll((chats) =>
      chats.filter((c) => [...c.querySelectorAll<HTMLElement>(".ask-step")].every((s) => getComputedStyle(s).visibility === "visible" && getComputedStyle(s).opacity === "1")).map((c) => c.getAttribute("data-ask-i")),
    );

  test("cycles Claude, ChatGPT, Gemini while on screen, holds its size, and a mark stops it on that app", async ({ page }) => {
    const errors: string[] = [];
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    await page.clock.install();
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    const ask = page.locator("[data-illustration=agents-ask]");
    // off screen it doesn't move
    await page.clock.runFor(13_000);
    await expect(ask).toHaveAttribute("data-ask", "0");
    await ask.scrollIntoViewIfNeeded();
    // the observer hears it's on screen (real time: the page's clock is held)
    await page.waitForTimeout(500);
    const box = await ask.boundingBox();
    const next = await page.locator("footer").last().boundingBox();
    for (const n of ["1", "2", "0"]) {
      await page.clock.runFor(6_100);
      await expect(ask).toHaveAttribute("data-ask", n);
      await expect.poll(() => shown(page)).toEqual([n]);
      // the window as tall as the tallest of the three: nothing under it moves
      expect(await ask.boundingBox(), n).toEqual(box);
      expect(await page.locator("footer").last().boundingBox(), n).toEqual(next);
    }
    // a hidden tab doesn't move it either
    await page.evaluate(() => {
      Object.defineProperty(document, "hidden", { value: true, configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await page.clock.runFor(13_000);
    await expect(ask).toHaveAttribute("data-ask", "0");
    await page.evaluate(() => {
      Object.defineProperty(document, "hidden", { value: false, configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    // Gemini's mark: its conversation, pressed, and the cycle stops there
    const gemini = ask.getByRole("button", { name: "Gemini" });
    await expect(gemini).toBeEnabled();
    await gemini.click();
    await expect(ask).toHaveAttribute("data-ask", "2");
    await expect(gemini).toHaveAttribute("aria-pressed", "true");
    await expect(ask.getByRole("button", { name: "Claude" })).toHaveAttribute("aria-pressed", "false");
    await page.clock.runFor(20_000);
    await expect(ask).toHaveAttribute("data-ask", "2");
    await expect.poll(() => shown(page)).toEqual(["2"]);
    expect(errors).toEqual([]);
  });

  test("holds while a mark has keyboard focus, and only moves with most of it on screen", async ({ page }) => {
    await page.clock.install();
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    const ask = page.locator("[data-illustration=agents-ask]");
    // a sliver at the screen's foot: it waits
    await ask.evaluate((el) => scrollTo({ top: scrollY + el.getBoundingClientRect().top - innerHeight + 40, behavior: "instant" }));
    await page.waitForTimeout(500);
    await page.clock.runFor(13_000);
    await expect(ask).toHaveAttribute("data-ask", "0");
    await ask.scrollIntoViewIfNeeded();
    await page.waitForTimeout(500);
    // a mark focused: what it says doesn't change under the reader
    await ask.getByRole("button", { name: "ChatGPT" }).focus();
    await page.clock.runFor(13_000);
    await expect(ask).toHaveAttribute("data-ask", "0");
    await page.keyboard.press("Enter");
    await expect(ask).toHaveAttribute("data-ask", "1");
    await expect(ask.getByRole("button", { name: "ChatGPT" })).toHaveAttribute("aria-pressed", "true");
  });

  test("stays on Claude's for a reader who asks for less motion, whose marks still show each app's", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.clock.install();
    await page.goto("/");
    const ask = page.locator("[data-illustration=agents-ask]");
    await ask.scrollIntoViewIfNeeded();
    await page.waitForTimeout(500);
    await page.clock.runFor(20_000);
    await expect(ask).toHaveAttribute("data-ask", "0");
    await ask.getByRole("button", { name: "ChatGPT" }).click();
    // at once: nothing animates for this reader
    expect(await shown(page)).toEqual(["1"]);
  });
});

test.describe("without the script", () => {
  test.use({ javaScriptEnabled: false });
  test("the AI tools' answer is Claude's, whole, and its marks aren't buttons that do nothing (plan 378)", async ({ page }) => {
    await page.goto("/");
    const ask = page.locator("[data-illustration=agents-ask]");
    await ask.scrollIntoViewIfNeeded();
    expect(await shown(page)).toEqual(["0"]);
    for (const name of ["Claude", "ChatGPT", "Gemini"]) await expect(ask.getByRole("button", { name })).toBeDisabled();
  });
  const shown = (page: import("@playwright/test").Page) =>
    page.locator("[data-illustration=agents-ask] .ask-chat").evaluateAll((chats) =>
      chats.filter((c) => [...c.querySelectorAll<HTMLElement>(".ask-step")].every((s) => getComputedStyle(s).visibility === "visible" && getComputedStyle(s).opacity === "1")).map((c) => c.getAttribute("data-ask-i")),
    );
});

test("Horizon loads its landscape and links to the example and downloads in both languages", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", { value: {
      async writeText(value: string) { document.documentElement.dataset.copiedUrl = value; },
    } });
  });
  const ridges = page.waitForResponse(r => /\/assets\/ridges-.*\.webp$/.test(r.url()));
  const panorama = page.waitForResponse(r => /\/assets\/download-panorama-.*\.webp$/.test(r.url()));
  for (const [path, width] of [["/", 1440], ["/es/", 390], ["/", 320]] as const) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(path);
    expect((await ridges).ok()).toBe(true);
    expect((await panorama).ok()).toBe(true);
    const closing = page.locator(".horizon-closing");
    await expect(closing).toHaveCSS("background-image", /download-panorama-.*\.webp/);
    await expect(closing).toHaveCSS("background-size", /cover$/);
    const hero = page.locator(".horizon-hero");
    await hero.locator('a[href="#what-matters"]').press("Enter");
    await expect(page.locator("#what-matters h2")).toBeInViewport();
    await hero.locator('a[href="#download"]').press("Enter");
    await expect(page.locator("#download")).toBeInViewport();
    if (width < 640) {
      await page.locator("#download [data-copy]").click();
      await expect(page.locator("html")).toHaveAttribute("data-copied-url", "https://terno.app" + path);
    }
    if (path === "/es/") {
      const chat = page.locator("[data-illustration=agents-ask]").getByRole("button", { name: "ChatGPT" });
      await chat.press("Enter");
      await expect(chat).toHaveAttribute("aria-pressed", "true");
    }
  }
});

test("Horizon keeps the English count together and balances the longer Spanish heading", async ({ page }) => {
  for (const [path, width] of [["/", 390], ["/es/", 430]] as const) {
    await page.setViewportSize({ width, height: 850 });
    await page.goto(path);
    const lines = await page.locator("#wm-title").evaluate(async heading => {
      await document.fonts.ready;
      const range = document.createRange();
      const walker = document.createTreeWalker(heading, NodeFilter.SHOW_TEXT);
      const rows = new Map<number, string>();
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const text = node.textContent!;
        for (const word of text.matchAll(/\S+/g)) {
          range.setStart(node, word.index);
          range.setEnd(node, word.index + word[0].length);
          const y = Math.round(range.getBoundingClientRect().top);
          rows.set(y, [rows.get(y), word[0]].filter(Boolean).join(" "));
        }
      }
      return [...rows.values()];
    });
    expect(lines).toHaveLength(2);
    if (path === "/") expect(lines).toEqual(["43 unread.", "Only 3 need you."]);
  }
});

test("Lumen keeps the transparent two-window hero", async ({ page }) => {
  await page.clock.install();
  await page.goto("/designs/lumen/");
  const hero = page.getByTestId("hero-shot");
  await expect(hero).toHaveCSS("box-shadow", "none");
  await hero.locator("img:visible").click();
  const enlarged = page.locator("dialog[open] img");
  await expect(enlarged).toHaveCSS("box-shadow", "none");
  await enlarged.evaluate((img: HTMLImageElement) => img.decode());
  await page.clock.fastForward(500);
  const box = (await enlarged.boundingBox())!;
  for (const x of [0.2, 0.75]) {
    await enlarged.click({ position: { x: box.width * x, y: box.height * 0.5 } });
    await expect(enlarged).toBeVisible();
  }
  await enlarged.click({ position: { x: box.width * 0.75, y: box.height * 0.1 } });
  await expect(enlarged).toBeHidden({ timeout: 1500 });
  for (const mode of ["light", "dark"]) {
    const results = await hero.locator(`img[data-mode=${mode}]`).evaluate(async (image: HTMLImageElement) => {
      const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
      const results = [];
      for (const candidate of image.srcset.split(", ")) {
        const img = new Image();
        img.src = candidate.split(" ")[0]!;
        await img.decode();
        const alpha = (x: number, y: number) => {
          ctx.clearRect(0, 0, 1, 1);
          ctx.drawImage(img, img.width * x, img.height * y, 1, 1, 0, 0, 1, 1);
          return ctx.getImageData(0, 0, 1, 1).data[3]!;
        };
        results.push({
          sky: alpha(0.75, 0.1), ground: alpha(0.75, 0.95), gap: alpha(0.455, 0.38),
          windows: [alpha(0.2, 0.5), alpha(0.75, 0.5)],
          shadows: [alpha(0.035, 0.55), alpha(0.75, 0.72)],
        });
      }
      return results;
    });
    expect(results).toHaveLength(3);
    for (const { sky, ground, gap, windows, shadows } of results) {
      expect([sky, ground, ...windows], mode).toEqual([0, 0, 255, 255]);
      expect(gap, mode).toBeLessThanOrEqual(1);
      for (const shadow of shadows) {
        expect(shadow, mode).toBeGreaterThan(0);
        expect(shadow, mode).toBeLessThan(255);
      }
    }
  }
});

test("the hero threads stay fine and readable on both the pale page and the dark lightbox", async ({ page }) => {
  await page.goto("/designs/lumen/");
  for (const mode of ["light", "dark"]) {
    const image = page.getByTestId("hero-shot").locator(`img[data-mode=${mode}]`);
    const strokes = await image.evaluate(async (el: HTMLImageElement) => {
      const img = new Image();
      img.src = el.dataset.full!;
      await img.decode();
      // A one-pixel slice through the gap crosses all three curves, well away from the dots.
      const canvas = document.createElement("canvas");
      canvas.width = 1;
      canvas.height = img.height;
      const ctx = canvas.getContext("2d")!;
      ctx.drawImage(img, -Math.round(img.width * 0.45), 0);
      const pixels = ctx.getImageData(0, 0, 1, img.height).data;
      const runs: number[][] = [];
      for (let i = 3; i < pixels.length; i += 4) {
        if (pixels[i]! < 128) continue;
        if (i === 3 || pixels[i - 4]! < 128) runs.push([]);
        runs.at(-1)!.push(i);
      }
      return runs.map(run => {
        const i = run[Math.floor(run.length / 2)]!;
        return { width: run.length, ink: { r: pixels[i - 3]! / 255, g: pixels[i - 2]! / 255, b: pixels[i - 1]! / 255, alpha: pixels[i]! / 255 } };
      });
    });
    expect(strokes, mode).toHaveLength(3);
    // The middle curve is almost horizontal here. A 2 px stroke at 3× plus antialiasing.
    expect(strokes[1]!.width).toBeLessThanOrEqual(8);
    for (const { ink } of strokes) {
      for (const background of ["#fbf9f5", "#15171a"]) expect(contrast(ink, background), mode).toBeGreaterThanOrEqual(3);
    }
  }
});

test("the draft holds the finished instruction for 1.5 seconds before the pointer travels to Generate", async ({ page, request }) => {
  const file = await request.get("/shots/demo-draft-light.mp4?v=3");
  expect(file.ok()).toBe(true);
  const changes = await page.evaluate(async data => {
    // Decode locally so this works even when the asset server ignores range requests.
    const v = document.createElement("video");
    v.src = "data:video/mp4;base64," + data;
    const canvas = document.createElement("canvas");
    canvas.width = 400;
    canvas.height = 180;
    const ctx = canvas.getContext("2d")!;
    const read = async (frame: number) => {
      await new Promise<void>((resolve, reject) => {
        v.onerror = () => reject(v.error?.message);
        v.onseeked = () => resolve();
        v.currentTime = (frame + .5) / 30;
      });
      // The instruction and toolbar, excluding the timestamp and autosave label.
      ctx.drawImage(v, 30, 560, 800, 360, 0, 0, 400, 180);
      return ctx.getImageData(0, 0, 400, 180).data;
    };
    const prompt = await read(28);
    const differences = [];
    for (const frame of [27, 72, 73, 89, 94]) {
      const pixels = await read(frame);
      let changed = 0;
      for (let i = 0; i < pixels.length; i += 4) if (Math.abs(pixels[i]! - prompt[i]!) > 32) changed++;
      differences.push(changed);
    }
    return differences;
  }, (await file.body()).toString("base64"));
  const [typing, held, moving, hover, writing] = changes;
  expect(typing).toBeGreaterThan(0);
  expect(held).toBeLessThan(5);
  expect(moving).toBeGreaterThan(30);
  expect(hover).toBeGreaterThan(30);
  expect(writing).toBeGreaterThan(1000);
});

test("Horizon plays both app recordings once, with localized keyboard replay in a short window", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 200 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/es/");
  for (const name of ["demo-draft", "demo-ask"] as const) {
    const demo = page.locator(`[data-recording=${name}]`);
    const video = demo.locator("video");
    await expect(video).not.toHaveAttribute("src");
    await demo.locator("[data-midpoint]").evaluate(el => el.scrollIntoView({ block: "center", behavior: "instant" }));
    await expect(video).toBeVisible();
    const draft = name === "demo-draft";
    await expect(video).toHaveAttribute("src", `/shots/${name}-light.mp4?v=${draft ? 3 : 2}`);
    const duration = await video.evaluate((v: HTMLVideoElement) => v.duration);
    if (draft) await expect(demo.locator("img:visible")).toHaveAttribute("src", "/shots/demo-draft-light.webp?v=2");
    expect(duration).toBeLessThan(draft ? 7 : 5);
    expect(await video.evaluate((v: HTMLVideoElement) => v.muted && v.videoWidth > 1000)).toBe(true);
    await video.evaluate((v: HTMLVideoElement) => { v.currentTime = v.duration - 0.15; });
    await expect(video).toBeHidden({ timeout: 8000 });
    await page.locator("h1").scrollIntoViewIfNeeded();
    await demo.scrollIntoViewIfNeeded();
    await expect(video).toHaveJSProperty("ended", true);
    await demo.getByRole("button", { name: COPY.es.horizon.replay }).press("Enter");
    await expect(video).toBeVisible();
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(video).toBeHidden();
    await expect(demo.locator("figcaption button")).toBeHidden();
    await expect(demo.getByAltText(COPY.es.alt[name]).filter({ visible: true })).toBeVisible();
    await page.emulateMedia({ reducedMotion: "no-preference" });
  }
});

test("the app recordings match the preview theme and leave their results zoomable", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "no-preference" });
  await page.goto("/designs/letter/");
  const demo = page.locator("[data-recording=demo-ask]");
  await demo.scrollIntoViewIfNeeded();
  await expect(demo.locator("video")).toHaveAttribute("src", "/shots/demo-ask-dark.mp4?v=2");
  await demo.locator('button[data-show="light"]').click();
  await expect(demo.locator("video")).toBeHidden();
  await demo.getByRole("button", { name: COPY.en.horizon.replay }).click();
  await expect(demo.locator("video")).toHaveAttribute("src", "/shots/demo-ask-light.mp4?v=2");
  await demo.locator("img:visible").click();
  await expect(page.locator("dialog img")).toHaveAttribute("src", "/shots/demo-ask-light@2x.webp");
});

test("without JavaScript both complete results remain readable", async ({ browser }) => {
  const page = await browser.newPage({ javaScriptEnabled: false });
  await page.goto("/");
  for (const name of ["demo-draft", "demo-ask"] as const) {
    const demo = page.locator(`[data-recording=${name}]`);
    const result = demo.locator("img:visible");
    await result.scrollIntoViewIfNeeded();
    await expect(result).toHaveAttribute("alt", COPY.en.alt[name]);
    await expect.poll(() => result.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
    await expect(demo.locator("figcaption button")).toBeHidden();
  }
  await page.close();
});

test("a glimpse of the recording does not start playback and Replay brings it back into view", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 360 });
  await page.goto("/");
  const demo = page.locator("[data-recording=demo-ask]");
  const video = demo.locator("video");
  const frame = demo.locator(".shot-stage-front");
  await frame.evaluate((el) => window.scrollBy({ top: el.getBoundingClientRect().top - innerHeight + 85, behavior: "instant" }));
  await expect(frame).toBeInViewport();
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  await expect(video).not.toHaveAttribute("src");
  await demo.locator("figcaption").evaluate((el) => el.scrollIntoView({ block: "start", behavior: "instant" }));
  await demo.getByRole("button", { name: "Replay" }).click();
  await expect(video).toBeInViewport({ ratio: 0.5 });
});

test("Spanish transcripts include the reply and both payment sources", async ({ page }) => {
  await page.goto("/es/");
  for (const [name, text] of [["demo-draft", "Hola, Theo"], ["demo-ask", "2026-044"]]) {
    const demo = page.locator(`[data-recording=${name}]`);
    await expect(demo.locator("summary")).toHaveText("Transcripción");
    await demo.locator("summary").click();
    await expect(demo.locator("details")).toContainText(text!);
  }
});

test("Horizon cycles through the real themes, swaps neighbors and enlarges the selection", async ({ page }) => {
  const loaded = new Set<string>();
  page.on("request", (req) => {
    const path = decodeURIComponent(new URL(req.url()).pathname);
    if (/^\/shots\/(inbox|palette)-.+-(light|dark)(@2x)?\.webp$/.test(path)) loaded.add(path);
  });
  await page.goto("/");
  const gallery = page.getByTestId("looks");
  expect(loaded.size).toBe(0);
  await expect(gallery.locator("img:not([loading=lazy])")).toHaveCount(0);
  await gallery.scrollIntoViewIfNeeded();
  const picks = gallery.locator("[data-theme-id]");
  const selected = gallery.locator("[aria-current=true]");
  await expect(picks).toHaveCount(24);
  await expect(gallery.locator("img:not([fetchpriority=low])")).toHaveCount(0);
  await expect(selected).toHaveAttribute("data-theme-id", "nord");
  await gallery.locator("[data-selected] img").evaluate((i: HTMLImageElement) => i.decode());
  const windows = gallery.locator(".theme-stage img");
  const assertSharp = async () => {
    const urls = await windows.evaluateAll(async (images: HTMLImageElement[]) => Promise.all(images.map(async (image) => {
      await image.decode();
      return new URL(image.currentSrc).pathname;
    })));
    expect(urls).toHaveLength(5);
    expect(urls.every(url => !url.endsWith("-preview.webp"))).toBe(true);
    return urls;
  };
  expect(loaded).toEqual(new Set(await assertSharp()));
  expect(loaded.size).toBe(5);
  await gallery.getByRole("button", { name: "Previous theme" }).click();
  await expect(selected).toHaveAttribute("data-theme-id", "luma-light");
  await gallery.getByRole("button", { name: "Next theme" }).click();
  await expect(selected).toHaveAttribute("data-theme-id", "nord");
  const right = gallery.locator('[data-offset="1"]');
  const side = (await right.boundingBox())!;
  await right.click({ position: { x: side.width - 14, y: side.height / 2 } });
  await expect(selected).toHaveAttribute("data-theme-id", "solarized-light");
  await gallery.locator('[data-theme-id="tokyo-night"]').click();
  await expect(gallery.locator(".theme-nav strong")).toHaveText("Tokyo Night");
  await assertSharp();
  await gallery.locator("[data-selected]").click();
  await expect(page.locator("dialog img")).toHaveAttribute("src", /palette-solarized-dark@2x.webp$/);
  await page.keyboard.press("Escape");
  await selected.press("ArrowRight");
  await expect(selected).toBeFocused();
  await expect(selected).toHaveAttribute("data-theme-id", "gruvbox-light");
  await selected.press("ArrowDown");
  await expect(selected).toHaveAttribute("data-theme-id", "github-light");
  await selected.press("End");
  await expect(selected).toHaveAttribute("data-theme-id", "luma-light");
  await selected.press("Home");
  await expect(selected).toHaveAttribute("data-theme-id", "nord");
});

test("the full-resolution neighbor moves to center, with no animation under reduced motion", async ({ browser }) => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, reducedMotion: "no-preference" });
  await page.goto("/");
  const gallery = page.getByTestId("looks");
  await gallery.scrollIntoViewIfNeeded();
  await gallery.locator(".theme-stage img").evaluateAll(images => Promise.all(images.map(image => (image as HTMLImageElement).decode())));
  const step = () => gallery.evaluate((el) => {
    const next = el.querySelector<HTMLImageElement>('[data-offset="1"] img')!;
    el.querySelector<HTMLButtonElement>('[data-step="1"]')!.click();
    const current = el.querySelector<HTMLImageElement>("[data-selected] img")!;
    return { moved: current === next, url: current.currentSrc, moving: current.parentElement!.getAnimations().length > 0 };
  });
  await expect(step()).resolves.toEqual({ moved: true, url: expect.stringMatching(/solarized-light@2x.webp$/), moving: true });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(step()).resolves.toMatchObject({ moved: true, moving: false });
  await page.close();
});

test("a late theme cannot replace a newer selection or change the current zoom target", async ({ page }) => {
  await page.goto("/");
  const gallery = page.getByTestId("looks");
  const center = gallery.locator("[data-selected]");
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/palette-monokai-dark.webp", async route => {
    await held;
    await route.continue();
  });
  const pending = page.waitForRequest("**/palette-monokai-dark.webp");
  await gallery.locator('[data-theme-id="monokai"]').click();
  await pending;
  await expect(center).toHaveAttribute("href", /palette-nord-dark@2x.webp$/);
  await expect(gallery.locator(".theme-nav strong")).toHaveText("Nord");
  await gallery.locator('[data-theme-id="solarized-light"]').click();
  const finished = page.waitForResponse("**/palette-monokai-dark.webp");
  release();
  await (await finished).finished();
  await expect(gallery.locator(".theme-nav strong")).toHaveText("Solarized Light");
  await expect(center).toHaveAttribute("href", /palette-solarized-light@2x.webp$/);
});

test("theme choices remain full-size links without script", async ({ browser }) => {
  const page = await browser.newPage({ javaScriptEnabled: false });
  await page.goto("/es/");
  const gallery = page.getByTestId("looks");
  await expect(gallery.locator("button:visible")).toHaveCount(0);
  await gallery.locator('[data-theme-id="monokai"]').click();
  await expect(page).toHaveURL(/palette-monokai-dark(@|%40)2x.webp$/);
  await page.close();
});

test("swiping the theme gallery switches the inbox without opening the lightbox", async ({ browser }) => {
  const page = await browser.newPage({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
  await page.goto("/es/");
  const gallery = page.getByTestId("looks");
  const stage = gallery.locator(".theme-stage");
  await stage.scrollIntoViewIfNeeded();
  const box = (await stage.boundingBox())!;
  const visible = stage.locator("img:visible");
  await expect(visible).toHaveCount(3);
  await visible.evaluateAll((imgs: HTMLImageElement[]) => Promise.all(imgs.map(img => img.decode())));
  const sources = await stage.locator("img").evaluateAll((imgs: HTMLImageElement[]) => imgs.map(img => !img.currentSrc || img.currentSrc.endsWith("-preview.webp")));
  expect(sources).toEqual([true, false, false, true, false]);
  const y = box.y + box.height / 2;
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 240, y }] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: 135, y }] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await expect(gallery.locator("[aria-current]")).toHaveAttribute("data-theme-id", "solarized-light");
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  await gallery.getByRole("button", { name: COPY.es.horizon.gallery.previous }).tap();
  await expect(gallery.locator("[aria-current]")).toHaveAttribute("data-theme-id", "nord");
  await page.close();
});

test("Horizon takes the full Inbox to three actions and holds the result until replay", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/");
  const hero = page.getByTestId("hero-shot");
  const video = hero.locator("video");
  await hero.scrollIntoViewIfNeeded();
  await expect(video).toBeVisible();
  await expect(video).toHaveAttribute("src", "/shots/flow-light.mp4?v=2");
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeGreaterThan(0);
  await page.locator("#pricing").evaluate((el) => el.scrollIntoView({ behavior: "instant" }));
  await expect(video).toHaveJSProperty("paused", true);
  await hero.scrollIntoViewIfNeeded();
  await expect(video).toHaveJSProperty("paused", false);
  await expect(video).toHaveJSProperty("ended", true, { timeout: 8000 });
  await expect(video).toBeVisible();
  await hero.locator("figcaption button").press("Enter");
  await expect(video).toHaveJSProperty("paused", false);
  const original = await video.elementHandle();
  await hero.locator("img:visible").click();
  const enlarged = page.locator("dialog video");
  await expect(enlarged).toBeVisible();
  await expect(enlarged).toHaveJSProperty("paused", false);
  expect(await enlarged.evaluate((v, node) => v === node, original)).toBe(true);
  await page.keyboard.press("Escape");
  await expect(video).toHaveJSProperty("paused", false);
  expect(await video.evaluate((v, node) => v === node, original)).toBe(true);
  await hero.locator('[data-show="dark"]').click();
  await expect(video).toHaveAttribute("src", "/shots/flow-dark.mp4?v=2");
  await expect(video).toBeVisible();
  await hero.locator("img:visible").click();
  await expect(page.locator("dialog video")).toHaveJSProperty("paused", false);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(page.locator("dialog")).toBeHidden();
  await expect(video).toHaveJSProperty("paused", true);
  await expect(video).toBeHidden();
  await expect(hero.locator("figcaption button")).toBeHidden();
});

test("Horizon requests one film at the resolution of the displayed Inbox", async ({ browser }) => {
  for (const [width, height, dpr, videoWidth] of [[1440, 900, 2, 3456], [1280, 720, 3, 3456], [1366, 768, 1, 1920], [390, 844, 3, 1440], [844, 390, 3, 3456]] as const) {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: dpr, reducedMotion: "no-preference" });
    const films = new Set<string>();
    page.on("request", request => {
      const path = new URL(request.url()).pathname;
      if (path.endsWith(".mp4")) films.add(path);
    });
    await page.goto("/");
    const hero = page.getByTestId("hero-shot");
    if (height < 600) await hero.scrollIntoViewIfNeeded();
    if (width === 390) {
      await expect(page.locator(".horizon-actions a").first()).toHaveAccessibleName(COPY.en.horizon.desktop);
      await expect(hero.locator("video")).toHaveAttribute("src", "/shots/flow-light-phone.mp4?v=2");
    }
    const video = hero.locator("video");
    await expect(video).toBeVisible();
    await expect(video).toHaveJSProperty("videoWidth", videoWidth);
    expect(videoWidth).toBeGreaterThanOrEqual((await video.boundingBox())!.width * dpr);
    expect(films.size).toBe(1);
    await page.close();
  }
});

test("the phone film clears the subject before the action appears", async ({ page, request }) => {
  // Seek the delivered file in isolation. The Worker can return a full file for range requests.
  const file = await request.get("/shots/flow-light-phone.mp4?v=2");
  expect(file.ok()).toBe(true);
  // At the handoff, Marta's row has cleared the old subject but hasn't drawn the new action.
  const contrast = await page.evaluate(async data => {
    const v = document.createElement("video");
    v.src = "data:video/mp4;base64," + data;
    await new Promise<void>((resolve, reject) => {
      v.onerror = () => reject(v.error?.message);
      v.addEventListener("seeked", () => resolve(), { once: true });
      v.currentTime = 3.444;
    });
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(v, 300, 498, 300, 90, 0, 0, 300, 90);
    const pixels = ctx.getImageData(0, 0, 300, 90).data;
    let darkest = 255;
    for (let i = 0; i < pixels.length; i += 4) darkest = Math.min(darkest, pixels[i]!);
    return 255 - darkest;
  }, (await file.body()).toString("base64"));
  expect(contrast).toBeLessThan(16);
});

test("the hero reframes on rotation and keeps that framing on replay", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/");
  const hero = page.getByTestId("hero-shot");
  const video = hero.locator("video");
  await expect(video).toBeVisible();
  await page.setViewportSize({ width: 844, height: 390 });
  await hero.scrollIntoViewIfNeeded();
  await hero.locator("figcaption button").click();
  await expect(video).toHaveAttribute("src", "/shots/flow-light.mp4?v=2");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(video).toHaveAttribute("src", "/shots/flow-light-phone.mp4?v=2");
});

test("reduced motion keeps Horizon’s Inbox still and zoomable with no video request", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const requests: string[] = [];
  page.on("request", r => { if (new URL(r.url()).pathname.endsWith(".mp4")) requests.push(r.url()); });
  await page.goto("/es/");
  const hero = page.getByTestId("hero-shot");
  await hero.scrollIntoViewIfNeeded();
  await hero.getByAltText(COPY.es.alt.flow).filter({ visible: true }).click();
  await expect(page.locator("dialog img")).toHaveAttribute("src", /flow-light@3x.webp\?v=3$/);
  expect(requests).toEqual([]);
});

test("Horizon pairs each sent line with its own reminder and keeps the tools clear", async ({ page }) => {
  for (const [path, lang, width] of [["/", "en", 1440], ["/es/", "es", 901], ["/es/", "es", 320]] as const) {
    await page.setViewportSize({ width, height: 960 });
    await page.goto(path);
    const examples = page.locator(".followup-example");
    await expect(examples).toHaveCount(2);
    await page.evaluate(() => document.fonts.ready);
    for (const name of ["ai-promise", "ai-followups"] as const) {
      const example = examples.filter({ has: page.locator(`img[src*="${name}-"]`) });
      const text = COPY[lang].horizon.followups[name];
      await expect(example.locator("mark")).toHaveText(text.highlight);
      await expect(example.locator("blockquote")).toHaveText(text.lead + text.highlight + text.end);
      if (width > 900) {
        const image = example.locator("img:visible");
        await image.hover();
        const box = (await image.boundingBox())!;
        expect((await example.locator(".site-shot-tools").boundingBox())!.y).toBeGreaterThan(box.y + box.height);
      }
    }
    const [first, second] = await examples.locator("img:visible").evaluateAll(images => images.map(img => img.getBoundingClientRect().top));
    if (width > 900) expect(first).toEqual(second);
    else expect(second).toBeGreaterThan(first!);
  }
});

test("the served film supports byte ranges and seeking", async ({ request, page }) => {
  const url = "/shots/flow-light.mp4?v=2";
  const chunk = await request.get(url, { headers: { range: "bytes=4-7" } });
  expect(chunk.status()).toBe(206);
  expect(chunk.headers()["content-range"]).toMatch(/^bytes 4-7\/\d+$/);
  expect((await chunk.body()).toString()).toBe("ftyp");
  await page.goto("/");
  await page.getByTestId("hero-shot").scrollIntoViewIfNeeded();
  const player = page.locator('[data-recording="flow"] video');
  await expect(player).toBeVisible();
  await player.evaluate((v: HTMLVideoElement) => {
    v.pause();
    v.currentTime = 3;
  });
  await expect(player).toHaveJSProperty("seeking", false);
  await expect(player).toHaveJSProperty("currentTime", 3);
});

test("the social preview loads at its advertised dimensions", async ({ page }) => {
  await page.goto("/");
  const url = new URL((await page.locator('meta[property="og:image"]').getAttribute("content"))!);
  const response = await page.goto(url.pathname);
  expect(response?.status()).toBe(200);
  expect(response?.headers()["content-type"]).toContain("image/jpeg");
  const jpeg = await response!.body();
  expect(jpeg.length).toBeLessThan(200_000);
  expect(jpeg.equals(readFileSync(new URL("../public/shots/terno-inbox.jpg", import.meta.url)))).toBe(true);
  expect(await page.locator("img").evaluate((img: HTMLImageElement) => [img.naturalWidth, img.naturalHeight])).toEqual([1200, 630]);
});

test("plan 503: the live site runs Cloudflare Web Analytics within its own policy; nowhere else asks for it", async ({ page, baseURL }) => {
  const errors: string[] = [];
  const reports: string[] = [];
  let beacons = 0;
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  // this build, as terno.app serves it: its address and its policy
  await page.route("https://terno.app/**", async (route) => {
    const url = new URL(route.request().url());
    const response = await route.fetch({ url: `${baseURL}${url.pathname}${url.search}` });
    await route.fulfill({ response, headers: { ...response.headers(), "content-security-policy": csp(url.hostname) } });
  });
  // a stand-in for Cloudflare's script: it finds its token and reports as the real one does
  await page.route(BEACON_SCRIPT, (route) => {
    beacons++;
    return route.fulfill({
      contentType: "text/javascript",
      headers: { "access-control-allow-origin": "*" },
      body: `const { token } = JSON.parse(document.querySelector("script[data-cf-beacon]").dataset.cfBeacon); fetch("${BEACON_REPORTS}/cdn-cgi/rum", { method: "POST", body: token });`,
    });
  });
  await page.route(`${BEACON_REPORTS}/**`, (route) => {
    reports.push(route.request().postData() ?? "");
    return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*" } });
  });
  await page.goto("https://terno.app/privacy/");
  await expect.poll(() => reports).toEqual([WEB_ANALYTICS_TOKEN]);
  await expect(page.locator("script[data-cf-beacon]")).toHaveCount(1);

  // the tag itself: this host's policy would refuse the script before any request showed
  await page.goto("/privacy/", { waitUntil: "networkidle" });
  await expect(page.locator("script[data-cf-beacon]")).toHaveCount(0);
  expect(beacons).toBe(1);
  expect(errors).toEqual([]);
});
