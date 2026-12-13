// @vitest-environment jsdom
/// <reference types="node" />
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { buttonVariants } from "./components/button";
import { DRAWN, ICONS } from "./iconset/catalog";
import { generateIcon, generateIndex, iconNames } from "./iconset/generate";
import { AiMark, Check, Star, SummaryDoc } from "./icons";

const SIZE = "[&_svg:not([class*='size-'])]:";

describe("icons (plan 92)", () => {
  it("generated modules are up to date (run `pnpm --filter @terno/ui gen:icons`)", () => {
    const dir = join(import.meta.dirname, "iconset");
    expect(readFileSync(join(import.meta.dirname, "icons.ts"), "utf8")).toBe(generateIndex());
    const names = iconNames();
    expect(readdirSync(join(dir, "generated")).sort()).toEqual(names.map((n) => `${n}.ts`).sort());
    for (const n of names) expect(readFileSync(join(dir, "generated", `${n}.ts`), "utf8"), n).toBe(generateIcon(n));
  });

  it("one module per icon, its factory pure: a bundle keeps only the icons a chunk uses, in that chunk", () => {
    expect(generateIcon("Trash2")).toContain("export const Trash2 = /* @__PURE__ */ icon(Delete02Icon,");
    expect(generateIndex()).toContain('export { Trash2 } from "./iconset/generated/Trash2";');
  });

  it("draws an svg.icon whose shapes carry no stroke width of their own (the design's line reaches them)", () => {
    const html = renderToStaticMarkup(<Star className="size-3" />);
    expect(html).toMatch(/^<svg[^>]* class="icon size-3"/);
    expect(html).toContain('aria-hidden="true"');
    expect(html.match(/<path[^>]*>/g)!.every((p) => !p.includes("stroke-width"))).toBe(true);
    expect(renderToStaticMarkup(<Check aria-label="Done" />)).not.toContain("aria-hidden");
  });

  it("an icon beside a label follows the label's size; icon-only buttons keep their glyph", () => {
    for (const size of ["default", "xs", "sm", "lg"] as const) {
      const cls = buttonVariants({ size });
      expect(cls, size).toContain(`${SIZE}size-[1.15em]`);
      expect(cls, size).not.toMatch(/:size-(3|3\.5|4)(\s|$)/);
    }
    expect(buttonVariants({ size: "icon" })).toContain(`${SIZE}size-4`);
    expect(buttonVariants({ size: "icon-sm" })).toContain(`${SIZE}size-4`);
    expect(buttonVariants({ size: "icon-xs" })).toContain(`${SIZE}size-3`);
  });

  it("plan 447: Terno's own drawings sit beside Hugeicons' under names of their own, and no AI cliché is in the catalog", () => {
    for (const name of Object.keys(DRAWN)) expect(ICONS, name).not.toHaveProperty(name);
    expect(generateIcon("AiMark")).toContain('import AiMarkDrawing from "../drawn/ai-mark";');
    expect(generateIndex()).toContain('export { AiMark } from "./iconset/generated/AiMark";');
    // sparkles, stars (a mail star is one, not "Stars"), wands and Hugeicons' "AI" drawings: the AI mark is Terno's own
    expect(Object.values(ICONS).filter((h) => /Spark|Stars|Magic|Wand|^Ai[A-Z0-9]/.test(h))).toEqual([]);
  });

  it("plan 447: drawn icons are pure factories of their own modules, as Hugeicons' are (a bundle keeps only those in use)", () => {
    expect(generateIcon("AiMark")).toContain('export const AiMark = /* @__PURE__ */ icon(AiMarkDrawing, "AiMark");');
    expect(generateIcon("SummaryDoc")).toContain('import SummaryDocDrawing from "../drawn/summary-doc";');
    expect(generateIcon("SummaryDoc")).toContain('export const SummaryDoc = /* @__PURE__ */ icon(SummaryDocDrawing, "SummaryDoc");');
  });

  /** an icon's shapes, each the svg's own child (the design's line reaches only those: globals.css `svg.icon > [stroke]`) */
  function shapes(html: string) {
    const doc = new DOMParser().parseFromString(html, "image/svg+xml");
    return [...doc.documentElement.children];
  }

  it("plan 447: the AI mark is an svg.icon of named parts: the quarters take the design's line, the dot is filled", () => {
    const html = renderToStaticMarkup(<AiMark className="size-4" />);
    expect(html).toMatch(/^<svg[^>]* class="icon size-4"/);
    expect(html).toContain('aria-hidden="true"');
    const parts = shapes(html);
    expect(parts.map((p) => p.getAttribute("data-part"))).toEqual(["quarter-start", "quarter-end", "dot"]);
    for (const p of parts) expect(p.hasAttribute("stroke-width"), p.getAttribute("data-part")!).toBe(false);
    expect(parts.slice(0, 2).map((p) => p.getAttribute("stroke"))).toEqual(["currentColor", "currentColor"]);
    // the svg's stroke would draw round the dot and swell it: off, so it's the same size in every style
    expect([parts[2]!.getAttribute("fill"), parts[2]!.getAttribute("stroke")]).toEqual(["currentColor", "none"]);
  });

  it("plan 447: Summarize's page wears the same mark: every line takes the design's line, the dot is filled", () => {
    const parts = shapes(renderToStaticMarkup(<SummaryDoc />));
    expect(parts.map((p) => p.getAttribute("data-part"))).toEqual(["page", "lines", "quarter-start", "quarter-end", "dot"]);
    for (const p of parts.slice(0, 4)) expect([p.getAttribute("stroke"), p.hasAttribute("stroke-width")], p.getAttribute("data-part")!).toEqual(["currentColor", false]);
    expect([parts[4]!.getAttribute("fill"), parts[4]!.getAttribute("stroke")]).toEqual(["currentColor", "none"]);
  });
});
