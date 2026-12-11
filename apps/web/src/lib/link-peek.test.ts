// @vitest-environment jsdom
/** Plan 395: what the link line says, what a screen reader hears, and whose line it is. */
import { describe, expect, it, vi } from "vitest";
import { createLinkPeek, describeLink, describeLinks, destinationOf, sameSite, spokenDestination } from "./link-peek";
import { menuLink } from "./menu-link";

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
  });

  it("words that are an address on another site say so; the same site, a subdomain or www doesn't; bare words aren't read", () => {
    expect(web("https://evil.test/login", "https://bank.test/login")).toMatchObject({ host: "evil.test", not: "bank.test" });
    expect(web("https://evil.test/login", "www.bank.test")).toMatchObject({ not: "www.bank.test" });
    expect(web("https://secure.bank.test/login", "https://bank.test")?.not).toBeNull();
    expect(web("https://bank.test/", "www.bank.test")?.not).toBeNull();
    expect(web("https://bank.test.evil.test/", "https://bank.test")?.not).toBe("bank.test");
    expect(web("https://evil.test/", "bank.test")?.not).toBeNull();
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
    expect(spokenDestination(anchor('<a href="mailto:ana@x.test">Ana</a>'))).toBeNull();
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
