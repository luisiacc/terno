import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { READER_CSP, READER_CSS, READER_FULL_CSS, READER_SCRIPT } from "../src/host/reader-bundle";
import { buildReader } from "./build-reader";

describe("plan 377 step 3: the phone's mail page", () => {
  it("ships the code as it is (else: pnpm --filter @terno/mobile reader)", async () => {
    const fresh = await buildReader();
    expect(READER_SCRIPT === fresh.script).toBe(true);
    expect(READER_CSP).toEqual(fresh.csp);
    expect(READER_CSS).toBe(fresh.css);
    expect(READER_FULL_CSS).toBe(fresh.fullCss);
    // mail runs no script: the shell's policy names none
    expect(READER_CSP.blocked).not.toMatch(/script-src/);
    expect(READER_CSP.blocked).toMatch(/default-src 'none'/);
    // the reader and DOMPurify, never @terno/core's index (zod, every locale: it was 1.2 MB)
    expect(fresh.script.length).toBeLessThan(150 * 1024);
  });

  it("the app's own code never imports the DOM package (Neon's review, 1): only the page does", () => {
    const src = resolve(__dirname, "../src");
    const files = readdirSync(src, { recursive: true, encoding: "utf8" }).filter((f) => /\.tsx?$/.test(f));
    const importing = files.filter((f) => /from ["']@terno\/reader|from ["']dompurify/.test(readFileSync(join(src, f), "utf8")));
    expect(importing).toEqual([]);
  });
});
