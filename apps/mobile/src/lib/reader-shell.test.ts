import { describe, expect, it } from "vitest";
import { configScript, picturesCall, readerShell } from "./reader-shell";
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

describe("the reader's WebView document (plan 377 §3)", () => {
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
