import assert from "node:assert/strict";
import { chromium } from "@playwright/test";
import { AxeBuilder } from "@axe-core/playwright";
import { concepts } from "./copy";

const baseURL = process.argv[2]!;
assert.match(baseURL, /^http:\/\/127\.0\.0\.1:\d+$/);
const browser = await chromium.launch();
const failures: string[] = [];
try {
  for (const [width,height,colorScheme] of [[1440,900,"light"],[390,844,"dark"],[320,680,"light"],[1440,900,"dark"],[390,844,"light"]] as const) {
    const context = await browser.newContext({ baseURL, viewport: {width,height}, reducedMotion:"reduce", colorScheme });
    const page = await context.newPage();
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", { value: {
        async writeText(value: string) { document.documentElement.dataset.copiedUrl = value; },
      } });
    });
    page.on("pageerror", error => failures.push(error.message));
    page.on("response", r => { if (r.status() >= 400) failures.push(r.url()); });
    for (const lang of ["en","es"]) for (const variant of concepts) {
      const id = variant.toLowerCase();
      const path = `/concepts/${lang}/${id}/`;
      const response = await page.goto(path);
      assert.equal(response?.status(),200);
      await page.locator("html.js").waitFor();
      await page.evaluate(async () => {
        await document.fonts.ready;
        await Promise.all([...document.images].filter(img => img.offsetWidth).map(img => {
          img.loading = "eager";
          return img.decode();
        }));
      });
      await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      if (process.env.SHOTS && lang === "en" && colorScheme === (width === 390 ? "dark" : "light")) {
        await page.screenshot({path:`${process.env.SHOTS}/${id}-${width}.jpg`,quality:94, style:".chooser { visibility: hidden }"});
        await page.screenshot({path:`${process.env.SHOTS}/${id}-${width}-full.jpg`,quality:89, style:".chooser { visibility: hidden }",fullPage:true});
      }
      const issues = await page.evaluate(() => [...document.querySelectorAll("header, footer, .intro, .chooser, h1, h2, section:not(.opening), .story > div")].filter(el => el.scrollWidth > el.clientWidth + 1 || el.getBoundingClientRect().right > innerWidth || el.getBoundingClientRect().left < 0).map(el => el.className || el.tagName));
      if (issues.length) failures.push(path + width + " overflow " + issues);
      assert.equal(await page.locator(".chooser [aria-current]").getAttribute("href"), path);
      assert.equal(await page.locator("footer a").last().getAttribute("href"), path.replace(lang === "en" ? "/en/" : "/es/",lang === "en" ? "/es/" : "/en/"));
      assert.equal(await page.locator(".chooser a[href^='/concepts/" + lang + "/']").count(),5);
      await page.keyboard.press("Tab");
      assert.ok(await page.locator(".site-skip:focus").count());
      await page.locator(".actions a").first().click();
      assert.ok(page.url().endsWith("#download"));
      if (width < 640) {
        await page.locator("#download [data-copy]").click();
        assert.equal(await page.locator("html").getAttribute("data-copied-url"), "https://terno.app/" + (lang === "es" ? "es/" : ""));
      } else {
        for (const link of await page.locator('#download a[href^="/download/"]:not([href$="/"])').all()) {
          const href = (await link.getAttribute("href"))!;
          const redirect = await context.request.get(href, { maxRedirects: 0 });
          assert.equal(redirect.status(), 302);
          assert.equal(redirect.headers().location, "https://terno.app" + href);
        }
      }
      await page.locator("#faq summary").first().click();
      assert.ok(await page.locator("#faq details[open]").count());
      if (width !== 320 && lang === "en") {
        const { violations } = await new AxeBuilder({page}).withTags(["wcag2a","wcag2aa","wcag21aa"]).analyze();
        for (const v of violations) failures.push(path + width + " " + v.id + " " + v.nodes.map(n=>n.target).slice(0,6).join(",") + " " + v.nodes[0]?.failureSummary);
      }
      const shot = page.locator("#features [data-shot]").first();
      const mode = variant === "Signal" ? "dark" : "light";
      assert.equal(await shot.locator('button[aria-pressed=true]').getAttribute("data-show"), mode);
      const next = mode === "dark" ? "light" : "dark";
      await shot.locator('button[data-show=' + next + ']').press("Enter");
      assert.ok(await shot.locator('img[data-mode=' + next + ']').isVisible());
      await shot.locator("[data-zoom]").press("Enter");
      assert.ok(await page.locator("dialog[open]").isVisible());
      await page.keyboard.press("Escape");
      await page.locator("dialog").waitFor({state:"hidden"});
      const other = await page.locator("footer a").last().getAttribute("href");
      await page.locator("footer a").last().click();
      await page.waitForURL(baseURL + other);
      const switcher = page.locator(".chooser a:not([aria-current])").first();
      const destination = await switcher.getAttribute("href");
      await switcher.click();
      await page.waitForURL(baseURL + destination);
      console.log(width, colorScheme, path);
    }
    await context.close();
  }
} finally {
  await browser.close();
}
assert.deepEqual(failures,[]);
