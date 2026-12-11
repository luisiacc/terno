import assert from "node:assert/strict";
import { chromium } from "@playwright/test";
import { AxeBuilder } from "@axe-core/playwright";
import { concepts } from "./copy";

const baseURL = process.argv[2]!;
assert.match(baseURL, /^http:\/\/127\.0\.0\.1:\d+$/);
const browser = await chromium.launch();
const failures: string[] = [];
try {
  for (const [width,height] of [[1440,900],[390,844],[320,680]] as const) {
    const page = await browser.newPage({ baseURL, viewport: {width,height}, reducedMotion:"reduce", colorScheme: width === 390 ? "dark" : "light" });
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
      if (process.env.SHOTS && lang === "en") {
        await page.screenshot({path:`${process.env.SHOTS}/${id}-${width}.jpg`,quality:91});
        await page.screenshot({path:`${process.env.SHOTS}/${id}-${width}-full.jpg`,quality:85,fullPage:true});
      }
      const issues = await page.evaluate(() => [...document.querySelectorAll("main, header, footer, .intro, .chooser, h1, h2, section, .story > div")].filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.className || el.tagName));
      if (issues.length) failures.push(path + width + " overflow " + issues);
      assert.equal(await page.locator(".chooser [aria-current]").getAttribute("href"), path);
      assert.equal(await page.locator("footer a").last().getAttribute("href"), path.replace(lang === "en" ? "/en/" : "/es/",lang === "en" ? "/es/" : "/en/"));
      assert.equal(await page.locator(".chooser a[href^='/concepts/" + lang + "/']").count(),5);
      await page.keyboard.press("Tab");
      assert.ok(await page.locator(".site-skip:focus").count());
      await page.locator(".actions a").first().click();
      assert.ok(page.url().endsWith("#download"));
      await page.locator("#faq summary").first().click();
      assert.ok(await page.locator("#faq details[open]").count());
      if (width !== 320 && lang === "en") {
        const { violations } = await new AxeBuilder({page}).withTags(["wcag2a","wcag2aa","wcag21aa"]).analyze();
        for (const v of violations) failures.push(path + width + " " + v.id + " " + v.nodes.map(n=>n.target).slice(0,6).join(",") + " " + v.nodes[0]?.failureSummary);
      }
      console.log(width, path);
    }
    await page.close();
  }
} finally {
  await browser.close();
}
assert.deepEqual(failures,[]);
