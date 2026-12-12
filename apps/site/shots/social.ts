/** Plan 415. Keep the brand above the inbox, clear of the title X adds at the bottom left. */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { chromium } from "@playwright/test";

const asset = (path: string, mime: string) => `data:${mime};base64,${readFileSync(path).toString("base64")}`;
const font = asset("node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2", "font/woff2");
const logo = asset("public/favicon.svg", "image/svg+xml");
const inbox = asset("public/shots/inbox-light@2x.webp", "image/webp");
const waves = Array.from({ length: 7 }, (_, i) => `<div style="left:${-430 + i * 145}px;top:${290 + i * 42}px;
  transform:rotate(${-12 - i * 3}deg);background:linear-gradient(160deg,hsl(215 100% ${87 - i * 7}%),hsl(221 91% ${65 - i * 6}%) 55%)"></div>`);

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
  await page.setContent(`<!doctype html><style>
    @font-face { font-family: Geist; src: url(${font}); font-weight: 100 900 }
    body { height: 100vh; margin: 0; overflow: hidden; background: linear-gradient(170deg,#fcfdff,#d4eaff 44%,#85b8ff 80%) }
    div { position: absolute; width: 1900px; height: 900px; border-radius: 50%;
      box-shadow: inset 0 2px 2px #ffffff77, 0 -18px 60px #1465d31a }
    header { position: absolute; top: 75px; width: 100%; display: flex; justify-content: center; align-items: center;
      gap: 24px; font: 650 116px/1 Geist; letter-spacing: -.065em; color: #101c34 }
    main { position: absolute; top: 256px; left: 92px; width: 1016px; overflow: hidden; border-radius: 24px;
      box-shadow: 0 25px 70px #071c4c42, 0 2px 6px #08193224 }
  </style>${waves.join("")}
  <header><img width="116" src="${logo}">Terno</header>
  <main><img width="2445" src="${inbox}"></main>`);
  await page.evaluate(() => document.fonts.ready);
  execFileSync("magick", ["png:-", "-sampling-factor", "4:4:4", "-quality", "93", "public/shots/terno-inbox.jpg"], { input: await page.screenshot() });
} finally {
  await browser.close();
}
