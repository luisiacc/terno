// Renders each proposal's flow in light and dark: node docs/design/mobile/explore/compose-ai/render.mjs <who> [file-prefix…]
// → <who>/shots/<file>-<mode>.png (the whole .flow: every phone of the proposal side by side, with captions)
import { createRequire } from "node:module";
import { mkdirSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
const here = dirname(fileURLToPath(import.meta.url));
const { chromium } = createRequire(join(here, "../../../../../apps/web/package.json"))("@playwright/test");
const [who, ...only] = process.argv.slice(2);
const dir = join(here, who);
const out = join(dir, "shots");
mkdirSync(out, { recursive: true });
const files = readdirSync(dir).filter((f) => f.endsWith(".html") && (!only.length || only.some((o) => f.startsWith(o))));
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1800, height: 1000 }, deviceScaleFactor: 2 });
for (const file of files) for (const mode of ["light", "dark"]) {
  await page.goto(pathToFileURL(join(dir, file)).href + `?mode=${mode}`);
  await page.evaluate(() => document.fonts.ready);
  await page.locator(".flow").first().screenshot({ path: join(out, `${file.replace(".html", "")}-${mode}.png`) });
}
await browser.close();
console.log(`${files.length * 2} shots in ${out}`);
