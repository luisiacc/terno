import { describe, expect, it } from "vitest";
import { drawableSvg, svgToDraw } from "./svg-icon";

const url = (xml: string) => `data:image/svg+xml;base64,${btoa(xml)}`;

describe("a website's SVG on the phone (plan 445, Codex's review 1)", () => {
  it("draws shapes and gradients", () => {
    const ok = `<svg viewBox="0 0 16 16"><defs><linearGradient id="g"><stop offset="0" stop-color="#f00"/></linearGradient><clipPath id="c"><rect width="16" height="16"/></clipPath></defs><g clip-path="url(#c)"><circle cx="8" cy="8" r="8" fill="url(#g)"/></g></svg>`;
    expect(drawableSvg(ok)).toBe(true);
    expect(svgToDraw(url(ok))).toBe(ok);
  });

  it("refuses anything that can refer to another part of itself", () => {
    for (const bad of [
      `<svg><g id="a"><use href="#a"/></g></svg>`,
      `<svg><g id="a"><use xlink:href="#a"/></g></svg>`,
      `<svg><linearGradient id="a" href="#b"/><linearGradient id="b" href="#a"/></svg>`,
      `<svg><pattern id="p"><rect fill="url(#p)"/></pattern></svg>`,
      `<svg><mask id="m"><rect mask="url(#m)"/></mask></svg>`,
      `<svg><clipPath id="c"><rect clip-path="url(#c)"/></clipPath></svg>`,
      `<svg><clipPath id="c" clip-path="url(#c)"><rect/></clipPath></svg>`,
      `<svg><symbol id="s"/></svg>`,
    ]) {
      expect(drawableSvg(bad), bad).toBe(false);
      expect(svgToDraw(url(bad))).toBeNull();
    }
  });

  it("gives nothing for a raster or text that isn't UTF-8", () => {
    expect(svgToDraw("data:image/png;base64,AAAA")).toBeNull();
    expect(svgToDraw(`data:image/svg+xml;base64,${btoa("\xff\xfe<svg/>")}`)).toBeNull();
  });
});
