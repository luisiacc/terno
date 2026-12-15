// Renders each Christmas palette proposal on the Atelier split view, light and dark, and checks it against the app's own
// contrast rules (the ones every built-in palette passes in contrast.test.ts).
//   pnpm exec tsx docs/design/desktop/explore/christmas/render.mts <who> [file-prefix…]
// <who>/NN-name.json → <who>/NN-name.html, <who>/shots/NN-name-{light,dark}.png, and <who>/checks.md (every failing pair).
// A proposal: { "name", "idea", "light": { "tokens": {22 base tokens}, "cats": [8], "overrides"?: {}, "extra"?: {} }, "dark": { … },
//   "decor"?: { "css", "html" } }. `extra` are tokens the app doesn't have yet (sidebar-muted, sidebar-count): a sidebar
//   with its own ground. With sidebar-muted set, the sidebar is checked with its own inks instead of the page's.
import { createRequire } from "node:module";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { derive, type ThemeInput } from "../../../../../packages/ui/src/themes/registry.ts";
import { contrastFailures, CONTRAST_PAIRS, STAR_ON_ROWS, switchPairs, type ContrastPair } from "../../../../../packages/ui/src/themes/contrast.ts";

const here = dirname(fileURLToPath(import.meta.url));
const { chromium } = createRequire(join(here, "../../../../../apps/web/package.json"))("@playwright/test");
const [who, ...only] = process.argv.slice(2);
if (!who) throw new Error("usage: render.mts <who> [file-prefix…]");
const dir = join(here, who);
const out = join(dir, "shots");
mkdirSync(out, { recursive: true });
const template = readFileSync(join(here, "template.html"), "utf8");
const files = readdirSync(dir).filter((f) => f.endsWith(".json") && (!only.length || only.some((o) => f.startsWith(o)))).sort();
const report: string[] = [`# ${who}: contrast checks\n`, "Every pair the app holds its built-in palettes to (text 4.5:1, UI 3:1), on the derived tokens.\n"];
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
for (const file of files) {
  const proposal = JSON.parse(readFileSync(join(dir, file), "utf8"));
  const palette: Record<string, unknown> = { name: proposal.name, idea: proposal.idea, decor: proposal.decor };
  report.push(`## ${file}: ${proposal.name}\n`);
  for (const mode of ["light", "dark"] as const) {
    const input = proposal[mode] as Pick<ThemeInput, "tokens" | "cats" | "overrides">;
    const tokens = derive({ mode, ...input });
    const extra: Record<string, string> = proposal[mode].extra ?? {};
    let pairs: ContrastPair[] = [...CONTRAST_PAIRS, ...switchPairs(mode), ...STAR_ON_ROWS];
    // a sidebar with its own ground is checked with its own inks: sidebar-muted for the page's quiet ink, sidebar-count for the
    // unread ink, sidebar-ring (an override) for the focus ring, on the sidebar, its selection and its hover
    if (extra["sidebar-muted"]) {
      const swap: Record<string, string> = { foreground: "sidebar-foreground", "muted-foreground": "sidebar-muted", "unread-ink": "sidebar-count", ring: "sidebar-ring" };
      const side = ["sidebar", "sidebar-accent", "sidebar-hover"];
      pairs = pairs.map((q) => (side.includes(q.bg) && swap[q.fg] ? ({ ...q, fg: swap[q.fg] } as unknown as ContrastPair) : q));
      if (!extra["sidebar-count"]) pairs = pairs.filter((q) => q.fg !== "sidebar-count");
      for (const bg of ["sidebar", "sidebar-accent"]) pairs.push({ fg: "sidebar-muted", bg, min: 4.5 } as unknown as ContrastPair);
      pairs = pairs.filter((q, i) => pairs.findIndex((r) => r.fg === q.fg && r.bg === q.bg && r.overToken === q.overToken && r.min === q.min) === i);
    }
    const failures = contrastFailures({ tokens: { ...tokens, ...extra } as typeof tokens }, pairs);
    palette[mode] = { tokens, extra };
    report.push(failures.length ? `- ${mode}: ${failures.length} failing\n${failures.map((f) => `  - ${f.pair} = ${f.ratio} (needs ${f.min})`).join("\n")}` : `- ${mode}: AA, every pair`);
  }
  report.push("");
  const html = join(dir, file.replace(".json", ".html"));
  writeFileSync(html, template.replace("/*TOKENS*/", `window.PALETTE = ${JSON.stringify(palette)};`));
  for (const mode of ["light", "dark"]) {
    await page.goto(pathToFileURL(html).href + `?mode=${mode}`);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: join(out, `${file.replace(".json", "")}-${mode}.png`) });
  }
}
await browser.close();
writeFileSync(join(dir, "checks.md"), report.join("\n"));
console.log(report.join("\n"));
console.log(`${files.length * 2} shots in ${out}`);
