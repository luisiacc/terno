import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { toEmailHtml } from "./html";
import { inertDom } from "./inert-dom";
import { HIGHLIGHT_HEX, TEXT_HEX } from "./palette";
import { parseHtml, schemaHtml } from "./parse";
import { IMAGE_STYLE } from "./quote";

const browser = new JSDOM("<!doctype html><html><body></body></html>").window.document.implementation;
const sig = (c: string) => `cid:terno-sig-${c.repeat(32)}@terno`;

/** what the desktop's editor writes: every block and mark the schema has */
const own = [
  `<div>Ana Pérez</div><div><br></div><div style="text-align:center;margin-left:80px"><b>Bold</b> <i>it</i> <u>u</u> <s>s</s></div>`,
  `<div><span style="color:${TEXT_HEX.red}" data-rt-color="red">red</span> <span style="background-color:${HIGHLIGHT_HEX.yellow};color:#202124" data-rt-highlight="yellow">mark</span></div>`,
  `<div><span style="font-family:Georgia, serif" data-rt-font="serif">serif</span> <span style="font-size:1.4em" data-rt-size="large">large</span> <span style="font-size:0.8em">small</span></div>`,
  `<div><a href="https://terno.app" rel="noopener noreferrer nofollow" data-rt-auto="">https://terno.app</a> · <a href="mailto:ana@x.com">write</a> <a href="https://x.com/a" data-rt-manual="">site</a></div>`,
  `<ul style="padding-left:24px"><li>one</li><li>two<ul><li>deep</li></ul></li></ul><ol start="3"><li>three</li></ol><blockquote>quoted<br>line</blockquote>`,
  `<div><img src="${sig("a")}" alt="" width="240" style="${IMAGE_STYLE}"></div><div><img src="${sig("b")}" alt="logo"></div>`,
  `<div>tab\there&nbsp;&nbsp;two spaces &amp; &lt;angle&gt;</div><p>a paragraph</p>`,
];

/** what an import or a sync could carry: none of it is the schema's */
const foreign = [
  `<table><tr><td style="color:rgb(217, 48, 37)"><b>Name</b></td><td>Title</td></tr><tr><th>Head</th></tr></table>`,
  `<h1>Big</h1><h2>Large</h2><h4>bold</h4><pre>line 1\n  line 2</pre>`,
  `<p class=MsoNormal style="mso-list:Ignore">•</p><o:p>&nbsp;</o:p><o:p>word</o:p><!--[if gte mso 9]>x<![endif]-->`,
  `<font face="Georgia" size="5" color="#d93025">old font</font> <strong>strong</strong> <em>em</em> <del>del</del> <ins>ins</ins> <code>code</code>`,
  `<div style="font-weight:BOLD; text-align: right">loud</div><span style="font-weight:normal">n</span><b style="font-weight:400">not bold</b>`,
  `<div style="text-decoration: underline line-through">both</div><span style="font-style:italic;font-family:'Courier New', monospace">mono</span>`,
  `<div>a<br></div><div>b<br><br></div><span>inline <div>block in inline</div> after</span>`,
];

const hostile = [
  `<a href="javascript:alert(1)">x</a><a href=" JaVaScRiPt:alert(1)">y</a><a href="data:text/html,hi">z</a>`,
  `<img src="https://tracker.example/p.gif" width="1"><img src="data:image/png;base64,AAAA"><img src="cid:terno-sig-zz@terno" onerror="alert(1)">`,
  `<div onclick="alert(1)" style="background:url(https://tracker.example/b.png);color:expression(alert(1))">style</div>`,
  `<script>alert(1)</script><style>body{background:url(https://x)}</style><iframe src="https://x"></iframe><object data="x"></object>`,
  `<svg><image href="https://x/i.png"/></svg><video src="https://x/v.mp4"></video><form action="https://x"><input value="v"><button>go</button>label</form>`,
  `<link rel="stylesheet" href="https://x/s.css"><meta http-equiv="refresh" content="0;url=https://x"><base href="https://x/">text`,
  `<noscript><img src="https://x/n.png"></noscript><template><img src="https://x/t.png"></template><math><mi>x</mi></math>`,
];

describe("plan 385 §5 (Astra's code review, 2): the schema read without a browser", () => {
  it("reads every case as a browser's DOM does: the phone's HTML is the desktop's", () => {
    for (const html of [...own, ...foreign, ...hostile, own.join(""), ""]) expect(schemaHtml(html, inertDom), html).toBe(schemaHtml(html, browser));
  });

  it("keeps the editor's own signature as the schema writes it", () => {
    for (const html of own) {
      const once = schemaHtml(html, inertDom);
      expect(schemaHtml(once, inertDom)).toBe(once);
      expect(toEmailHtml(parseHtml(once, inertDom))).toBe(toEmailHtml(parseHtml(once, browser)));
    }
    expect(schemaHtml(own[5]!, inertDom)).toContain(`src="${sig("a")}"`);
  });

  it("lets nothing remote, scripted or outside the schema through", () => {
    const out = schemaHtml(hostile.join(""), inertDom);
    expect(out).not.toMatch(/javascript:|data:|https?:\/\/|tracker|onerror|onclick|<script|<style|<iframe|<svg|<video|<form|<input|<button|<link|<meta|<base|expression|alert/i);
    expect(out).toContain("label");
  });

  it("a deep tree costs no stack of its own", () => {
    const deep = "<span>".repeat(5000) + "deep" + "</span>".repeat(5000);
    const doc = inertDom.createHTMLDocument("");
    doc.body.innerHTML = deep;
    expect(doc.body.textContent).toBe("deep");
    expect(doc.body.querySelectorAll("span")).toHaveLength(5000);
  });
});
