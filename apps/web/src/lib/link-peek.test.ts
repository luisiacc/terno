// @vitest-environment jsdom
/** Plan 395: what the link line says, what a screen reader hears, and whose line it is. */
import { describe, expect, it, vi } from "vitest";
import { createLinkPeek, describeLink, describeLinks, destinationOf, sameSite, spokenDestination } from "./link-peek";
import { menuLink } from "@terno/reader/menu-link";

const web = (href: string, words = "Read more") => describeLink(menuLink(href), words);
const anchor = (html: string): HTMLAnchorElement => {
  const div = document.createElement("div");
  div.innerHTML = html;
  return div.querySelector("a")!;
};

describe("where a link goes", () => {
  it("the host, then the rest; the scheme only when it isn't encrypted; a site's root has no rest", () => {
    expect(web("https://example.test/a/b?c=1#d")).toEqual({ scheme: null, host: "example.test", rest: "/a/b?c=1#d", not: null });
    expect(web("https://example.test/")).toMatchObject({ host: "example.test", rest: "" });
    expect(web("http://example.test/x")).toMatchObject({ scheme: "http://", host: "example.test", rest: "/x" });
    // a port that isn't the default is part of where it goes
    expect(web("https://example.test:8443/x")).toMatchObject({ host: "example.test:8443" });
  });

  it("never a user part as the host, and a non-ASCII name in its ASCII form", () => {
    expect(web("https://bank.test@evil.test/login")).toMatchObject({ host: "evil.test", rest: "/login" });
    expect(web("https://bаnk.test/")?.host).toMatch(/^xn--/);
  });

  it("an address to write to; nothing for what a click ignores", () => {
    expect(describeLink(menuLink("mailto:ana@x.test?subject=Hi"), "Write")).toEqual({ scheme: null, host: "ana@x.test", rest: "", not: null });
    expect(describeLink(menuLink("javascript:void(0)"), "x")).toBeNull();
    expect(describeLink(menuLink("ftp://x.test/file"), "x")).toBeNull();
    expect(destinationOf(anchor('<a href="#top">Top</a>'))).toBeNull();
    expect(destinationOf(anchor('<a href="">Here</a>'))).toBeNull();
    // (Codex code review) a link without a scheme opens with the page's, as the click reads it
    expect(destinationOf(anchor('<a href="//docs.test/guide">Guide</a>'))).toMatchObject({ host: "docs.test", rest: "/guide" });
  });

  it("words that are an address on another site say so; the same site, a subdomain or www doesn't; bare words aren't read", () => {
    expect(web("https://evil.test/login", "https://bank.test/login")).toMatchObject({ host: "evil.test", not: "bank.test" });
    expect(web("https://evil.test/login", "www.bank.test")).toMatchObject({ not: "www.bank.test" });
    expect(web("https://secure.bank.test/login", "https://bank.test")?.not).toBeNull();
    expect(web("https://bank.test/", "www.bank.test")?.not).toBeNull();
    expect(web("https://bank.test.evil.test/", "https://bank.test")?.not).toBe("bank.test");
    expect(web("https://evil.test/", "bank.test")?.not).toBeNull();
    // (Codex code review) an address with a caption after it
    expect(web("https://evil.test/", "www.bank.test — sign in")?.not).toBe("www.bank.test");
    // (round 2) prose punctuation after it isn't part of it
    expect(web("https://www.example.test/", "www.example.test, our help site")?.not).toBeNull();
    expect(sameSite("www.Bank.test", "bank.test")).toBe(true);
    expect(sameSite("notbank.test", "bank.test")).toBe(false);
  });
});

describe("what a screen reader hears", () => {
  it("where a page goes unless its name says it; a mismatch always; nothing for an address", () => {
    expect(spokenDestination(anchor('<a href="https://www.example.test/x">Read more</a>'))).toBe("Goes to example.test");
    expect(spokenDestination(anchor('<a href="https://example.test/x">https://example.test/x</a>'))).toBeNull();
    expect(spokenDestination(anchor('<a href="https://example.test/x" aria-label="Open example.test">Go</a>'))).toBeNull();
    expect(spokenDestination(anchor('<a href="https://evil.test/">https://bank.test</a>'))).toBe("Goes to evil.test, not bank.test");
    // (Codex code review) an address to write to is said too, unless its words are the address
    expect(spokenDestination(anchor('<a href="mailto:ana@x.test">Ana</a>'))).toBe("New message to ana@x.test");
    expect(spokenDestination(anchor('<a href="mailto:ana@x.test">ana@x.test</a>'))).toBeNull();
  });

  it("Codex code review: a mail's own aria-describedby, heard instead, goes when the link gets its destination", () => {
    const a = anchor('<a href="https://evil.test/" aria-describedby="note">View invoice</a>');
    describeLinks(a.parentElement!);
    expect(a.getAttribute("aria-description")).toBe("Goes to evil.test");
    expect(a.hasAttribute("aria-describedby")).toBe(false);
  });

  it("a mail can't describe its own link: its description is replaced, or taken away", () => {
    const div = document.createElement("div");
    div.innerHTML = '<a id="a" href="https://evil.test/" aria-description="Goes to bank.test">Pay</a><a id="b" href="https://ok.test/" aria-description="lies">ok.test</a>';
    describeLinks(div);
    expect(div.querySelector("#a")!.getAttribute("aria-description")).toBe("Goes to evil.test");
    expect(div.querySelector("#b")!.hasAttribute("aria-description")).toBe(false);
  });
});

describe("whose line it is", () => {
  const link = web("https://example.test/")!;
  const other = web("https://other.test/")!;

  it("hover wins over focus; each goes only by the element that set it; the last one is kept to fade out", () => {
    const peek = createLinkPeek();
    const a = document.createElement("a"), b = document.createElement("a");
    const heard = vi.fn();
    peek.subscribe(heard);
    peek.show("focus", a, link);
    peek.show("hover", b, other);
    expect(peek.get().shown).toBe(other);
    // the same link again (its own children) is no news
    peek.show("hover", b, web("https://other.test/")!);
    expect(heard).toHaveBeenCalledTimes(2);
    peek.hide("hover", a);
    expect(peek.get().shown).toBe(other);
    peek.hide("hover", b);
    expect(peek.get().shown).toBe(link);
    peek.hideHover();
    expect(peek.get().shown).toBe(link);
    peek.hide("focus", a);
    expect(peek.get()).toEqual({ shown: null, last: link });
  });

  it("Codex code review: Tab to a link with the pointer resting on another says the one Enter opens; the pointer moving says its own again", () => {
    const peek = createLinkPeek();
    const a = document.createElement("a"), b = document.createElement("a"), c = document.createElement("a");
    peek.show("hover", a, link);
    peek.show("focus", b, other);
    expect(peek.get().shown).toBe(other);
    peek.show("hover", c, link);
    expect(peek.get().shown).toBe(link);
    peek.hide("hover", c);
    expect(peek.get().shown).toBe(other);
    // round 2: Tab away, then the pointer moving on the link it rests on says that link again
    peek.show("hover", c, link);
    peek.show("focus", a, other);
    expect(peek.get().shown).toBe(other);
    peek.pointerMoved();
    expect(peek.get().shown).toBe(link);
  });

  it("a scroll takes the hovered one only; a document or body going takes only what its links set", () => {
    const peek = createLinkPeek();
    const doc = document.implementation.createHTMLDocument("mail");
    const inMail = doc.createElement("a");
    const body = document.createElement("div");
    const inText = document.createElement("a");
    body.append(inText);
    peek.show("hover", inMail, other);
    peek.show("focus", inText, link);
    peek.hideHover();
    expect(peek.get().shown).toBe(link);
    peek.show("hover", inMail, other);
    peek.forget(doc);
    expect(peek.get().shown).toBe(link);
    peek.forget(body);
    expect(peek.get().shown).toBeNull();
  });
});
