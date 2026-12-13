import { describe, expect, it } from "vitest";
import { MIN_WORDS, readMinutes, SCAN, wordsOf } from "./read-time";

const words = (n: number) => Array.from({ length: n }, (_, i) => `word${i}`).join(" ");
const body = (o: { bodyText?: string | null; bodyHtml?: string | null; bodyState?: "none" | "partial" | "full" }) => ({ bodyText: null, bodyHtml: null, bodyState: "full" as const, ...o });

describe("reading time (plan 440)", () => {
  it("counts the text part's words, rounding up at 230 a minute", () => {
    expect(readMinutes(body({ bodyText: words(230) }))).toBe(1);
    expect(readMinutes(body({ bodyText: words(231) }))).toBe(2);
    expect(readMinutes(body({ bodyText: words(1400), bodyHtml: `<p>${words(10)}</p>` }))).toBe(7);
  });

  it("counts an HTML body's words without its tags, styles, scripts, comments or entities", () => {
    const html = `<html><head><title>t t t</title><style>.a { color: red } p { margin: 0 }</style></head><body><!-- a b c --><script>var x = 1 + 2;</script><p class="x">One&nbsp;two</p><div>three, it’s four-five 6</div></body></html>`;
    expect(wordsOf(null, html)).toBe(6);
    // a blank text part is no text part
    expect(wordsOf("  \n ", html)).toBe(6);
  });

  it("an inline tag joins what it splits, a block one parts; an apostrophe's entity stays in its word (Codex's critique, 5)", () => {
    expect(wordsOf(null, "inter<em>national</em> rock&rsquo;n&rsquo;roll it&#39;s")).toBe(3);
    expect(wordsOf(null, "end<br>start<p>next</p>row<td>cell")).toBe(5);
  });

  it("Chinese, Japanese and Korean count by character, two to a word, beside the words around them", () => {
    expect(wordsOf("東京の天気は晴れです", null)).toBe(5);
    expect(wordsOf("Terno 東京の天気 news", null)).toBe(5);
  });

  it("past the bound it reads the start and scales, so a huge body costs what a long one does (Codex's critique, 6)", () => {
    const huge = `<p>${"word ".repeat(SCAN / 5)}</p>`.repeat(3);
    expect(wordsOf(null, huge)).toBeGreaterThan((SCAN / 5) * 2.9);
    expect(wordsOf(null, huge)).toBeLessThan((SCAN / 5) * 3.1);
  });

  it("none for a short body, a missing one, one not here yet or only part here (Codex's critique, 4)", () => {
    expect(readMinutes(body({ bodyText: words(MIN_WORDS - 1) }))).toBeNull();
    expect(readMinutes(body({ bodyText: words(MIN_WORDS) }))).toBe(1);
    expect(readMinutes(body({}))).toBeNull();
    expect(readMinutes(body({ bodyText: words(900), bodyState: "none" }))).toBeNull();
    expect(readMinutes(body({ bodyText: words(900), bodyState: "partial" }))).toBeNull();
  });

  it("character references read as what they stand for: an accented letter, a numbered character (Astra's code review, 5)", () => {
    expect(wordsOf(null, "informaci&oacute;n ".repeat(120))).toBe(120);
    expect(wordsOf(null, "&#26085;".repeat(150))).toBe(75);
    expect(wordsOf(null, "caf&#xe9; &amp; t&eacute; R&D")).toBe(4);
  });

  it("a style the cut leaves open isn't words, nor are unclosed tags that never end (Astra's code review, 1, 4)", () => {
    const html = `<p>Hi</p><style>${"a { b: c } ".repeat(SCAN / 6)}</style>`;
    expect(wordsOf(null, html)).toBeLessThan(5);
    expect(readMinutes(body({ bodyHtml: html }))).toBeNull();
    expect(wordsOf(null, `${"<style>".repeat(20_000)}Hi`)).toBe(0);
    expect(wordsOf(null, `Hi <!-- ${"x ".repeat(1000)}`)).toBe(1);
  });

  it("a text part of spaces alone is no text part, however long", () => {
    expect(wordsOf(" ".repeat(SCAN * 2), `<p>${words(100)}</p>`)).toBe(100);
  });
});
