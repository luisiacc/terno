/// <reference types="node" />
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { generateThemesCss } from "./generate";
import { THEMES } from "./registry";

const file = join(import.meta.dirname, "../styles/themes.generated.css");

describe("generated theme CSS", () => {
  it("is up to date with the registry (run `pnpm --filter @terno/ui gen:themes`)", () => {
    expect(readFileSync(file, "utf8")).toBe(generateThemesCss());
  });

  it("has one block per theme and :root falls back to the default design's palette (Lumen)", () => {
    const css = generateThemesCss();
    for (const t of THEMES) expect(css).toContain(`[data-theme="${t.id}"] {`);
    expect(css).toMatch(/^:root,\n\[data-theme="lumen-light"\] \{/m);
    expect(css.match(/color-scheme: dark;/g)).toHaveLength(14);
  });

  // plan 137: 10 KB with Graphite's pair (about 400 bytes a pair); plan 160's field and draft-edge, about 15 bytes a theme
  // (plan 285: 11 KB until late-ink, the first token past it; plan 435's switch-off, about 25 bytes a theme, passed 11.5;
  // plan 465's five sidebar tokens, about 28 bytes a theme, measured 12,528 bytes; then its two Christmas palettes, about
  // 750 bytes each with their scenes' own colours, and the sidebar's waiting dot, measured 14,235 bytes; plan 585's Prism pair, 15,252,
  // and the six glass tokens every palette gets, about 30 bytes a theme: 16,158)
  it("stays small: ≤ 16 KB gzip", () => {
    expect(gzipSync(readFileSync(file)).length).toBeLessThanOrEqual(16 * 1024);
  });

  it("writes a scene's colours in its palette's block alone (plan 465)", () => {
    const css = generateThemesCss();
    const blocks = css.split(/\n\n/).filter((b) => b.includes("--scene-"));
    expect(blocks.map((b) => /\[data-theme="([^"]+)"\]/.exec(b)?.[1])).toEqual(THEMES.filter((t) => t.scene).map((t) => t.id));
    expect(css).toContain("--scene-pine:");
    expect(css).toContain("--scene-lacquer:");
  });

  it("is imported by globals.css, which no longer hard-codes theme values", () => {
    const globals = readFileSync(join(import.meta.dirname, "../styles/globals.css"), "utf8");
    expect(globals).toContain('@import "./themes.generated.css";');
    expect(globals).not.toMatch(/--background:\s*oklch/);
    expect(globals).not.toMatch(/^\.dark\s*\{/m);
  });
});
