// Contact sheet of a round: node docs/design/mobile/sheet.mjs <round> <mode> [prefix…] → shots/<round>/sheet-<mode>.png
import { createRequire } from "node:module";
import { readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
const here = dirname(fileURLToPath(import.meta.url));
const { chromium } = createRequire(join(here, "../../../apps/web/package.json"))("@playwright/test");
const [round, mode = "light", ...only] = process.argv.slice(2);
const dir = join(here, "shots", round);
const files = readdirSync(dir).filter((f) => f.endsWith(`-${mode}.png`) && !f.startsWith("sheet") && (!only.length || only.some((o) => f.startsWith(o))));
const html = `<body style="margin:0;background:#888;display:grid;grid-template-columns:repeat(5,393px);gap:12px;padding:12px">${files.map((f) => `<img src="${pathToFileURL(join(dir, f)).href}" style="width:393px">`).join("")}</body>`;
const tmp = join(dir, `sheet-${mode}.html`); writeFileSync(tmp, html);
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 5 * 405 + 12, height: 800 }, deviceScaleFactor: 1 });
await p.goto(pathToFileURL(tmp).href); await p.waitForLoadState("load");
await p.screenshot({ path: join(dir, `sheet-${mode}${only.length ? "-" + only.join("") : ""}.png`), fullPage: true }); await b.close();
