// @vitest-environment jsdom
import DOMPurify from "dompurify";
import { describe, expect, it } from "vitest";
import { applyMailStyles, MAIL_BODY_ATTR, specificity, splitSelectors } from "./mail-css";

/** As the reader prepares a mail: sanitized with its <style> kept, then applied. */
function prepare(html: string, scope?: string, options?: { widths?: boolean }) {
  const root = DOMPurify(window).sanitize(html, { WHOLE_DOCUMENT: false, FORCE_BODY: true, FORBID_TAGS: ["link"], RETURN_DOM: true }) as HTMLElement;
  const { css, watched } = applyMailStyles(root, scope, options);
  return { root, css, watched };
}
const style = (root: HTMLElement, sel: string) => root.querySelector<HTMLElement>(sel)!.style;
const wrapperOf = (root: HTMLElement) => root.querySelector<HTMLElement>(`[${MAIL_BODY_ATTR}]`)!;
const INSIDE = `:where([${MAIL_BODY_ATTR}=""]) `;
const AS_BODY = `div:where([${MAIL_BODY_ATTR}=""])`;

describe("a mail's own stylesheet (plan 315)", () => {
  it("hands its layout back as a sheet scoped to the mail and writes its paint onto the elements; no CSS is left in the mail", () => {
    const { root, css } = prepare(`<html><head><style>.amount{white-space:nowrap;color:#525f7f} td{padding:4px;background:#fafafa}</style></head><body><table><tr><td class="amount">$80.00</td></tr></table></body></html>`);
    expect(style(root, ".amount").color).toBe("rgb(82, 95, 127)");
    expect(style(root, "td").backgroundColor).toBe("rgb(250, 250, 250)");
    // layout stays the sender's sheet, for the engine's own cascade, and reaches nothing outside the mail
    expect(style(root, ".amount").whiteSpace).toBe("");
    expect(css).toContain(`${INSIDE}.amount{white-space:nowrap}`);
    expect(css).toContain(`${INSIDE}td{padding`);
    expect(css).not.toMatch(/color|background/);
    // (search marks, quote folding, the full view's sections and the dark conversion walk the mail's text: none of it is CSS)
    expect(root.querySelectorAll("style")).toHaveLength(0);
    expect(root.textContent).toBe("$80.00");
  });

  it("writes paint in the cascade's order: the element's own style, then importance, specificity and order", () => {
    const { root } = prepare(`<style>
      p{color:red;background-color:#111} .a{color:blue} p{color:green} #b{background-color:#333} .c{background-color:#222!important} .d{color:orange!important}
      :is(.e, #nothing) .f{color:purple} .e .f{color:teal}
    </style><p class="a" id="b">one</p><p class="a c" style="background-color:#999">two</p><p class="d" style="color:black">three</p><p class="d" style="color:black!important">four</p><div class="e"><p class="f">five</p></div>`);
    const [one, two, three, four, five] = [...root.querySelectorAll<HTMLElement>("p")];
    // .a outranks both p rules, whatever their order; #b outranks p
    expect(one!.style.color).toBe("blue");
    expect(one!.style.backgroundColor).toBe("rgb(51, 51, 51)");
    // a rule's !important outranks the element's own style; its own style outranks any normal rule
    expect(two!.style.backgroundColor).toBe("rgb(34, 34, 34)");
    expect(three!.style.color).toBe("orange");
    // its own !important outranks everything
    expect(four!.style.color).toBe("black");
    expect(four!.style.getPropertyPriority("color")).toBe("important");
    // written without priority, so the frame's own !important rules (a simple mail's theme) still apply over them
    expect(three!.style.getPropertyPriority("color")).toBe("");
    // :is() weighs as its widest argument (#nothing): it outranks the later .e .f (Codex review)
    expect(five!.style.color).toBe("purple");
  });

  it("puts what <body> says on a wrapper: its style and the attributes a rule selects it by, its rules, then its color attributes as hints", () => {
    const { root, css } = prepare(`<html><head><style>body{font-family:Georgia;color:#333} html body .x{margin:0} body.news .x{padding:2px} body.news .x{background:#abcdef}</style></head><body class="news" dir="ltr" bgcolor="#eeeeee" text="#ff0000" style="margin:0"><p class="x">Hi</p></body></html>`);
    const wrapper = wrapperOf(root);
    expect(root.children).toHaveLength(1);
    expect(wrapper.querySelector("p")!.textContent).toBe("Hi");
    // a rule outranks the text attribute; nothing else set the background
    expect(wrapper.style.color).toBe("rgb(51, 51, 51)");
    expect(wrapper.style.backgroundColor).toBe("rgb(238, 238, 238)");
    expect(wrapper.style.marginTop).toBe("0px");
    expect(wrapper.className).toBe("news");
    expect(wrapper.getAttribute("dir")).toBe("ltr");
    expect(css).toContain(`${AS_BODY}{font-family:Georgia}`);
    expect(css).toContain(`${AS_BODY}:is(div) .x{margin`);
    // a body-qualified rule: its layout keeps matching through the wrapper's class, its paint was written (Codex review)
    expect(css).toContain(`${AS_BODY}.news .x{padding`);
    expect(style(root, ".x").backgroundColor).toBe("rgb(171, 205, 239)");
  });

  it("keeps width queries' layout, never their paint; leaves out states, print, color schemes and the frame's height", () => {
    const { root, css } = prepare(`<style>
      a:hover{color:red;text-decoration:underline} .x::before{content:"→";margin-right:4px}
      @media print{.x{display:none}}
      @media (prefers-color-scheme: dark){.x{color:white;display:none}}
      @media (max-height:500px){.x{display:none}}
      @media only screen and (max-width:600px){ body .col{width:100%!important;display:block!important;color:red!important;background:url(https://t.test/p.png)} }
      .x{list-style-image:-webkit-image-set("https://t.test/a.png" 1x);cursor:url(https://t.test/c.cur),auto}
    </style><div class="x col"><a href="https://x.test">link</a></div>`);
    expect(style(root, ".x").color).toBe("");
    expect(style(root, ".x").backgroundImage).toBe("");
    expect(style(root, "a").color).toBe("");
    expect(css).toMatch(/@media only screen and \(max-width: ?600px\)\{div:where\(\[data-terno-body=""\]\) \.col\{width:100%!important;display:block!important\}\}/);
    expect(css).toContain(`${INSIDE}.x::before{`);
    expect(css).not.toMatch(/hover|print|prefers|height|color|url\(|image-set|t\.test|background|display:none/);
  });

  it("names what the sheet positions or crops, for the reader's measure", () => {
    const { watched } = prepare(`<style>.scroll{max-height:80px;overflow:auto} .pin{position:absolute;top:0} .plain{margin:0} .x::after{position:absolute}</style><div class="scroll">a</div>`);
    expect(watched.split(",")).toEqual([`${INSIDE}.scroll`, `${INSIDE}.pin`]);
  });

  it("each mail's sheet reaches only its own wrapper: two in one document never style each other", () => {
    const one = prepare(`<style>.footer{display:none}</style><p class="footer">one</p>`, "m0");
    const two = prepare(`<p class="footer">two</p>`, "m1");
    document.body.innerHTML = `<style>${one.css}${two.css}</style>${one.root.innerHTML}${two.root.innerHTML}`;
    expect(one.css).toBe(`:where([${MAIL_BODY_ATTR}="m0"]) .footer{display:none}`);
    expect(document.querySelectorAll(`[${MAIL_BODY_ATTR}="m1"] .footer`)).toHaveLength(1);
    expect(document.querySelector(`[${MAIL_BODY_ATTR}="m1"] .footer`)!.matches(one.css.slice(0, one.css.indexOf("{")))).toBe(false);
  });

  it("a <style>'s own media is a query like any other; print can leave width queries out (Codex review)", () => {
    const { root, css } = prepare(`<style media="print">.x{display:none;color:red}</style><style media="screen and (max-width:600px)">.x{display:block;color:blue}</style><style media="screen">.x{margin:1px;color:green}</style><p class="x">hi</p>`);
    expect(style(root, ".x").color).toBe("green");
    expect(css).toMatch(/^@media screen and \(max-width: ?600px\)\{:where\(\[data-terno-body=""\]\) \.x\{display:block\}\}$/m);
    expect(css).toContain(`${INSIDE}.x{margin`);
    expect(css).not.toContain("none");
    const printed = prepare(`<style>@media (max-width:600px){.x{display:block}} .x{margin:1px}</style><style media="(max-width:600px)">.y{display:none}</style><p class="x">hi</p>`, "m0", { widths: false });
    expect(printed.css).toContain(`:where([${MAIL_BODY_ATTR}="m0"]) .x{margin`);
    expect(printed.css).not.toMatch(/@media|\.y|display/);
  });

  it("a rule on html, body or :root keeps its weight as the wrapper's (Codex review: html body .x outranks body .x)", () => {
    const { css } = prepare(`<style>html body .card{width:600px} body .card{width:100%} :root .card{margin:0} html{font-size:16px}</style><div class="card">c</div>`);
    const selectors = css.split("\n").map((rule) => rule.slice(0, rule.indexOf("{")));
    expect(selectors.map(specificity)).toEqual(["html body .card", "body .card", ":root .card", "html"].map(specificity));
  });

  it("a sheet's text can never end the element it goes in", () => {
    const { root, css } = prepare(`<style>.x{font-family:"</style><img src=x onerror=alert(1)>"}</style><p class="x">hi</p>`);
    expect(css).not.toContain("</style");
    expect(css).not.toContain("<");
    expect(root.querySelector("img[onerror]")).toBeNull();
  });

  it("a selector the engine can't read is skipped and the rest still applies", () => {
    const { root, css } = prepare(`<style>.a:-webkit-any-link{color:red} .a::madeup{color:red} @font-face{font-family:x;src:url(https://f.test/x.woff)} .a{font-weight:bold;color:#123456}</style><a class="a" href="https://x.test">a</a>`);
    expect(style(root, ".a").color).toBe("rgb(18, 52, 86)");
    expect(css).toContain("font-weight:bold");
    expect(css).not.toContain("font-face");
  });

  it("a mail without a sheet is only wrapped", () => {
    const { root, css, watched } = prepare(`<p>Hola</p>`);
    expect(root.innerHTML).toBe(`<div ${MAIL_BODY_ATTR}=""><p>Hola</p></div>`);
    expect([css, watched]).toEqual(["", ""]);
  });
});

describe("selectors", () => {
  it("splits a list at its top-level commas only", () => {
    expect(splitSelectors(`a, td:not(.x, .y), [title="a,b"] , p`)).toEqual(["a", "td:not(.x, .y)", `[title="a,b"]`, "p"]);
  });

  it("orders by ids, then classes, attributes and pseudo-classes, then types", () => {
    expect(specificity("#a")).toBeGreaterThan(specificity(".a.b.c.d td td td"));
    expect(specificity(".a")).toBeGreaterThan(specificity("table td span"));
    expect(specificity("td[align]")).toBe(specificity("td.x"));
    expect(specificity("a:first-child")).toBe(specificity("a.x"));
    expect(specificity(":where(.x) p")).toBe(specificity("p"));
    expect(specificity("*")).toBe(0);
    // the widest argument, not their sum
    expect(specificity(":is(.a, #b)")).toBe(specificity("#b"));
    expect(specificity(":not(.a, .b, .c)")).toBe(specificity(".a"));
    expect(specificity("p::before")).toBe(specificity("p span"));
  });

  it("plan 360: selector pre-filter keeps :not()/:is()/escaped/body rules accurate while skipping absent tokens", () => {
    const body = new DOMParser().parseFromString(
      `<!doctype html><body><style>
        .absent { color: #ff0000; }
        #missing { color: #00ff00; }
        section p { color: #0000ff; }
        p:not(.absent) { color: #112233; }
        :is(.absent, .hit) { background-color: #eeeeee; }
        .foo\\:bar { color: #445566; }
        .hit { border-top-color: #cccccc; }
        .hit { border-bottom-color: #dddddd; }
      </style><p class="hit">Hi</p><span class="foo:bar">Esc</span></body>`,
      "text/html",
    ).body;
    const { painted } = applyMailStyles(body);
    expect(painted).toBe(true);
    const p = body.querySelector("p") as HTMLElement;
    expect(p.style.color).toBe("rgb(17, 34, 51)");
    expect(p.style.backgroundColor).toBe("rgb(238, 238, 238)");
    expect(p.style.borderTopColor).toBe("rgb(204, 204, 204)");
    expect(p.style.borderBottomColor).toBe("rgb(221, 221, 221)");
    expect((body.querySelector("span") as HTMLElement).style.color).toBe("rgb(68, 85, 102)");
  });

  it("plan 360 (Codex #1 & #2): watches logical overflow-block/inline rules and preserves head + body selectors", () => {
    const body = new DOMParser().parseFromString(
      `<!doctype html><head></head><body><style>
        head + body { background-color: #123456; }
        .box { overflow-block: auto; }
        .wide { overflow-inline: scroll; }
      </style><div class="box">Clipped</div><div class="wide">Wide</div></body>`,
      "text/html",
    ).body;
    const { watched, painted } = applyMailStyles(body);
    expect(painted).toBe(true);
    const wrapper = body.firstElementChild as HTMLElement;
    expect(wrapper.style.backgroundColor).toBe("rgb(18, 52, 86)");
    expect(watched).toContain(".box");
    expect(watched).toContain(".wide");
  });
});
