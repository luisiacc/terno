import { describe, expect, it } from "vitest";
import { allowsLoad, configScript, pageKey, picturesCall, readerShell } from "./reader-shell";
import type { ReaderConfig } from "./reader-protocol";

const colors = { bg: "#fff", fg: "#000", quiet: "#666", link: "#00f" };
const config = {
  html: '<p>a' + String.fromCharCode(0x2028) + 'b</p><script>alert(1)</script>"</script>',
  folded: true,
  appearance: "auto",
  dark: false,
  original: false,
  colors: { themed: colors, paper: colors },
  font: '17px/1.45 -apple-system,"SF Pro"',
  gutter: 20,
} as unknown as ReaderConfig;

describe("the reader's WebView document (plan 397 §3)", () => {
  it("holds remote pictures back until allowed; mail runs no script either way", () => {
    expect(readerShell(false, config.font)).not.toMatch(/img-src[^;]*https/);
    expect(readerShell(true, config.font)).toMatch(/img-src[^;]*https/);
    for (const allow of [false, true]) expect(readerShell(allow, config.font)).not.toMatch(/script-src[^;]*'unsafe|script-src \*/);
    // the font's quotes stay inside its attribute
    expect(readerShell(false, config.font)).toContain('style="--m-font:17px/1.45 -apple-system,&quot;SF Pro&quot;"');
  });

  it("hands the page its message as data, whatever the mail holds", () => {
    const script = configScript(config);
    expect(script).not.toContain(String.fromCharCode(0x2028));
    const page: Record<string, unknown> = {};
    new Function("window", script)(page);
    expect(page.__ternoReader).toEqual(config);
  });

  it("hands the page its pictures in order", () => {
    let got: unknown = null;
    const page = { __ternoPictures: (s: unknown) => (got = s) };
    new Function("window", picturesCall(["data:image/png;base64,AA", null]))(page);
    expect(got).toEqual(["data:image/png;base64,AA", null]);
  });
});

describe("the page a message's WebView shows (Astra's review of step 3)", () => {
  const base = { messageId: 1, html: "<p>hello</p>", remote: false, inline: false, folded: true, original: false, dark: false, appearance: "auto" as const, crashes: 0 };

  // 1: only the shell loads; a link, a form or a script's navigation never does
  it("loads nothing but its own page", () => {
    expect(allowsLoad("about:blank")).toBe(true);
    for (const url of ["https://example.com", "http://x", "file:///etc/hosts", "data:text/html,x", "javascript:alert(1)", "about:srcdoc"]) expect(allowsLoad(url), url).toBe(false);
  });

  // 8, 9, 12: a new body, pictures taken back, a page the system took away: each a new page
  it("is another page for anything it can't take in place", () => {
    const key = pageKey(base);
    expect(pageKey({ ...base })).toBe(key);
    expect(pageKey({ ...base, html: "<p>hellO</p>" })).not.toBe(key);
    expect(pageKey({ ...base, inline: true })).not.toBe(key);
    expect(pageKey({ ...base, remote: true })).not.toBe(key);
    expect(pageKey({ ...base, crashes: 1 })).not.toBe(key);
    expect(pageKey({ ...base, appearance: "paper" })).not.toBe(key);
  });

  it("a full message's page can be zoomed; a message's in the conversation can't", () => {
    expect(readerShell(false, "x", true)).toContain("maximum-scale=5");
    expect(readerShell(false, "x")).not.toContain("maximum-scale=5");
  });
});
