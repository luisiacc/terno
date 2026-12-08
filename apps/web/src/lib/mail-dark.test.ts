// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { contrast as ratio, type Rgb } from "@terno/ui/themes/color";
import { darkenMail, mailColor, pictureFix, type DarkPalette } from "./mail-dark";

// Dracula's painted tokens as mailColors gives them (hex)
const DRACULA: DarkPalette = { background: "#282a36", card: "#2f3142", foreground: "#f8f8f2", muted: "#a9bbf2", link: "#bd93f9", border: "#3a3c4e" };
const NORD: DarkPalette = { background: "#2e3440", card: "#3b4252", foreground: "#e5e9f0", muted: "#becce6", link: "#79afff", border: "#3b4252" };

function mail(html: string): HTMLElement {
  document.body.innerHTML = `<div id="flow">${html}</div>`;
  return document.getElementById("flow")!;
}
const $ = (sel: string) => document.querySelector<HTMLElement>(sel)!;
/** WCAG contrast of two colors as the DOM reports them ("rgb(…)") or as written */
const contrast = (a: string | Rgb, b: string | Rgb) => ratio(typeof a === "string" ? mailColor(a)! : a, typeof b === "string" ? mailColor(b)! : b);
const hexOf = (value: string) => {
  const c = mailColor(value)!;
  return `#${[c.r, c.g, c.b].map((v) => Math.round(v * 255).toString(16).padStart(2, "0")).join("")}`;
};

const NEWSLETTER = `
  <table bgcolor="#f2f2f2" width="100%"><tr><td>
    <table id="card" style="background-color:#ffffff;width:600px;border:1px solid #e5e5e5"><tr><td>
      <div id="band" style="background-color:#1d5bb0;color:#ffffff;padding:12px">THE WEBINAR SERIES</div>
      <h1 id="title" style="color:#1d5bb0">Clinical pearls</h1>
      <p id="body" style="color:#222222">Evaluating a panel requires looking far beyond one number, with plenty of words to read.</p>
      <p id="quiet" style="color:#888888">You are receiving this because you signed up for our list.</p>
      <p><a id="plain-link" href="https://x.test">Read in the browser</a></p>
      <a id="cta" href="https://x.test/r" style="background-color:#ec008c;color:#ffffff;padding:10px 20px">Register</a>
      <div id="pastel" style="background-color:#fdeef4;color:#333333">A pastel note with some text in it</div>
      <div id="rule" style="background-color:#dddddd;height:1px;line-height:1px"></div>
      <span id="pre" style="color:#ffffff;font-size:1px">hidden preheader</span>
    </td></tr></table>
  </td></tr></table>`;

describe("darkenMail (plan 295)", () => {
  it("maps a light newsletter onto the palette: page, card, ink, quiet ink, links; brand colors stay exactly", () => {
    const root = mail(NEWSLETTER);
    const result = darkenMail(root, DRACULA);
    expect(result.converted).toBe(true);
    // the grey page is the reader's background; the white card on it a raised surface, tinted like the theme
    expect(hexOf(root.querySelector<HTMLElement>("table")!.style.backgroundColor)).toBe(DRACULA.background);
    const card = mailColor($("#card").style.backgroundColor)!;
    expect(contrast(card, DRACULA.background)).toBeLessThan(1.4);
    expect(hexOf($("#card").style.backgroundColor)).not.toBe(DRACULA.background);
    // a vivid band and the white text on it are left exactly as written; the pink button too
    expect(hexOf($("#band").style.backgroundColor)).toBe("#1d5bb0");
    expect(hexOf($("#band").style.color)).toBe("#ffffff");
    expect(hexOf($("#cta").style.backgroundColor)).toBe("#ec008c");
    // text: the theme's ink family, at least AA on its new surface; colored text keeps its hue
    for (const id of ["#body", "#quiet", "#title"]) expect(contrast($(id).style.color, $("#card").style.backgroundColor)).toBeGreaterThanOrEqual(4.5);
    expect(contrast($("#body").style.color, $("#card").style.backgroundColor)).toBeGreaterThan(contrast($("#quiet").style.color, $("#card").style.backgroundColor));
    const title = mailColor($("#title").style.color)!;
    expect(title.b).toBeGreaterThan(title.r);
    // an unstyled link is left to the frame's own rule, which takes the theme's link
    expect($("#plain-link").style.color).toBe("");
    // a pastel keeps a dusky tint of its hue; a thin filled cell is a line; a preheader hidden in the page's color stays hidden
    const pastel = mailColor($("#pastel").style.backgroundColor)!;
    expect(pastel.r).toBeGreaterThan(pastel.g);
    expect(contrast(pastel, DRACULA.background)).toBeLessThan(1.6);
    expect(contrast($("#rule").style.backgroundColor, $("#card").style.backgroundColor)).toBeGreaterThan(1.05);
    expect(hexOf($("#pre").style.color)).toBe(hexOf($("#card").style.backgroundColor));
  });

  it("follows the palette it's given: another theme, another tint", () => {
    darkenMail(mail(NEWSLETTER), NORD);
    expect(hexOf(document.querySelector<HTMLElement>("table")!.style.backgroundColor)).toBe(NORD.background);
  });

  it("puts back exactly what it replaced, keeping what others wrote since; and converts again after", () => {
    const root = mail(`<div id="a" style="background-color:#fff !important;color:#111;padding:4px">Some text that is long enough to count</div>`);
    const before = $("#a").style.cssText;
    const result = darkenMail(root, DRACULA);
    if (!result.converted) throw new Error("expected a conversion");
    // written plainly: inline, it replaces the sender's declaration whatever its priority (and the full view can theme it)
    expect($("#a").style.getPropertyPriority("background-color")).toBe("");
    $("#a").style.setProperty("overflow-y", "clip", "important");
    result.undo();
    expect(hexOf($("#a").style.backgroundColor)).toBe("#ffffff");
    expect($("#a").style.getPropertyPriority("background-color")).toBe("important");
    expect(hexOf($("#a").style.color)).toBe("#111111");
    expect($("#a").style.getPropertyValue("overflow-y")).toBe("clip");
    $("#a").style.removeProperty("overflow-y");
    expect($("#a").style.cssText).toBe(before);
    expect(darkenMail(root, NORD).converted).toBe(true);
  });

  it("puts mixed border sides back exactly: a legacy bordercolor under inline sides, one of them !important", () => {
    const root = mail(`<table><tr><td id="c" bordercolor="#cccccc" style="border-top-color:#ff0000 !important;border-right-color:#0000ff;color:#222">Text in a bordered cell, long enough to count</td></tr></table>`);
    const before = $("#c").style.cssText;
    const result = darkenMail(root, DRACULA);
    if (!result.converted) throw new Error("expected a conversion");
    // the sides the style names keep their own (mapped) colors; the attribute's go to the others
    expect(hexOf($("#c").style.borderTopColor)).toBe("#ff0000");
    expect($("#c").style.borderBottomColor).not.toBe("");
    result.undo();
    expect($("#c").style.cssText).toBe(before);
  });

  it("a gradient with stops a single ink can't read on both ends stays as written; one with no readable stop maps its fill", () => {
    darkenMail(mail(`<p style="color:#222">${"Plenty of ordinary text on the page. ".repeat(6)}</p><div id="g" style="background-image:linear-gradient(#ffffff, #ff0000);color:#111111">On the gradient</div><div id="t" style="background-color:#ffffff;background-image:linear-gradient(transparent, transparent);color:#111">Over a see-through gradient</div>`), DRACULA);
    expect($("#g").style.backgroundImage).toMatch(/255, 255, 255|#ffffff/i);
    expect(hexOf($("#g").style.color)).toBe("#111111");
    expect(hexOf($("#t").style.backgroundColor)).not.toBe("#ffffff");
    expect(contrast($("#t").style.color, $("#t").style.backgroundColor)).toBeGreaterThanOrEqual(4.5);
  });

  it("a gradient it can't read, or whose stops end up apart, stays as written with its ink; an <hr>'s color leaves a side the style names", () => {
    darkenMail(mail(`<p style="color:#222">${"Plenty of ordinary text on the page. ".repeat(6)}</p>
      <div id="o" style="background-color:#ffffff;background-image:linear-gradient(oklch(0.98 0 0), oklch(0.96 0 0));color:#111111">Over a modern gradient</div>
      <div id="b" style="background-image:linear-gradient(#666666, #ee0000);color:#ffffff">Over a brand gradient</div>
      <hr id="hr" color="#eeeeee" style="border-top:1px solid #ff0000">`), DRACULA);
    expect(hexOf($("#o").style.backgroundColor)).toBe("#ffffff");
    expect(hexOf($("#o").style.color)).toBe("#111111");
    expect(hexOf($("#b").style.color)).toBe("#ffffff");
    expect($("#b").style.backgroundImage).toMatch(/102, 102, 102|#666666/i);
    expect(hexOf($("#hr").style.borderTopColor)).toBe("#ff0000");
    expect(hexOf($("#hr").style.borderBottomColor)).not.toBe("#eeeeee");
  });

  it("a color it can't read (a variable, oklch) stays as written with its ink, never pinned over; a table's painted columns keep it as written", () => {
    darkenMail(mail(`<p style="color:#222">${"Plenty of ordinary text on the page. ".repeat(6)}</p>
      <div id="v" style="--panel:#ffffff;background-color:var(--panel);color:#222222">On a variable's white</div>
      <div id="k" style="background-color:oklch(0.98 0 0)"><span id="ki">Inherited ink on a modern white</span></div>
      <table><colgroup><col style="background-color:#ffff00"></colgroup><tr><td id="cell" style="color:#000000">On a yellow column</td></tr></table>`), DRACULA);
    expect($("#v").style.backgroundColor).toBe("var(--panel)");
    expect(hexOf($("#v").style.color)).toBe("#222222");
    // the inherited ink is pinned to what it was on paper, the color it can't read left as the sender wrote it
    expect($("#k").style.backgroundColor).toMatch(/oklch/);
    expect(contrast($("#k").style.color, "#ffffff")).toBeGreaterThan(10);
    expect(hexOf($("#cell").style.color)).toBe("#000000");
  });

  it("plan 315: a variable that nothing defines paints nothing, so its element converts; a variable outside the colors doesn't count", () => {
    darkenMail(mail(`<p style="color:#222">${"Plenty of ordinary text on the page. ".repeat(6)}</p>
      <p>Run <code id="u" style="font-family:var(--fontStack-monospace, monospace);background-color:var(--bgColor-neutral-muted);color:rgb(31, 35, 40)">analyze()</code> again.</p>`), DRACULA);
    // GitHub's inline code: dark ink on a background variable the mail never defines; on the dark page it must turn light
    expect(contrast($("#u").style.color, DRACULA.background)).toBeGreaterThan(4.5);
  });

  it("a gradient's see-through stops are judged over the element's own fill; drawn art keeps the page it was drawn on", () => {
    darkenMail(mail(`<p style="color:#222">${"Plenty of ordinary text on the page. ".repeat(6)}</p>
      <div id="g" style="background-color:#000000;background-image:linear-gradient(rgba(255,255,255,0.1), rgba(255,255,255,0.1));color:#ffffff">A label over a dark sheen</div>
      <svg id="s" width="10" height="10"><circle cx="5" cy="5" r="4" fill="#000"></circle></svg>`), DRACULA);
    const stop = /rgb\([^)]*\)|#[0-9a-f]{6}/i.exec($("#g").style.backgroundImage)![0];
    expect(contrast($("#g").style.color, stop)).toBeGreaterThanOrEqual(4.5);
    expect(hexOf($("#s").style.backgroundColor)).toBe("#ffffff");
  });

  it("a bulletproof button (a filled link in a cell of its fill) is one light button; a full-width black bar stays a band", () => {
    darkenMail(mail(`<p style="color:#111">${"An ordinary newsletter paragraph with enough words. ".repeat(4)}</p>
      <table width="100%"><tr><td id="bar" bgcolor="#000000"><a id="bar-link" href="https://x.test/web" style="color:#ffffff">View this email in your browser</a></td></tr></table>
      <table><tr><td id="cell" bgcolor="#000000"><a id="link" href="https://x.test" style="background-color:#000000;border:1px solid #000000;color:#ffffff;padding:12px 24px">Shop now</a></td></tr></table>`), DRACULA);
    expect($("#link").style.backgroundColor).toBe($("#cell").style.backgroundColor);
    expect(contrast($("#cell").style.backgroundColor, DRACULA.background)).toBeGreaterThan(7);
    expect(contrast($("#link").style.color, $("#link").style.backgroundColor)).toBeGreaterThanOrEqual(4.5);
    expect(contrast($("#bar").style.backgroundColor, DRACULA.background)).toBeLessThan(1.5);
  });

  it("reads Outlook's system colors as they were on paper: black windowtext on a kept yellow highlight stays black", () => {
    darkenMail(mail(`<p style="color:#111">${"An ordinary newsletter paragraph with enough words. ".repeat(4)}</p><span style="background-color:#ffff00"><span id="w" style="color:windowtext">highlighted</span></span>`), DRACULA);
    expect(mailColor("WindowText")).toEqual({ r: 0, g: 0, b: 0, alpha: 1 });
    expect(hexOf($("#w").style.color)).toBe("#000000");
  });

  it("turns a black call to action into the theme's light button, and keeps its label readable", () => {
    darkenMail(mail(`<p style="color:#111">Update the app to try the new keyboard in every app you use today.</p><table><tr><td id="btn" style="background-color:#111111"><a id="label" href="https://x.test" style="color:#ffffff">Update app</a></td></tr></table>`), DRACULA);
    const button = mailColor($("#btn").style.backgroundColor)!;
    expect(contrast(button, DRACULA.background)).toBeGreaterThan(7);
    expect(contrast($("#label").style.color, $("#btn").style.backgroundColor)).toBeGreaterThanOrEqual(4.5);
  });

  it("maps a gradient stop by stop, and a hairline border to the theme's line", () => {
    darkenMail(mail(`<div id="g" style="background-image:linear-gradient(#ffffff, #f0f0f0);color:#222">Ready to try it? There is plenty of text here.</div><div id="b" style="border:1px solid #e6e6e6;color:#222">Bordered text that is long enough</div>`), DRACULA);
    expect($("#g").style.backgroundImage).not.toMatch(/#ffffff|255, 255, 255/i);
    const line = $("#b").style.borderTopColor;
    expect(contrast(line, DRACULA.background)).toBeGreaterThan(1.05);
    expect(contrast(line, DRACULA.background)).toBeLessThan(2);
  });

  it("leaves islands as written: anything over a background picture keeps its colors, pinned", () => {
    darkenMail(mail(`<p style="color:#222">${"Plenty of ordinary text on the page. ".repeat(6)}</p><div id="hero" style="background-image:url(https://x.test/a.png)"><span id="over">On the picture</span></div>`), DRACULA);
    expect(hexOf($("#hero").style.backgroundColor)).toBe("#ffffff");
    expect($("#over").getAttribute("style")).toBeNull();
  });

  it("keeps the paper when converting would do worse, writing nothing", () => {
    const cases: [string, string][] = [
      // already dark
      [`<div style="background-color:#111;color:#eee">${"A dark newsletter with its own dark page. ".repeat(4)}</div><p style="color:#333">fine print</p>`, "already-dark"],
      // its text over pictures
      [`<div style="background-image:url(https://x.test/bg.jpg);color:#fff">${"Words laid over a photograph. ".repeat(4)}</div><p style="color:#333">x</p>`, "background-picture"],
      // sliced pictures
      [`<p style="color:#333">Hi</p><img width="600" src="https://x.test/1.jpg"><img width="600" src="https://x.test/2.jpg">`, "image-only"],
      // most of its text on light brand surfaces
      [`<div style="background-color:#fde68a;color:#3a2a00">${"Text on a yellow sheet the mapping keeps. ".repeat(5)}</div>`, "stays-light"],
    ];
    for (const [html, reason] of cases) {
      const root = mail(html);
      const before = root.innerHTML;
      expect(darkenMail(root, DRACULA)).toEqual({ converted: false, reason });
      expect(root.innerHTML).toBe(before);
    }
  });

  it("reads the colors mail writes, however written", () => {
    expect(mailColor("#FFF")).toEqual({ r: 1, g: 1, b: 1, alpha: 1 });
    expect(mailColor("ffffff")).toEqual({ r: 1, g: 1, b: 1, alpha: 1 });
    expect(mailColor("rgb(255, 0, 0)")).toEqual({ r: 1, g: 0, b: 0, alpha: 1 });
    expect(mailColor("rgba(0,0,0,.5)")?.alpha).toBe(0.5);
    expect(mailColor("hsl(0, 0%, 100%)")).toEqual({ r: 1, g: 1, b: 1, alpha: 1 });
    expect(mailColor("WhiteSmoke")).toEqual({ r: 245 / 255, g: 245 / 255, b: 245 / 255, alpha: 1 });
    for (const none of ["transparent", "inherit", "var(--x)", "rgba(0,0,0,0)", "", null]) expect(mailColor(none)).toBeNull();
  });
});

describe("pictureFix (plan 295)", () => {
  /** a square picture: `inside` for the pixels of a centered glyph, see-through around it unless `around` */
  const picture = (inside: [number, number, number, number], around: [number, number, number, number] = [0, 0, 0, 0], size = 10) => {
    const out: number[] = [];
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) out.push(...(x >= 3 && x < 7 && y >= 3 && y < 7 ? inside : around));
    return out;
  };
  const DARK_PAGE = 0.02, LIGHT_PAGE = 0.9;

  it("turns a dark see-through glyph light, plates a mixed one, and leaves the rest", () => {
    expect(pictureFix(picture([0, 0, 0, 255]), DARK_PAGE)).toBe("invert");
    // half a black wordmark, half a colored mark
    const mixed = picture([0, 0, 0, 255]);
    for (let i = 0; i < mixed.length; i += 8) if (mixed[i + 3]) mixed.splice(i, 4, 240, 80, 20, 255);
    expect(pictureFix(mixed, DARK_PAGE)).toBe("plate");
    // a white logo already stands out; an opaque photo brings its own ground; on a light surface nothing is needed
    expect(pictureFix(picture([255, 255, 255, 255]), DARK_PAGE)).toBeNull();
    expect(pictureFix(picture([0, 0, 0, 255], [255, 255, 255, 255]), DARK_PAGE)).toBeNull();
    expect(pictureFix(picture([0, 0, 0, 255]), LIGHT_PAGE)).toBeNull();
    // a black wordmark on a kept brand band (green, luminance 0.3) already reads: never turned light there
    expect(pictureFix(picture([0, 0, 0, 255]), 0.3)).toBeNull();
    expect(pictureFix([], DARK_PAGE)).toBeNull();
  });

  it("leaves a photo cut out on a see-through ground alone (an avatar, a product): no negative, no plate", () => {
    // a round grey portrait: lightness spread over the whole range, corners clear
    const portrait: number[] = [];
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
      const inside = (x - 7.5) ** 2 + (y - 7.5) ** 2 < 64;
      const v = Math.round(((x + y) / 30) * 120);
      portrait.push(v, v, v, inside ? 255 : 0);
    }
    expect(pictureFix(portrait, DARK_PAGE)).toBeNull();
    // the same in color, with dark hair: many colors
    const avatar = portrait.map((v, i) => (i % 4 === 3 ? v : i % 4 === 0 ? (v * 3 + i) % 140 : i % 4 === 1 ? (v * 5 + i * 7) % 120 : (v + i * 13) % 160));
    expect(pictureFix(avatar, DARK_PAGE)).toBeNull();
  });

  it("plan 360 (Codex #8): preserves pageLightness parity for image-only, whitespace-heavy, and colgroup tables", () => {
    // Image-only wrapper with zero text: total = Math.max(1, 0) = 1, child rawLen = 0 < 0.8, stays pageL = 1 (still bails as image-only or converts consistently)
    const imgOnly = document.createElement("div");
    imgOnly.innerHTML = `<div style="background-color:#f2f2f2"><img width="500" height="300"><img width="500" height="300"></div>`;
    expect(darkenMail(imgOnly, DRACULA)).toEqual({ converted: false, reason: "image-only" });

    // Whitespace-heavy sibling prevents wrapper from reaching 80% of raw text length
    const ws = document.createElement("div");
    ws.innerHTML = `${" ".repeat(200)}<div style="background-color:#f2f2f2;color:#222222"><p style="background-color:#ffffff;color:#222222">Short text</p></div>`;
    const wsRes = darkenMail(ws, DRACULA);
    expect(wsRes.converted).toBe(true);
    // With pageL = 1 (white), #ffffff maps to background, #f2f2f2 lifts above background
    const outerBg = (ws.firstElementChild as HTMLElement).style.backgroundColor;
    const innerBg = (ws.querySelector("p") as HTMLElement).style.backgroundColor;
    expect(outerBg).not.toBe(innerBg);

    // Table with colgroup background stays as written (kept island)
    const tbl = document.createElement("div");
    tbl.innerHTML = `<div style="background-color:#ffffff;color:#222222">Main text here with plenty of words so the rest converts properly and stays readable.</div><table><colgroup><col bgcolor="#ffeeaa"></colgroup><tr><td style="color:#111111">Cell</td></tr></table>`;
    const tblRes = darkenMail(tbl, DRACULA);
    expect(tblRes.converted).toBe(true);
    // Cell inside colgroup-colored table was kept as written (dark ink #111111 untouched)
    expect((tbl.querySelector("td") as HTMLElement).style.color).toBe("rgb(17, 17, 17)");
  });
});
