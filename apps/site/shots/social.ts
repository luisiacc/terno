/** Plan 416. Keep the headline clear of the title X adds at the bottom left. */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { chromium } from "@playwright/test";
import { en } from "../src/copy/en";

const asset = (path: string, mime: string) => `data:${mime};base64,${readFileSync(path).toString("base64")}`;
const font = asset("node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2", "font/woff2");
const logo = asset("public/favicon.svg", "image/svg+xml");
const inbox = asset("public/shots/inbox-light@2x.webp", "image/webp");
const darkInbox = asset("public/shots/inbox-dark@2x.webp", "image/webp");

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
  await page.setContent(`<!doctype html><style>
    @font-face { font-family: Geist; src: url(${font}); font-weight: 100 900 }
    body { height: 100vh; margin: 0; overflow: hidden; color: white; background: linear-gradient(130deg,#0c2b63,#307df5 65%,#abdfff) }
    .light, .dark { position: absolute; border-radius: 24px; transform: rotate(-12deg); box-shadow: 0 25px 70px #071c4c42, 0 2px 6px #08193224 }
    .light { left: 675px; top: -110px; width: 1330px }
    .dark { left: 578px; top: 218px; width: 1440px }
    header { position: absolute; left: 71px; top: 81px; display: flex; align-items: center;
      gap: 14px; font: 650 66px/1 Geist; letter-spacing: -.065em }
    h1 { position: absolute; left: 69px; top: 211px; margin: 0; white-space: pre;
      font: 580 76px/1.06 Geist; letter-spacing: -.06em }
  </style>
  <img class="light" src="${inbox}">
  <img class="dark" src="${darkInbox}">
  <header><img width="66" src="${logo}">Terno</header>
  <h1></h1>`);
  await page.locator("h1").evaluate((el, text) => { el.textContent = text; }, en.meta.socialHeadline);
  await page.evaluate(() => document.fonts.ready);
  execFileSync("magick", ["png:-", "-sampling-factor", "4:4:4", "-quality", "93", "public/shots/terno-inbox.jpg"], { input: await page.screenshot() });
} finally {
  await browser.close();
}
