// @vitest-environment jsdom
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Plans 436 and 440: the top of the reader's page, with the real subject and the sender's header and byline stood in for
 * by markers. A newsletter's one message: the serif title, then its byline, no header; another's: the header, then the
 * subject; several: the subject alone. The subject keeps its place across them, and Ask's jump lands on the sender.
 */
type P = { children?: ReactNode; onPress?: () => void; importantForAccessibility?: string; accessibilityRole?: string; style?: unknown; onLayout?: (e: { nativeEvent: { layout: { y: number } } }) => void };
const h = vi.hoisted(() => ({ words: null as P | null, laid: [] as ((e: { nativeEvent: { layout: { y: number } } }) => void)[] }));
vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  StyleSheet: { create: <S,>(s: S) => s },
  View: (p: P) => {
    if (p.onLayout) h.laid.push(p.onLayout);
    return createElement("div", { "data-role": p.accessibilityRole }, p.children);
  },
  Text: (p: P) => {
    if (p.importantForAccessibility) h.words = p;
    return createElement("span", { "data-serif": JSON.stringify(p.style ?? null).includes("TITLE_TYPE") ? "true" : undefined }, p.children);
  },
}));
vi.mock("../theme", () => ({ usePalette: () => ({}) }));
// the title's type is the Subject tests' to check; here only where it shows
vi.mock("../lib/title-font", () => ({ titleFont: () => ({ style: { fontFamily: "TITLE_TYPE" }, bundled: true }) }));
vi.mock("./message-header", () => ({ MessageHeader: () => createElement("header", null, "HEADER") }));
vi.mock("./reader-byline", () => ({ Byline: () => createElement("address", null, "BYLINE") }));

const { ReaderTop } = await import("./reader-top");

const ORDER = "Your order (#PO-211-16227922289270331) is waiting";
const lead = { id: 31 } as never;
let root: Root;
let host: HTMLElement;
const render = (o: { lead?: unknown; article?: boolean; placed?: (y: number) => void; subject?: string } = {}) =>
  act(async () => root.render(createElement(ReaderTop, { subject: o.subject ?? ORDER, lead: (o.lead === undefined ? lead : o.lead) as never, article: o.article ?? false, placed: o.placed, personTab: "mail", mine: () => false, inert: false })));
const order = () => [...host.querySelectorAll("header, address, div[data-role='header']")].map((e) => (e.tagName === "HEADER" ? "header" : e.tagName === "ADDRESS" ? "byline" : e.querySelector("[data-serif]") ? "serif" : "subject"));

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement("div");
  root = createRoot(host);
  h.words = null;
  h.laid.length = 0;
});
afterEach(() => act(() => root.unmount()));

describe("the reader's top (plans 436, 440)", () => {
  it("a newsletter's one message: the serif title, then its one byline, no header", async () => {
    await render({ article: true });
    expect(order()).toEqual(["serif", "byline"]);
  });

  it("another one message: its header, then the subject; several: the subject alone", async () => {
    await render();
    expect(order()).toEqual(["header", "subject"]);
    await render({ lead: null, article: false });
    expect(order()).toEqual(["subject"]);
  });

  it("a subject shown whole stays whole when a reply turns the issue into a conversation (Codex's critique, 10)", async () => {
    await render({ article: true });
    expect(host.textContent).toContain("…0331");
    await act(async () => h.words!.onPress!());
    expect(host.textContent).toContain("16227922289270331");
    await render({ lead: null, article: false });
    expect(host.textContent).toContain("16227922289270331");
  });

  it("Ask's jump lands on the sender: the byline in a newsletter, the header otherwise", async () => {
    const placed = vi.fn();
    await render({ article: true, placed });
    expect(h.laid).toHaveLength(1);
    h.laid[0]!({ nativeEvent: { layout: { y: 120 } } });
    expect(placed).toHaveBeenCalledWith(120);
    expect(host.querySelector("address")!.parentElement!.tagName).toBe("DIV");
    h.laid.length = 0;
    await render({ placed });
    expect(h.laid).toHaveLength(1);
    expect(host.querySelector("header")!.parentElement!.tagName).toBe("DIV");
  });
});
