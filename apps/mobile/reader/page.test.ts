// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CONFIG_GLOBAL, type ReaderConfig, type ReaderEvent } from "../src/lib/reader-protocol";
import { start } from "./page";

const colors = { bg: "#ffffff", fg: "#111111", quiet: "#666666", link: "#0000ee", mark: "#ffee00", card: "#ffffff", border: "#dddddd" };
const config = (html: string, over: Partial<ReaderConfig> = {}): ReaderConfig => ({ html, folded: true, appearance: "auto", dark: false, original: false, colors: { themed: colors, paper: colors }, font: "17px system-ui", gutter: 20, full: false, ...over });

let posted: ReaderEvent[] = [];
const page = window as unknown as Record<string, unknown>;

/** the shell as the screen writes it, then the page's run with this message */
function open(c: ReaderConfig) {
  document.body.innerHTML = "<div data-terno-flow></div>";
  page[CONFIG_GLOBAL] = c;
  start();
}

describe("the phone's mail page (plan 377 §3)", () => {
  beforeEach(() => {
    posted = [];
    page.ReactNativeWebView = { postMessage: (m: string) => posted.push(JSON.parse(m) as ReaderEvent) };
    page.ResizeObserver = class {
      observe() {}
      disconnect() {}
    };
    Object.defineProperty(window.screen, "height", { value: 800, configurable: true });
    Object.defineProperty(window.screen, "width", { value: 400, configurable: true });
  });
  afterEach(() => {
    document.head.innerHTML = "";
  });

  it("says what it found, and its height, once written", () => {
    open(config('<p>Hello <img src="cid:logo@x"></p>'));
    expect(posted[0]).toMatchObject({ kind: "ready", designed: false, cids: ["cid:logo@x"] });
    expect(posted.some((e) => e.kind === "height")).toBe(true);
  });

  it("navigates nowhere: a link or an image map's area goes to the screen (Astra's step 3 review, 1)", () => {
    open(config('<p><a href="https://example.com/a">a</a></p><map name="m"><area shape="rect" coords="0,0,9,9" href="https://example.com/area"></map>'));
    for (const target of [document.querySelector("a")!, document.querySelector("area")!]) {
      const click = new MouseEvent("click", { bubbles: true, cancelable: true });
      target.dispatchEvent(click);
      expect(click.defaultPrevented).toBe(true);
    }
    // (each earlier run left its listener on the one document: a phone's page runs once)
    const hrefs = posted.filter((e) => e.kind === "link").map((e) => (e.kind === "link" && e.link.kind === "web" ? e.link.href : null));
    expect([...new Set(hrefs)]).toEqual(["https://example.com/a", "https://example.com/area"]);
  });

  it("holds the mail's viewport-relative lengths to the screen's (Astra's step 3 review, 10)", () => {
    open(config('<div style="height:100vh;min-height:50vmin">hero</div><p>footer</p>'));
    const hero = document.querySelector<HTMLElement>("[data-terno-flow] [style]")!;
    expect(hero.getAttribute("style")).toContain("height:800px");
    expect(hero.getAttribute("style")).toContain("min-height:200px");
  });

  it("the full view reports no height of its own: it scrolls", () => {
    open(config("<p>long</p>", { full: true }));
    expect(posted.map((e) => e.kind)).toEqual(["ready"]);
  });
});
