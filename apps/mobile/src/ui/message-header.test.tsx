// @vitest-environment jsdom
import { messageDate } from "@terno/client/format";
import { t } from "@terno/i18n";
import { act, createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Plan 422 (Astra's review, 7) and plan 436: a message's header in the reader, with the real opener (`usePersonMenu`), the
 * real menu store and the real copy (`useCopied`, over a mocked clipboard). The name and face open the card (a tap, a long
 * press), the address opens it on a tap and copies on a long press (plan 577), saying so in its place, a folded message folds on a tap and opens the card on a long press,
 * none of it in a preview, no card for your own. React Native's pressables are kept by their names, so a test can press,
 * hold or act on one, and the words shown are read from the page.
 */
type Slop = { top: number; bottom: number };
type Pressed = { onPress?: () => void; onLongPress?: () => void; onAccessibilityTap?: () => void; onAccessibilityAction?: (e: { nativeEvent: { actionName: string } }) => void; accessibilityActions?: { name: string; label: string }[]; hitSlop?: Slop; style?: { marginTop?: number } };
const h = vi.hoisted(() => ({
  pressables: new Map<string, Pressed>(),
  pushed: [] as unknown[],
  composed: [] as unknown[],
  copied: [] as string[],
  copiedWith: [] as unknown[],
  copies: true,
  announced: [] as string[],
  held: 0,
  felt: 0,
  offered: true,
  fontScale: 1,
  boot: { accounts: [{ id: 1, email: "me@mine.test" }], settings: {}, devAi: null },
}));

vi.mock("react-native", () => {
  type P = Pressed & { children?: ReactNode; accessibilityLabel?: string; accessibilityElementsHidden?: boolean };
  return {
    Platform: { OS: "ios" },
    StyleSheet: { create: <T,>(s: T) => s },
    View: (p: P) => createElement("div", { "aria-hidden": p.accessibilityElementsHidden ? "true" : undefined }, p.children),
    Text: (p: P) => createElement("span", null, p.children),
    Pressable: (p: P) => {
      h.pressables.set(p.accessibilityLabel ?? "", p);
      return createElement("button", { "aria-label": p.accessibilityLabel, onClick: p.onPress }, p.children);
    },
    useWindowDimensions: () => ({ fontScale: h.fontScale }),
    AccessibilityInfo: { announceForAccessibility: (s: string) => void h.announced.push(s) },
  };
});
vi.mock("expo-clipboard", () => ({ setStringAsync: async (s: string, o: unknown) => (h.copied.push(s), h.copiedWith.push(o), h.copies) }));
vi.mock("expo-router", () => ({ useRouter: () => ({ push: (to: unknown) => h.pushed.push(to) }) }));
vi.mock("../client-context", () => ({ useClient: () => "client" }));
vi.mock("../lib/boot", () => ({ useBoot: () => h.boot }));
vi.mock("../lib/space", () => ({ useSpace: () => ({ ids: [1, 2], people: { accounts: [2] } }) }));
vi.mock("../lib/composer", () => ({ composer: { open: (...a: unknown[]) => void h.composed.push(a) } }));
vi.mock("../lib/haptics", () => ({ haptic: { held: () => void h.held++, copied: () => void h.felt++ } }));
vi.mock("../lib/use-rpc", () => ({ useRpc: () => ({ data: undefined, error: null }) }));
vi.mock("@terno/client/ai-offer", () => ({ aiFeaturesOffered: () => h.offered }));
vi.mock("../theme", () => ({ usePalette: () => ({}), metrics: { gutter: 16 }, markOf: () => "#000" }));
vi.mock("./action-sheet", () => ({ useMenuSheetClose: () => (then: () => void) => then() }));
vi.mock("./avatar", () => ({ Avatar: () => null, colorOf: () => 1 }));
vi.mock("./icon", () => ({ Icon: () => null }));
vi.mock("./kit", () => ({ ripple: () => ({}), showsPressed: () => false }));
vi.mock("./type", () => ({ type: {} }));

const { MessageHeader } = await import("./message-header");
const { menuSheet, useOwnedMenu } = await import("./menu-store");
const { PersonMenuOwner } = await import("./person-card");
const { snack } = await import("./snack-store");
const { personHref } = await import("../routes");

const FOLD = (name: string) => [...h.pressables.entries()].find(([k]) => k.startsWith(`${name}, `))?.[1];
const PERSON = (name: string) => h.pressables.get(t("mobile.reader.person", { name }));
const COPY = (address: string) => h.pressables.get(t("mobile.reader.copyAddress", { address }));
/** plan 577: a sender's address with a card: a tap opens it, a long press copies */
const ADDRESS = (address: string, name: string) => h.pressables.get(t("mobile.reader.addressCard", { address, name }));
const message = (o: Record<string, unknown> = {}) => ({ id: 31, threadId: 9, accountId: 2, isSent: false, to: [], cc: [], date: Date.UTC(2026, 11, 10), snippet: "See you Friday", from: { name: "Ana Ruiz", email: "ana@x.test" }, ...o }) as never;
const mine = (email: string) => email.toLowerCase() === "me@mine.test" || email === "alias@else.test";

let root: Root;
let host: HTMLElement;
const toggle = vi.fn();
type Shape = { open?: boolean; folds?: boolean; tab?: "mail" | null; inert?: boolean };
const render = (m = message(), { open = true, folds = true, tab = "mail", inert = false }: Shape = {}) => {
  h.pressables.clear();
  return act(async () => root.render(createElement(MessageHeader, { message: m, open, toggle: folds ? toggle : null, personTab: tab, mine, inert })));
};
const shown = () => menuSheet.current();
const settle = () => act(async () => await new Promise((r) => setTimeout(r, 0)));

beforeEach(() => {
  host = document.createElement("div");
  root = createRoot(host);
  h.pressables.clear();
  h.pushed.length = 0;
  h.composed.length = 0;
  h.copied.length = 0;
  h.copiedWith.length = 0;
  h.announced.length = 0;
  h.copies = true;
  h.held = 0;
  h.felt = 0;
  h.offered = true;
  h.fontScale = 1;
  toggle.mockClear();
  menuSheet.clear();
  snack.clear();
});
afterEach(() => act(() => root.unmount()));

describe("plan 436: who sent it opens their card", () => {
  it("a tap on the name (with the face) opens the card unfelt, a long press felt; neither folds or pushes", async () => {
    await render();
    await act(async () => PERSON("Ana Ruiz")!.onPress!());
    expect(shown()?.head && isValidElement(shown()!.head)).toBe(true);
    expect(h.held).toBe(0);
    menuSheet.clear();
    await act(async () => PERSON("Ana Ruiz")!.onLongPress!());
    expect(shown()).not.toBeNull();
    expect(h.held).toBe(1);
    expect(h.pushed).toEqual([]);
    expect(toggle).not.toHaveBeenCalled();
  });

  it("folded, the header folds on a tap and opens the card on a long press or VoiceOver's action; the name isn't its own button", async () => {
    await render(message(), { open: false });
    expect(PERSON("Ana Ruiz")).toBeUndefined();
    await act(async () => FOLD("Ana Ruiz")!.onPress!());
    expect(toggle).toHaveBeenCalledTimes(1);
    expect(shown()).toBeNull();
    await act(async () => FOLD("Ana Ruiz")!.onLongPress!());
    expect(shown()).not.toBeNull();
    menuSheet.clear();
    expect(FOLD("Ana Ruiz")!.accessibilityActions).toEqual([{ name: "person", label: t("mobile.reader.person", { name: "Ana Ruiz" }) }]);
    await act(async () => FOLD("Ana Ruiz")!.onAccessibilityAction!({ nativeEvent: { actionName: "person" } }));
    expect(shown()).not.toBeNull();
    expect(host.textContent).toContain("See you Friday");
    expect(host.textContent).not.toContain("ana@x.test");
  });

  it("VoiceOver: the fold acts on its own double tap and says it all; the words under it aren't met again (Astra's code review, 4)", async () => {
    await render(message(), { open: false });
    await act(async () => FOLD("Ana Ruiz")!.onAccessibilityTap!());
    expect(toggle).toHaveBeenCalledTimes(1);
    expect(h.pressables.has(`Ana Ruiz, ${messageDate(Date.UTC(2026, 11, 10))}, See you Friday`)).toBe(true);
    const span = (words: string) => [...host.querySelectorAll("span")].find((e) => e.textContent === words)!;
    for (const words of ["Ana Ruiz", messageDate(Date.UTC(2026, 11, 10)), "See you Friday"]) expect(span(words).closest("[aria-hidden]")).not.toBeNull();
    // the one message leading the page doesn't fold: its words are its own, and heard
    await render(message({ from: { name: "Me", email: "me@mine.test" } }), { folds: false });
    expect(host.querySelectorAll("[aria-hidden]").length).toBe(0);
  });

  it("the name's reach and the address's never meet: each takes at most half the gap between them (Astra's code review, 9)", async () => {
    await render();
    const name = PERSON("Ana Ruiz")!;
    const address = ADDRESS("ana@x.test", "Ana Ruiz")!;
    expect(name.hitSlop!.bottom + address.hitSlop!.top).toBeLessThanOrEqual(address.style!.marginTop!);
  });

  it("open, the rest of the header folds: the fold is a button beside the name and the address, not around them", async () => {
    await render();
    await act(async () => FOLD("Ana Ruiz")!.onPress!());
    expect(toggle).toHaveBeenCalledTimes(1);
    expect(FOLD("Ana Ruiz")!.onLongPress).toBeUndefined();
  });

  it("the card's entries: New message, Copy address, Open in People, each once the sheet has gone", async () => {
    await render();
    await act(async () => PERSON("Ana Ruiz")!.onLongPress!());
    const entries = shown()!.entries;
    expect(entries.map((e) => [e.label, e.after])).toEqual([
      [t("people.newMessage", { name: "Ana Ruiz" }), true],
      [t("people.copyAddress"), true],
      [t("people.openIn"), true],
    ]);
    entries[0]!.onPress!();
    await act(async () => entries[1]!.onPress!());
    entries[2]!.onPress!();
    expect(h.composed).toEqual([["client", { kind: "new", accountId: 2, to: "ana@x.test" }, h.boot.accounts, [1, 2]]]);
    expect(h.copied).toEqual(["ana@x.test"]);
    expect(h.pushed).toEqual([personHref("ana@x.test", "Ana Ruiz", "mail")]);
  });

  it("the card's Copy address that fails says so in a snack, since the card has gone (Astra's code review, 12)", async () => {
    h.copies = false;
    await render();
    await act(async () => PERSON("Ana Ruiz")!.onLongPress!());
    await act(async () => shown()!.entries.find((e) => e.key === "copy")!.onPress!());
    await settle();
    expect(snack.current()).toMatchObject({ text: t("mobile.copyFailed"), error: true });
    // said once, by the snack, never also by the copy
    expect(h.announced).toEqual([]);
  });

  it("without People (AI not offered): New message and Copy address, and a card that reads nothing (Astra's review, 1)", async () => {
    h.offered = false;
    await render();
    await act(async () => PERSON("Ana Ruiz")!.onLongPress!());
    expect(shown()!.entries.map((e) => e.key)).toEqual(["write", "copy"]);
    expect((shown()!.head as { props: { reads: boolean } }).props.reads).toBe(false);
  });

  it("none for your own (an identity of yours however it's spelled, an alias, one sent from here)", async () => {
    for (const m of [message({ from: { name: "Me", email: "ME@mine.test" } }), message({ from: { name: "Me", email: "alias@else.test" } }), message({ isSent: true, from: { name: "Me", email: "new@else.test" } })]) {
      await render(m);
      expect(PERSON("Me")).toBeUndefined();
      expect(FOLD("Me")!.onLongPress).toBeUndefined();
      await render(m, { open: false });
      expect(FOLD("Me")!.onLongPress).toBeUndefined();
      expect(FOLD("Me")!.accessibilityActions).toBeUndefined();
    }
  });

  it("the sheet closes when the message goes", async () => {
    await render();
    await act(async () => PERSON("Ana Ruiz")!.onLongPress!());
    expect(shown()).not.toBeNull();
    await act(async () => root.render(null));
    expect(shown()).toBeNull();
  });

  it("in the reader the card is the conversation's: the header going (a reply took the lead's place) keeps it; the conversation going closes it (Astra's code review, 7)", async () => {
    function Conversation({ header }: { header: boolean }) {
      const cards = useOwnedMenu(9);
      return createElement(PersonMenuOwner.Provider, { value: cards }, header ? createElement(MessageHeader, { message: message(), open: true, toggle: null, personTab: "mail", mine }) : null);
    }
    await act(async () => root.render(createElement(Conversation, { header: true })));
    await act(async () => PERSON("Ana Ruiz")!.onLongPress!());
    expect(shown()).not.toBeNull();
    await act(async () => root.render(createElement(Conversation, { header: false })));
    expect(shown()).not.toBeNull();
    await act(async () => root.render(null));
    expect(shown()).toBeNull();
  });
});

describe("plan 436, plan 577: their address opens the card, a long press copies", () => {
  it("a tap opens their card, unfelt, carrying who the message went to; it never folds or copies", async () => {
    const to = [{ name: "Me", email: "me@mine.test" }];
    const cc = [{ name: "", email: "bo@x.test" }];
    await render(message({ to, cc }));
    expect(COPY("ana@x.test")).toBeUndefined();
    await act(async () => ADDRESS("ana@x.test", "Ana Ruiz")!.onPress!());
    const head = shown()!.head as ReactElement<{ delivered: unknown }>;
    expect(head.props.delivered).toEqual({ to, cc, account: null });
    expect(h.held).toBe(0);
    expect(h.copied).toEqual([]);
    expect(toggle).not.toHaveBeenCalled();
  });

  it("the card names the account it came to only where there's more than one", async () => {
    const work = { id: 2, email: "me@work.test", displayName: "Work", color: "rose" };
    h.boot = { ...h.boot, accounts: [{ id: 1, email: "me@mine.test" }, work] as never };
    try {
      await render(message({ to: [{ name: "", email: "me@work.test" }], cc: [] }));
      await act(async () => PERSON("Ana Ruiz")!.onPress!());
      expect((shown()!.head as ReactElement<{ delivered: { account: unknown } }>).props.delivered.account).toEqual({ email: "me@work.test", displayName: "Work", color: "rose" });
    } finally {
      h.boot = { ...h.boot, accounts: [{ id: 1, email: "me@mine.test" }] };
    }
  });

  it("a long press or VoiceOver's action copies it, felt and said, and the line reads Copied in its place; it never folds", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      await render();
      expect(host.textContent).toContain("ana@x.test");
      await act(async () => ADDRESS("ana@x.test", "Ana Ruiz")!.onLongPress!());
      await act(async () => await Promise.resolve());
      expect(h.copied).toEqual(["ana@x.test"]);
      // kept on this phone: never Universal Clipboard, never Android's clipboard preview (Astra's code review, 3)
      expect(h.copiedWith).toEqual([{ ios: { localOnly: true }, android: { isSensitive: true } }]);
      expect(h.felt).toBe(1);
      expect(h.announced).toEqual([t("mobile.copied")]);
      expect(host.textContent).toContain(t("mobile.copied"));
      expect(host.textContent).not.toContain("ana@x.test");
      expect(shown()).toBeNull();
      await act(async () => void vi.advanceTimersByTime(1500));
      expect(host.textContent).toContain("ana@x.test");
      const address = ADDRESS("ana@x.test", "Ana Ruiz")!;
      expect(address.accessibilityActions).toEqual([{ name: "copy", label: t("people.copyAddress") }]);
      await act(async () => address.onAccessibilityAction!({ nativeEvent: { actionName: "copy" } }));
      await act(async () => await Promise.resolve());
      expect(h.copied).toEqual(["ana@x.test", "ana@x.test"]);
      expect(toggle).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("a copy that fails says so, unfelt", async () => {
    h.copies = false;
    await render();
    await act(async () => ADDRESS("ana@x.test", "Ana Ruiz")!.onLongPress!());
    await settle();
    expect(h.felt).toBe(0);
    expect(h.announced).toEqual([t("mobile.copyFailed")]);
    expect(host.textContent).toContain(t("mobile.copyFailed"));
  });

  it("your own address copies too", async () => {
    await render(message({ from: { name: "Me", email: "me@mine.test" } }));
    await act(async () => COPY("me@mine.test")!.onPress!());
    await settle();
    expect(h.copied).toEqual(["me@mine.test"]);
  });

  it("a sender with no name: the address once, as the name, opening the card (whose Copy address copies it); your own copies there", async () => {
    await render(message({ from: { name: "", email: "orders@shop.test" } }));
    expect(COPY("orders@shop.test")).toBeUndefined();
    await act(async () => PERSON("orders@shop.test")!.onPress!());
    expect(shown()!.entries.map((e) => e.key)).toContain("copy");
    menuSheet.clear();
    await render(message({ from: { name: "", email: "me@mine.test" } }));
    expect(PERSON("me@mine.test")).toBeUndefined();
    await act(async () => COPY("me@mine.test")!.onPress!());
    await settle();
    expect(h.copied).toEqual(["me@mine.test"]);
  });
});

describe("plan 436: where nothing acts", () => {
  it("a preview (inert): no fold, no card, no copy", async () => {
    await render(message(), { inert: true });
    expect(h.pressables.size).toBe(0);
    await render(message(), { inert: true, open: false });
    expect(h.pressables.size).toBe(0);
  });

  it("the one message leading the page (no toggle): the card and the copy, but nothing folds", async () => {
    await render(message(), { folds: false });
    expect(FOLD("Ana Ruiz")).toBeUndefined();
    expect(PERSON("Ana Ruiz")).toBeDefined();
    expect(ADDRESS("ana@x.test", "Ana Ruiz")).toBeDefined();
  });
});
