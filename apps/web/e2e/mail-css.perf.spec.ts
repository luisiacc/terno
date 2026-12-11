import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { expect, test } from "@playwright/test";

type MailCss = typeof import("../../../packages/reader/src/mail-css");

/**
 * Plan 315: a mail's stylesheet's paint is written onto its elements (and its layout handed back as a sheet) on the main thread when it opens, once (memoized with the
 * sanitized mail). In Chromium: a newsletter with a template's sheet costs a few ms, and a very large one with a large
 * sheet stays inside a slow frame.
 */
test("applying a mail's stylesheet: a newsletter ≤ 10 ms, 20,000 elements under 600 rules ≤ 120 ms, 20,000 elements each reached by many rules ≤ 150 ms (median of 5)", async ({ page }) => {
  const bundle = await build({ configFile: false, logLevel: "error", define: { "process.env.NODE_ENV": '"production"' }, build: { write: false, lib: { entry: fileURLToPath(new URL("../../../packages/reader/src/mail-css.ts", import.meta.url)), name: "TernoMailCss", formats: ["iife"] } } });
  const output = Array.isArray(bundle) ? bundle[0]!.output : "output" in bundle ? bundle.output : [];
  const code = output.find((chunk) => chunk.type === "chunk")!;
  if (code.type !== "chunk") throw new Error("Missing browser bundle");
  const server = createServer((req, res) => {
    if (req.url === "/") return void res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end('<!doctype html><meta charset="utf-8"><body><script src="/mail-css.js"></script>');
    if (req.url === "/mail-css.js") return void res.writeHead(200, { "content-type": "text/javascript; charset=utf-8" }).end(code.code);
    res.writeHead(404).end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    await page.goto(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    const time = (rows: number, extraRules: number, dense = 0) =>
      page.evaluate(({ rows, extraRules, dense }) => {
        const { applyMailStyles } = (window as unknown as { TernoMailCss: MailCss }).TernoMailCss;
        // a template's sheet: resets, a universal rule, classes, descendant selectors, a phone layout, rules matching nothing
        const sheet = `*{-webkit-text-size-adjust:none} body,table,td,a{-ms-text-size-adjust:100%} table,td{border-collapse:collapse} img{border:0;outline:none}
          .wrapper{background:#f4f4f4;width:100%} .card{background:#ffffff;width:600px} .card td.cell{padding:8px 16px;font:14px/1.5 Helvetica,Arial,sans-serif;color:#222}
          .card td.cell a{color:#1d5bb0;text-decoration:none} .btn{background:#ec008c;color:#fff!important;border-radius:4px;padding:6px 12px} .hide{display:none;max-height:0}
          ${Array.from({ length: extraRules }, (_, i) => `.unused-${i} td.x${i} > a{color:#${(i * 4099).toString(16).slice(-6).padStart(6, "0")}}`).join(" ")}
          ${Array.from({ length: dense }, (_, i) => `table td.cell${i % 2 ? "" : ":not(.none)"}${" ".repeat(i % 3)}{color:#${(i * 911).toString(16).slice(-6).padStart(6, "0")};border-top-color:#eee}`).join(" ")}
          @media only screen and (max-width:600px){.card{width:100%!important} .cell{display:block!important;width:100%!important} .hide-mobile{display:none!important}}`;
        const row = (i: number) => `<tr><td class="cell">Item ${i}: a line of the newsletter with <a href="https://x.test/${i}">a link</a> and <b>bold words</b> <span class="btn">Buy</span><img width="24" height="24" alt="" src="data:,"></td></tr>`;
        const html = `<style>${sheet}</style><table class="wrapper"><tr><td><span class="hide">Preview</span><table class="card">${Array.from({ length: rows }, (_, i) => row(i)).join("")}</table></td></tr></table>`;
        const runs: number[] = [];
        let elements = 0;
        let applied = false;
        for (let k = 0; k < 5; k++) {
          const body = new DOMParser().parseFromString(`<!doctype html><body>${html}`, "text/html").body;
          elements = body.getElementsByTagName("*").length;
          const start = performance.now();
          const { css } = applyMailStyles(body);
          runs.push(performance.now() - start);
          applied = body.querySelector<HTMLElement>(".btn")!.style.backgroundColor === "rgb(236, 0, 140)" && css.includes("display:none");
        }
        runs.sort((a, b) => a - b);
        return { median: runs[2]!, elements, applied };
      }, { rows, extraRules, dense });
    const newsletter = await time(200, 150);
    expect(newsletter.applied).toBe(true);
    expect(newsletter.elements).toBeGreaterThan(1000);
    expect(newsletter.median, `newsletter (${newsletter.elements} elements)`).toBeLessThanOrEqual(10);
    const large = await time(4000, 600);
    expect(large.applied).toBe(true);
    expect(large.elements).toBeGreaterThan(20_000);
    expect(large.median, `large (${large.elements} elements)`).toBeLessThanOrEqual(120);
    // every cell reached by 40 paint rules (Codex review: overlapping rules on a large table)
    const dense = await time(4000, 0, 40);
    expect(dense.applied).toBe(true);
    expect(dense.median, `dense (${dense.elements} elements)`).toBeLessThanOrEqual(150);
  } finally {
    server.close();
  }
});
