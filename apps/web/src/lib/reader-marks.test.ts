// @vitest-environment jsdom
import { phraseFinder, rowMatchOf } from "@terno/core";
import { describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  (globalThis as Record<string, unknown>).matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
});
vi.mock("~/rpc/connection", () => ({ client: { call: () => Promise.resolve({}), on: () => () => {} } }));

const { firstHolding, markDocument, markTextParts, needlesMatch, piecesOf, readerMarks, setCurrentMark } = await import("./reader-marks");
const needles = needlesMatch(rowMatchOf("pago")!.body)!;
const phrase = (text: string) => ({ key: `find:${text}`, parts: phraseFinder(text)! });
const root = (html: string) => {
  const el = document.createElement("div");
  el.innerHTML = html;
  return el;
};
const marks = (el: Element) => [...el.querySelectorAll("mark[data-reader-match]")];

describe("plan 158: a search's marks in a loaded mail", () => {
  it("marks words, leaves tags and links alone, and takes them away to the same text", () => {
    const el = root(`<p>El <b>pago</b> y otro pago, y <a href="https://x.example/pago">un enlace</a></p>`);
    const before = el.innerHTML;
    markDocument(el, needles);
    expect(marks(el).map((m) => m.textContent)).toEqual(["pago", "pago"]);
    expect(el.querySelector("a")!.getAttribute("href")).toBe("https://x.example/pago");
    markDocument(el, undefined);
    expect(marks(el)).toHaveLength(0);
    expect(el.innerHTML).toBe(before);
    // one node again, not pieces of text
    expect(el.querySelector("p")!.childNodes[2]!.textContent).toBe(" y otro pago, y ");
  });

  it("holds its bound inside one long text node, and keeps the rest of the text", () => {
    const text = "pago ".repeat(2000);
    const el = root(`<p>${text}</p>`);
    markDocument(el, needles);
    expect(marks(el).length).toBeLessThanOrEqual(300);
    expect(el.textContent).toBe(text);
  });

  it("the first message that reads as holding it: an entity is the letter it stands for, a tag splits nothing it shouldn't", () => {
    const cafe = needlesMatch(rowMatchOf("cafe")!.body)!;
    const m = (bodyHtml: string | null, bodyText: string | null) => ({ bodyHtml, bodyText });
    const hit = m("<p>un caf&#233; luego</p>", null);
    expect(firstHolding([m(null, "nada"), m("<p>otra cosa</p>", null), hit], cafe)).toBe(hit);
    expect(firstHolding([m("<style>.cafe{}</style><p>nada</p>", null)], cafe)).toBeUndefined();
    const blocks = m("<div>Hola</div><div>cafe pendiente</div>", null);
    expect(firstHolding([blocks], cafe)).toBe(blocks);
  });

  it("plan 318: for a search, a message holding the words only in its quoted history is passed over", () => {
    const cafe = needlesMatch(rowMatchOf("cafe")!.body)!;
    const m = (bodyHtml: string | null, bodyText: string | null) => ({ bodyHtml, bodyText });
    const quoted = m('<div>Listo.</div><div>On Monday, Ana wrote:</div><blockquote type="cite">¿Un cafe?</blockquote>', null);
    const quotedText = m(null, "Listo.\n\nOn Monday, Ana wrote:\n> ¿Un cafe?");
    const said = m("<p>El cafe, el lunes.</p>", null);
    expect(firstHolding([quoted, quotedText, said], cafe, true)).toBe(said);
    expect(firstHolding([quoted, quotedText], cafe, true)).toBeUndefined();
    // the find bar reads it all: it opens the history itself
    expect(firstHolding([quoted, said], cafe)).toBe(quoted);
  });
});

describe("plan 317: a find's phrase in a loaded mail", () => {
  it("finds a phrase split by the mail's styling: a mark per piece, one group, counted once", () => {
    const el = root(`<p>Use the code <u>BLACK</u><b>FRIDAY</b> today, a <span>$</span><span>425</span> value</p>`);
    const before = el.innerHTML;
    markDocument(el, phrase("code blackfriday"));
    expect(marks(el).map((m) => m.textContent)).toEqual(["code "]);
    const pieces = piecesOf(marks(el)[0] as HTMLElement);
    expect(pieces.map((m) => m.textContent)).toEqual(["code ", "BLACK", "FRIDAY"]);
    expect(new Set(pieces.map((m) => m.dataset.readerGroup)).size).toBe(1);
    markDocument(el, phrase("$425"));
    expect(piecesOf(marks(el)[0] as HTMLElement).map((m) => m.textContent)).toEqual(["$", "425"]);
    // and away again, to the same markup
    markDocument(el, null);
    expect(el.querySelectorAll("mark")).toHaveLength(0);
    expect(el.innerHTML).toBe(before);
  });

  it("never runs from one block or line into the next, and never reads a stylesheet", () => {
    const el = root(`<div>Hola</div><div>pago</div><p>uno<br>dos</p><style>.hola-pago{}</style><table><tr><td>tres</td><td>cuatro</td></tr></table>`);
    for (const across of ["hola pago", "holapago", "uno dos", "tres cuatro", "hola-pago"]) {
      markDocument(el, phrase(across));
      expect(marks(el), across).toHaveLength(0);
    }
    markDocument(el, phrase("pago"));
    expect(marks(el)).toHaveLength(1);
    expect(el.querySelector("style")!.textContent).toBe(".hola-pago{}");
  });

  it("finds anywhere in a word, and many in one text node", () => {
    const el = root(`<p>Acupuncture CEUs: acupuncture workshops</p>`);
    markDocument(el, phrase("puncture"));
    expect(marks(el).map((m) => m.textContent)).toEqual(["puncture", "puncture"]);
    expect(el.textContent).toBe("Acupuncture CEUs: acupuncture workshops");
  });

  it("puts decomposed text in NFC first, and leaves a line it can't place as it was", () => {
    const el = root(`<p>cafe\u0301 aqui\u0301</p>`);
    markDocument(el, phrase("aquí"));
    expect(marks(el).map((m) => m.textContent)).toEqual(["aquí"]);
    // an accent starting a node composes with the letter before it: that line isn't marked, and its text stays whole
    const split = root(`<p>cafe<span>\u0301 y m\u00e1s</span></p>`);
    markDocument(split, phrase("mas"));
    expect(marks(split)).toHaveLength(0);
    expect(split.textContent).toBe("cafe\u0301 y m\u00e1s");
  });

  it("caps a dense phrase by matches, a match's pieces together", () => {
    const el = root(`<p>${"<b>a</b>b ".repeat(400)}</p>`);
    markDocument(el, phrase("ab"));
    expect(marks(el)).toHaveLength(300);
    for (const first of marks(el).slice(-3)) expect(piecesOf(first as HTMLElement)).toHaveLength(2);
  });

  it("one ring: setting the current match clears every other, a reused mark's too", () => {
    const el = root(`<p><b>ab</b>c and abc</p><p><mark data-reader-match data-reader-current>stale</mark></p>`);
    document.body.append(el);
    markDocument(el, phrase("abc"));
    const [first, second] = marks(el).filter((m) => m.textContent !== "stale") as HTMLElement[];
    setCurrentMark(el, first!);
    expect([...el.querySelectorAll("[data-reader-current]")].map((m) => m.textContent)).toEqual(["ab", "c"]);
    setCurrentMark(el, second!);
    expect([...el.querySelectorAll("[data-reader-current]")].map((m) => m.textContent)).toEqual(["abc"]);
    el.remove();
  });

  it("readerMarks counts a match once, whatever its pieces", () => {
    const el = root(`<p>x <i>y</i> z, x y z</p>`);
    document.body.append(el);
    markDocument(el, phrase("x y z"));
    // (jsdom draws nothing: give every mark a box)
    for (const m of el.querySelectorAll("mark")) {
      m.getClientRects = () => [{}] as unknown as DOMRectList;
      m.getBoundingClientRect = () => ({ width: 10, height: 10, top: 0 }) as DOMRect;
    }
    expect(readerMarks(el)).toHaveLength(2);
    el.remove();
  });
});

describe("plan 394: a plain-text body's find across its links", () => {
  it("a phrase running into a link is one match, a mark per piece in one group, the first counting", () => {
    const parts = markTextParts(["Write to ", "ana@acme.example", " today"], phrase("to ana@acme"), "s");
    expect(parts[0]).toEqual([{ text: "Write ", hit: false }, { text: "to ", hit: true, group: "s0", first: true }]);
    expect(parts[1]).toEqual([{ text: "ana@acme", hit: true, group: "s0", first: false }, { text: ".example", hit: false }]);
    expect(parts[2]).toBeNull();
  });

  it("never across the reply and its history", () => {
    const parts = markTextParts(["see you", " then", "see you"], phrase("then see"), "s", [2]);
    expect(parts.every((p) => p === null)).toBe(true);
  });

  it("parts that don't spell the text read (a normalization changed it) mark nothing, never move a link's text (Codex code review)", () => {
    expect(markTextParts(["Hello \u0344"], phrase("Hello"), "s")).toEqual([null]);
    expect(markTextParts(["Cafe\u0301 ", "https://example.com"], phrase("example"), "s").every((p) => p === null)).toBe(true);
  });
});

