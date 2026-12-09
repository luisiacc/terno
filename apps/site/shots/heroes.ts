/**
 * `pnpm --filter @terno/site heroes`: the composed pictures in brand/heroes/ (the README's hero and the others kept for
 * later), each an HTML page laid out from the site's own shots in public/shots/. Rendered at 2× with a transparent
 * outside (their rounded corners sit on GitHub's light and dark pages alike) and encoded like the shots. Run it after
 * `pnpm shots` so they show the app as it is; `--only=<folder,…>` renders a few. Nothing is fetched: the pages are local.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "@playwright/test";

const heroes = join(import.meta.dirname, "../../../brand/heroes");
const only = process.argv.find((a) => a.startsWith("--only="))?.slice(7).split(",");
const names = readdirSync(heroes, { withFileTypes: true })
  .filter((d) => d.isDirectory() && (!only || only.includes(d.name)))
  .map((d) => d.name)
  .sort();
if (only && names.length !== only.length) throw new Error(`no such hero: ${only.filter((n) => !names.includes(n)).join(", ")}`);

const raw = mkdtempSync(join(tmpdir(), "terno-heroes-"));
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 2 });
  // only the page and its shots: a page that reaches past the machine is a mistake, never a picture
  await page.route(/^(?!file:|data:)/, (r) => r.abort());
  for (const name of names) {
    await page.goto(pathToFileURL(join(heroes, name, "index.html")).href);
    await page.waitForLoadState("networkidle");
    await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.all([...document.images].map((i) => i.decode().catch(() => {})));
    });
    const png = join(raw, `${name}.png`);
    await page.locator("#canvas").screenshot({ path: png, omitBackground: true, animations: "disabled" });
    // sharp_yuv keeps hairlines and colored text from bleeding, as in the shots
    execFileSync("cwebp", ["-quiet", "-q", "92", "-m", "6", "-sharp_yuv", png, "-o", join(heroes, name, "hero@2x.webp")]);
    console.log(`brand/heroes/${name}/hero@2x.webp`);
  }
} finally {
  await browser.close();
  rmSync(raw, { recursive: true, force: true });
}
