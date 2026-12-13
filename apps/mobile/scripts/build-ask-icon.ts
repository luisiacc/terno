// `pnpm --filter @terno/mobile ask-icon` (plan 431): the Ask tab's images, drawn from src/lib/ask-icon.ts in Chromium
// at each scale, black on transparent (the tab bar tints a template image). The shape's hash goes beside them, which
// build-ask-icon.test.ts checks, so an edited shape without a redraw fails.
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "@playwright/test";
import { ASK_ICON, ASK_ICON_PNGS, askIconSvg } from "../src/lib/ask-icon";

const out = join(import.meta.dirname, "../assets/icons");

async function main() {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ deviceScaleFactor: 1 });
    for (const [file, size] of Object.entries(ASK_ICON_PNGS)) {
      await page.setViewportSize({ width: size, height: size });
      await page.setContent(`<!doctype html><style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${askIconSvg("#000")}`);
      writeFileSync(join(out, file), await page.screenshot({ omitBackground: true, type: "png", clip: { x: 0, y: 0, width: size, height: size } }));
      console.log(`wrote assets/icons/${file}`);
    }
  } finally {
    await browser.close();
  }
  writeFileSync(join(out, "ask.shape.sha256"), `${createHash("sha256").update(JSON.stringify(ASK_ICON)).digest("hex")}\n`);
  console.log("wrote assets/icons/ask.shape.sha256");
}

void main();
