// Renders every mockup in light and dark: node docs/design/mobile/render.mjs <round> [screen…]
import { createRequire } from "node:module";
import { mkdirSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const { chromium } = createRequire(join(here, "../../../apps/web/package.json"))("@playwright/test");
const [round = "draft", ...only] = process.argv.slice(2);
const out = join(here, "shots", round);
mkdirSync(out, { recursive: true });
const screens = readdirSync(join(here, "screens")).filter((f) => f.endsWith(".html") && (!only.length || only.some((o) => f.startsWith(o))));
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 393, height: 852 }, deviceScaleFactor: 2 });
for (const file of screens) {
  for (const mode of ["light", "dark"]) {
    const url = pathToFileURL(join(here, "screens", file)).href + `?mode=${mode}`;
    await page.goto(url);
    await page.evaluate(() => document.fonts.ready);
    const phone = page.locator(".phone").first();
    await phone.screenshot({ path: join(out, `${file.replace(".html", "")}-${mode}.png`) });
  }
}
await browser.close();
console.log(`${screens.length * 2} shots in ${out}`);
