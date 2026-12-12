// @vitest-environment jsdom
import { t } from "@terno/i18n";
import { act, createElement, isValidElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Plan 422 (Astra's review, 7): a message's header in the reader, with the real opener (`usePersonMenu`) and the real
 * menu store: the sender's card on their face, a long press and VoiceOver's action, the fold on a tap, none for your own,
 * and the sheet closed when the message goes. React Native's pressables are kept by their names, so a test can press,
 * hold or act on one.
 */
type Pressed = { onPress?: () => void; onLongPress?: () => void; onAccessibilityAction?: (e: { nativeEvent: { actionName: string } }) => void; accessibilityActions?: { name: string; label: string }[] };
const h = vi.hoisted(() => ({
  pressables: new Map<string, Pressed>(),
  pushed: [] as unknown[],
  composed: [] as unknown[],
  held: 0,
  offered: true,
  boot: { accounts: [{ id: 1, email: "me@mine.test" }], settings: {}, devAi: null },
}));

vi.mock("react-native", () => {
  type P = Pressed & { children?: ReactNode; accessibilityLabel?: string };
  return {
    StyleSheet: { create: <T,>(s: T) => s },
    View: (p: P) => createElement("div", null, p.children),
    Text: (p: P) => createElement("span", null, p.children),
    Pressable: (p: P) => {
      h.pressables.set(p.accessibilityLabel ?? "", p);
      return createElement("button", { "aria-label": p.accessibilityLabel, onClick: p.onPress }, p.children);
    },
  };
});
vi.mock("expo-router", () => ({ useRouter: () => ({ push: (to: unknown) => h.pushed.push(to) }) }));
vi.mock("../client-context", () => ({ useClient: () => "client" }));
vi.mock("../lib/boot", () => ({ useBoot: () => h.boot }));
vi.mock("../lib/space", () => ({ useSpace: () => ({ ids: [1, 2], people: { accounts: [2] } }) }));
vi.mock("../lib/composer", () => ({ composer: { open: (...a: unknown[]) => void h.composed.push(a) } }));
vi.mock("../lib/haptics", () => ({ haptic: { held: () => void h.held++ } }));
vi.mock("../lib/use-rpc", () => ({ useRpc: () => ({ data: undefined, error: null }) }));
vi.mock("@terno/client/ai-offer", () => ({ aiFeaturesOffered: () => h.offered }));
vi.mock("../theme", () => ({ usePalette: () => ({}), metrics: { gutter: 16 } }));
vi.mock("./action-sheet", () => ({ useMenuSheetClose: () => (then: () => void) => then() }));
vi.mock("./avatar", () => ({ Avatar: () => null, colorOf: () => 1 }));
vi.mock("./kit", () => ({ ripple: () => ({}), showsPressed: () => false }));
vi.mock("./type", () => ({ type: {} }));

const { MessageHeader } = await import("./message-header");
const { menuSheet } = await import("./menu-store");
const { personHref } = await import("../routes");

const ROW = (name: string) => `${name}, `;
const FACE = (name: string) => t("mobile.reader.person", { name });
const message = (o: Record<string, unknown> = {}) => ({ id: 31, threadId: 9, accountId: 2, isSent: false, date: Date.UTC(2026, 11, 10), snippet: "See you Friday", from: { name: "Ana Ruiz", email: "ana@x.test" }, ...o }) as never;
const mine = (email: string) => email.toLowerCase() === "me@mine.test" || email === "alias@else.test";

let root: Root;
let host: HTMLElement;
const toggle = vi.fn();
const render = (m = message(), tab: "mail" | null = "mail") => act(async () => root.render(createElement(MessageHeader, { message: m, open: true, toggle, personTab: tab, mine })));
const row = () => [...h.pressables.entries()].find(([k]) => k.startsWith(ROW("Ana Ruiz")) || k.startsWith(ROW("Me")))![1];
const shown = () => menuSheet.current();

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement("div");
  root = createRoot(host);
  h.pressables.clear();
  h.pushed.length = 0;
  h.composed.length = 0;
  h.held = 0;
  h.offered = true;
  toggle.mockClear();
  menuSheet.clear();
});
afterEach(() => act(() => root.unmount()));

describe("plan 422: the sender's card from a message's header", () => {
  it("their face pressed, a long press, VoiceOver's action: each opens their card in the sheet, and pushes nothing", async () => {
    await render();
    await act(async () => h.pressables.get(FACE("Ana Ruiz"))!.onPress!());
    expect(shown()?.head && isValidElement(shown()!.head)).toBe(true);
    menuSheet.clear();
    await act(async () => row().onLongPress!());
    expect(shown()).not.toBeNull();
    menuSheet.clear();
    expect(row().accessibilityActions).toEqual([{ name: "person", label: FACE("Ana Ruiz") }]);
    await act(async () => row().onAccessibilityAction!({ nativeEvent: { actionName: "person" } }));
    expect(shown()).not.toBeNull();
    expect(h.held).toBe(3);
    expect(h.pushed).toEqual([]);
    expect(toggle).not.toHaveBeenCalled();
  });

  it("a tap on the row folds the message, and opens nothing", async () => {
    await render();
    await act(async () => row().onPress!());
    expect(toggle).toHaveBeenCalledTimes(1);
    expect(shown()).toBeNull();
  });

  it("the card's entries: New message from the account it came to, Open in People in the tab's stack, both once the sheet has gone", async () => {
    await render();
    await act(async () => row().onLongPress!());
    const entries = shown()!.entries;
    expect(entries.map((e) => [e.label, e.after])).toEqual([
      [t("people.newMessage", { name: "Ana Ruiz" }), true],
      [t("people.openIn"), true],
    ]);
    entries[0]!.onPress!();
    entries[1]!.onPress!();
    expect(h.composed).toEqual([["client", { kind: "new", accountId: 2, to: "ana@x.test" }, h.boot.accounts, [1, 2]]]);
    expect(h.pushed).toEqual([personHref("ana@x.test", "Ana Ruiz", "mail")]);
  });

  it("without People (AI not offered): New message alone, and a card that reads nothing (Astra's review, 1)", async () => {
    h.offered = false;
    await render();
    await act(async () => row().onLongPress!());
    expect(shown()!.entries.map((e) => e.key)).toEqual(["write"]);
    expect((shown()!.head as { props: { reads: boolean } }).props.reads).toBe(false);
  });

  it("none for your own (an identity of yours however it's spelled, an alias, one sent from here), nor in a preview", async () => {
    for (const m of [message({ from: { name: "Me", email: "ME@mine.test" } }), message({ from: { name: "Me", email: "alias@else.test" } }), message({ isSent: true, from: { name: "Me", email: "new@else.test" } })]) {
      h.pressables.clear();
      await render(m);
      expect(h.pressables.has(FACE("Me"))).toBe(false);
      expect(row().onLongPress).toBeUndefined();
      expect(row().accessibilityActions).toBeUndefined();
    }
    h.pressables.clear();
    await render(message(), null);
    expect(h.pressables.has(FACE("Ana Ruiz"))).toBe(false);
  });

  it("the sheet closes when the message goes", async () => {
    await render();
    await act(async () => row().onLongPress!());
    expect(shown()).not.toBeNull();
    await act(async () => root.render(null));
    expect(shown()).toBeNull();
  });
});
