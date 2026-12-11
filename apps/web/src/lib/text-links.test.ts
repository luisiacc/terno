// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { mailtoLink } from "@terno/core";
import { linkifyHtml } from "./linkify-html";
import { linkPieces } from "./text-links";

const links = (text: string) => {
  const { pieces, hrefs } = linkPieces(text);
  return pieces.flatMap((p, i) => (hrefs[i] ? [[p, hrefs[i]]] : []));
};

describe("links in plain-text mail (plan 394)", () => {
  it("links http(s), www. as https and an address as mailto:, the text read as it was", () => {
    const text = "See https://acme.example/a, www.acme.example or write to ana@acme.example.";
    expect(links(text)).toEqual([["https://acme.example/a", "https://acme.example/a"], ["www.acme.example", "https://www.acme.example"], ["ana@acme.example", "mailto:ana@acme.example"]]);
    expect(linkPieces(text).pieces.join("")).toBe(text);
  });

  it("leaves a sentence's last punctuation and an unopened bracket outside, keeps one opened inside", () => {
    for (const end of [".", ",", ";", ":", "!", "?"]) expect(links(`Go to https://acme.example/x${end} now`)).toEqual([["https://acme.example/x", "https://acme.example/x"]]);
    expect(links("(see https://acme.example/x)")).toEqual([["https://acme.example/x", "https://acme.example/x"]]);
    expect(links("https://en.example/wiki/Foo_(bar).")).toEqual([["https://en.example/wiki/Foo_(bar)", "https://en.example/wiki/Foo_(bar)"]]);
    expect(links("<https://acme.example/x>")).toEqual([["https://acme.example/x", "https://acme.example/x"]]);
  });

  it("an address with a % in it goes to that address (Codex review)", () => {
    const [[, href]] = links("write to ana%team@acme.example") as [[string, string]];
    expect(mailtoLink(href)?.to).toBe("ana%team@acme.example");
  });

  it("an address starting with _ is the whole address (Codex code review)", () => {
    expect(links("write to _ops@acme.example.")).toEqual([["_ops@acme.example", "mailto:_ops@acme.example"]]);
    expect(links("_see_ https://acme.example")).toEqual([["https://acme.example", "https://acme.example"]]);
  });

  it("nothing in words, other schemes or a URL inside a word", () => {
    expect(links("nothing here, javascript:alert(1), ahttps://x.example, www.santo")).toEqual([]);
  });
});

describe("links written as text in HTML mail (plan 394)", () => {
  const linkify = (html: string) => {
    const { body } = new DOMParser().parseFromString(`<!doctype html><body>${html}`, "text/html");
    linkifyHtml(body);
    return body;
  };

  it("links text URLs and addresses, the same text shown", () => {
    const body = linkify("<p>Docs at https://acme.example/docs. Questions: <b>ana@acme.example</b></p>");
    expect([...body.querySelectorAll("a")].map((a) => [a.textContent, a.getAttribute("href")])).toEqual([["https://acme.example/docs", "https://acme.example/docs"], ["ana@acme.example", "mailto:ana@acme.example"]]);
    expect(body.textContent).toBe("Docs at https://acme.example/docs. Questions: ana@acme.example");
  });

  it("never inside a link, a stylesheet, a title or a form control", () => {
    const body = linkify('<a href="https://x.example">https://y.example</a><title>www.t.example</title><textarea>www.u.example</textarea><button>ana@x.example</button><style>a{background:url(https://s.example)}</style>');
    expect(body.querySelectorAll("a")).toHaveLength(1);
  });

  it("not a URL a neighbouring element carries on (it would be cut short); a period after one is fine", () => {
    expect(linkify("<p>https://acme.example/<b>reset</b></p>").querySelectorAll("a")).toHaveLength(0);
    expect(linkify("<p><b>https://acme.example</b>.</p>").querySelector("a")?.getAttribute("href")).toBe("https://acme.example");
    expect(linkify("<p>https://acme.example<br>next line</p>").querySelector("a")?.getAttribute("href")).toBe("https://acme.example");
  });

  it("a URL another element carries on past punctuation isn't cut short; one ending its block links (Codex code review)", () => {
    expect(linkify("<p>https://example.com<span>.au/reset</span></p>").querySelectorAll("a")).toHaveLength(0);
    expect(linkify("<p>https://acme.example</p><span>Thanks</span>").querySelector("a")?.getAttribute("href")).toBe("https://acme.example");
    expect(linkify("<p>Write to _ops@acme.example</p>").querySelector("a")?.getAttribute("href")).toBe("mailto:_ops@acme.example");
    // (round 2) the punctuation the URL's own text ends in carries on into the next element
    expect(linkify("<p><span>https://example.com.</span><b>au</b></p>").querySelectorAll("a")).toHaveLength(0);
    expect(linkify("<p><span>https://example.com.</span> <b>Next</b></p>").querySelector("a")?.getAttribute("href")).toBe("https://example.com");
  });

  it("leaves text with nothing to link as it is", () => {
    const body = linkify("<p>Hola, nada que enlazar.</p>");
    expect(body.innerHTML).toBe("<p>Hola, nada que enlazar.</p>");
  });
});
