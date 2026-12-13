// @vitest-environment jsdom
import { messageDate } from "@terno/client/format";
import { t } from "@terno/i18n";
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Plan 440: a newsletter's byline, with the real opener (`usePersonMenu`) and the real menu store: the face and name open
 * the card (a tap unfelt, a long press felt), the reading time and the date are words, none of it acts in a preview, no
 * card for your own, the date under the name at the accessibility sizes.
 */
type Pressed = { onPress?: () => void; onLongPress?: () => void };
type Laid = (e: { nativeEvent: { layout: { width: number } } }) => void;
const h = vi.hoisted(() => ({ pressables: new Map<string, Pressed>(), laid: new Map<string, Laid>(), copied: [] as string[], held: 0, fontScale: 1, boot: { accounts: [{ id: 1, email: "me@mine.test" }], settings: {}, devAi: null } }));

vi.mock("react-native", () => {
  type P = Pressed & { children?: ReactNode; accessibilityLabel?: string; style?: unknown; onLayout?: Laid; importantForAccessibility?: string; pointerEvents?: string };
  // what's laid out is kept by its words (a Text) or "line" (the byline's first line), for a test to give it a width
  const words = (c: ReactNode) => (typeof c === "string" ? c : "line");
  return {
    Platform: { OS: "ios" },
    StyleSheet: { create: <T,>(s: T) => s },
    View: (p: P) => {
      if (p.onLayout) h.laid.set(words(p.children), p.onLayout);
      return createElement("div", { "data-under": JSON.stringify(p.style ?? null).includes("marginStart") ? "true" : undefined, "data-through": p.pointerEvents === "none" ? "true" : undefined }, p.children);
    },
    Text: (p: P) => {
      if (p.onLayout) h.laid.set(words(p.children), p.onLayout);
      return createElement("span", { "aria-label": p.accessibilityLabel, "aria-hidden": p.importantForAccessibility === "no" ? "true" : undefined }, p.children);
    },
    Pressable: (p: P) => {
      h.pressables.set(p.accessibilityLabel ?? "", p);
      return createElement("button", { "aria-label": p.accessibilityLabel, onClick: p.onPress }, p.children);
    },
    useWindowDimensions: () => ({ fontScale: h.fontScale }),
    AccessibilityInfo: { announceForAccessibility: () => {} },
  };
});
vi.mock("expo-clipboard", () => ({ setStringAsync: async (s: string) => (h.copied.push(s), true) }));
vi.mock("expo-router", () => ({ useRouter: () => ({ push: () => {} }) }));
vi.mock("../client-context", () => ({ useClient: () => "client" }));
vi.mock("../lib/boot", () => ({ useBoot: () => h.boot }));
vi.mock("../lib/space", () => ({ useSpace: () => ({ ids: [1, 2], people: { accounts: [2] } }) }));
vi.mock("../lib/composer", () => ({ composer: { open: () => {} } }));
vi.mock("../lib/haptics", () => ({ haptic: { held: () => void h.held++, copied: () => {} } }));
vi.mock("../lib/use-rpc", () => ({ useRpc: () => ({ data: undefined, error: null }) }));
vi.mock("@terno/client/ai-offer", () => ({ aiFeaturesOffered: () => true }));
vi.mock("../theme", () => ({ usePalette: () => ({}), metrics: { gutter: 16 } }));
vi.mock("./action-sheet", () => ({ useMenuSheetClose: () => (then: () => void) => then() }));
vi.mock("./avatar", () => ({ Avatar: () => null, colorOf: () => 1 }));
vi.mock("./icon", () => ({ Icon: () => null }));
vi.mock("./kit", () => ({ ripple: () => ({}), showsPressed: () => false }));
vi.mock("./type", () => ({ type: {} }));

const { Byline, articleOf } = await import("./reader-byline");
const { menuSheet } = await import("./menu-store");

const DATE = Date.UTC(2026, 11, 10);
const article = Array.from({ length: 1200 }, (_, i) => `w${i}`).join(" ");
const message = (o: Record<string, unknown> = {}) => ({ id: 31, threadId: 9, accountId: 2, isSent: false, date: DATE, snippet: "", bodyText: article, bodyHtml: null, bodyState: "full", from: { name: "Field Notes", email: "hello@fieldnotes.test" }, ...o }) as never;
const mine = (email: string) => email === "me@mine.test";
const PERSON = (name: string) => h.pressables.get(t("mobile.reader.person", { name }));

let root: Root;
let host: HTMLElement;
const render = (m = message(), inert = false) => {
  h.pressables.clear();
  return act(async () => root.render(createElement(Byline, { message: m, personTab: "mail", mine, inert })));
};

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement("div");
  root = createRoot(host);
  h.held = 0;
  h.copied.length = 0;
  h.fontScale = 1;
  menuSheet.clear();
});
afterEach(() => act(() => root.unmount()));

describe("plan 440: a newsletter's byline", () => {
  it("the name, the reading time and the date; the name opens the card on a tap (unfelt) or a long press (felt)", async () => {
    await render();
    expect(host.textContent).toBe(`Field Notes·${t("mobile.reader.readTime", { count: 6 })}${messageDate(DATE)}`);
    await act(async () => PERSON("Field Notes")!.onPress!());
    expect(menuSheet.current()?.entries.map((e) => e.key)).toContain("copy");
    expect(h.held).toBe(0);
    menuSheet.clear();
    await act(async () => PERSON("Field Notes")!.onLongPress!());
    expect(menuSheet.current()).not.toBeNull();
    expect(h.held).toBe(1);
  });

  it("no reading time for a short one or one whose body isn't here; a nameless sender is their address", async () => {
    await render(message({ bodyText: "Thanks for your order.", from: { name: "", email: "news@shop.test" } }));
    expect(host.textContent).toBe(`news@shop.test${messageDate(DATE)}`);
    await render(message({ bodyState: "none" }));
    expect(host.textContent).not.toContain("·");
  });

  it("a preview (inert): no button; your own (no card): the name copies the address, and reads Copied (Codex's critique, 7)", async () => {
    await render(message(), true);
    expect(h.pressables.size).toBe(0);
    await render(message({ from: { name: "Me", email: "me@mine.test" } }));
    expect(PERSON("Me")).toBeUndefined();
    await act(async () => h.pressables.get(t("mobile.reader.copyAddress", { address: "me@mine.test" }))!.onPress!());
    await act(async () => await new Promise((r) => setTimeout(r, 0)));
    expect(h.copied).toEqual(["me@mine.test"]);
    expect(host.textContent).toContain(t("mobile.copied"));
  });

  it("the dot is never said, on either line (Astra's code review, 6)", async () => {
    for (const scale of [1, 1.6]) {
      h.fontScale = scale;
      await render();
      const dots = [...host.querySelectorAll("span")].filter((s) => s.textContent?.includes("·"));
      expect(dots.map((d) => [d.textContent, d.getAttribute("aria-hidden")])).toEqual([["·", "true"]]);
    }
  });

  it("at the accessibility sizes the reading time and the date take the second line, the name keeping the first (Codex's critique, 8)", async () => {
    const span = (words: string) => [...host.querySelectorAll("span")].find((s) => s.textContent === words)!;
    const read = t("mobile.reader.readTime", { count: 6 });
    h.fontScale = 1.6;
    await render();
    expect(span(read).closest("[data-under]")).not.toBeNull();
    expect(span(messageDate(DATE)).closest("[data-under]")).not.toBeNull();
    expect(span("Field Notes").closest("[data-under]")).toBeNull();
    // the second line lets touches through to the name over it (Astra's code review, 3)
    expect(span(read).closest("[data-through]")).not.toBeNull();
    h.fontScale = 1;
    await render();
    expect(span(messageDate(DATE)).closest("[data-under]")).toBeNull();
  });

  it("where the reading time and the date would leave the name too little room, they take the second line (Astra's code review, 2)", async () => {
    const span = (words: string) => [...host.querySelectorAll("span")].find((s) => s.textContent === words)!;
    const read = t("mobile.reader.readTime", { count: 6 });
    const lay = (key: string, width: number) => act(async () => h.laid.get(key)!({ nativeEvent: { layout: { width } } }));
    await render();
    await lay(read, 90);
    await lay(messageDate(DATE), 80);
    await lay("line", 390);
    expect(span(read).closest("[data-under]")).toBeNull();
    await lay("line", 300);
    expect(span(read).closest("[data-under]")).not.toBeNull();
    // measured the same there: no going back and forth
    await lay(read, 90);
    expect(span(read).closest("[data-under]")).not.toBeNull();
  });

  it("an article is one message the backend calls a newsletter; a reply, or an older backend's answer, isn't", () => {
    const one = [message()] as never[];
    expect(articleOf({ messages: one, newsletter: true })).toBe(true);
    expect(articleOf({ messages: [...one, message({ id: 32 })] as never[], newsletter: true })).toBe(false);
    expect(articleOf({ messages: one })).toBe(false);
    expect(articleOf({ messages: one, newsletter: false })).toBe(false);
  });
});
