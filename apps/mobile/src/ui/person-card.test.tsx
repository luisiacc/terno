// @vitest-environment jsdom
import type { ListPlace } from "@terno/client/thread-actions";
import { t } from "@terno/i18n";
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Plan 417: a sender's card, in the head of the menu sheet. React Native's views are DOM elements (a pressable is a
 * button named as VoiceOver names it); the page's answer, the router and the sheet's close are given here. An item is
 * drawn by People's own words (`itemParts`, `itemWhen`), stood in for by its fields.
 */
type Item = { id: string; thread: number; label: string; text: string; when: string; later?: boolean; late?: boolean };
const h = vi.hoisted(() => ({
  answer: { data: undefined, error: null } as { data: unknown; error: unknown },
  asked: [] as unknown[],
  pushed: [] as unknown[],
  closed: 0,
  menus: [] as { entries: { key: string; label: string; icon?: string; after?: boolean; onPress?: () => void }[]; title?: string; head?: ReactNode }[],
  owned: [] as unknown[],
  composed: [] as unknown[],
  held: 0,
  boot: { accounts: [{ id: 1, email: "Me@Mine.test" }] },
}));

vi.mock("react-native", () => {
  type P = { children?: ReactNode; accessibilityLabel?: string; accessibilityRole?: string };
  const aria = (p: P) => ({ "aria-label": p.accessibilityLabel, role: p.accessibilityRole === "header" ? "heading" : undefined });
  return {
    StyleSheet: { create: <T,>(s: T) => s, hairlineWidth: 1 },
    View: (p: P) => createElement("div", aria(p), p.children),
    Text: (p: P) => createElement("span", aria(p), p.children),
    Pressable: (p: P & { onPress?: () => void }) => createElement("button", { ...aria(p), onClick: p.onPress }, p.children),
    ActivityIndicator: (p: P) => createElement("progress", aria(p)),
  };
});
vi.mock("expo-router", () => ({ useRouter: () => ({ push: (to: unknown) => h.pushed.push(to) }) }));
vi.mock("../client-context", () => ({ useClient: () => "client" }));
vi.mock("../lib/boot", () => ({ useBoot: () => h.boot }));
vi.mock("../lib/space", () => ({ useSpace: () => ({ ids: [1, 2], people: SCOPE }) }));
vi.mock("../lib/composer", () => ({ composer: { open: (...a: unknown[]) => void h.composed.push(a) } }));
vi.mock("../lib/haptics", () => ({ haptic: { held: () => void h.held++ } }));
vi.mock("./menu-store", () => ({ useOwnedMenu: (id: unknown) => (h.owned.push(id), (entries: never, title: never, head: ReactNode) => void h.menus.push({ entries, title, head })) }));
vi.mock("../lib/use-rpc", () => ({ useRpc: (_m: string, params: unknown) => (h.asked.push(params), h.answer) }));
vi.mock("../theme", () => ({ usePalette: () => ({}), metrics: { gutter: 16 } }));
vi.mock("./action-sheet", () => ({ useMenuSheetClose: () => (then: () => void) => (h.closed++, then()) }));
vi.mock("./avatar", () => ({ Avatar: () => null, colorOf: () => 1 }));
vi.mock("./kit", () => ({ ripple: () => ({}), showsPressed: () => false }));
vi.mock("./type", () => ({ type: {} }));
vi.mock("@terno/client/people", () => ({
  itemParts: (i: Item) => ({ label: i.label, text: i.text }),
  itemWhen: (i: Item) => ({ text: i.when, later: i.later === true, late: i.late === true }),
}));
vi.mock("@terno/core", async (actual) => ({ ...(await actual<typeof import("@terno/core")>()), personItemId: (i: Item) => i.id, personItemThread: (i: Item) => ({ id: i.thread }) }));

const { PersonCard, cardParts, CARD_CONVERSATIONS, usePersonMenu } = await import("./person-card");
const { readerHref, personHref } = await import("../routes");

const item = (id: string, thread: number, o: Partial<Item> = {}): Item => ({ id, thread, label: "Asked you", text: `item ${id}`, when: "Tomorrow", ...o });
const thread = (id: number, subject: string, snippet = `words of ${id}`) => ({ id, accountId: 1, subject, snippet, lastDate: Date.UTC(2026, 11, id), fromName: "Ana", fromEmail: "ana@x.test", messageCount: 1, unread: false, starred: false, hasAttachments: false, categoryIds: [] });
const page = (o: Record<string, unknown> = {}) => ({ key: "ana@x.test", email: "ana@x.test", name: "Ana Ruiz", items: [], conversations: [], more: false, ...o });
const PLACE: ListPlace = { view: "all", query: "", folder: null, categoryId: null, reviewCategoryId: null };
const SCOPE = vi.hoisted(() => ({ accounts: [2] }));

let root: Root;
let host: HTMLElement;
const render = (except: number | null = 9) => act(async () => root.render(createElement(PersonCard, { email: "ana@x.test", name: "Ana", filter: SCOPE, except, tab: "mail" })));
const buttons = () => [...host.querySelectorAll("button")].map((b) => b.getAttribute("aria-label"));
const press = (name: string) => act(async () => [...host.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === name)!.click());

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement("div");
  root = createRoot(host);
  h.answer = { data: undefined, error: null };
  h.asked.length = 0;
  h.pushed.length = 0;
  h.closed = 0;
  h.menus.length = 0;
  h.owned.length = 0;
  h.composed.length = 0;
  h.held = 0;
});
afterEach(() => act(() => root.unmount()));

describe("plan 417: what the card shows", () => {
  it("asks for their page in People's scope, one conversation more than shown, the open one named", async () => {
    await render();
    expect(h.asked.at(-1)).toEqual({ email: "ana@x.test", conversations: CARD_CONVERSATIONS + 1, except: 9, filter: SCOPE });
  });

  it("while it reads: who they are and a quiet spinner; a failure says so", async () => {
    await render();
    expect(host.querySelector("[role=heading]")?.textContent).toBe("Ana");
    expect(host.textContent).toContain("ana@x.test");
    expect(host.querySelector("progress")).not.toBeNull();
    h.answer = { data: undefined, error: new Error("down") };
    await render();
    expect(host.querySelector("progress")).toBeNull();
    expect(host.textContent).toContain(t("people.pageFailed"));
  });

  it("no page (one of your addresses, no account in scope): who they are alone", async () => {
    h.answer = { data: null, error: null };
    await render();
    expect(host.querySelector("progress")).toBeNull();
    expect(buttons()).toEqual([]);
    expect(host.textContent).not.toContain(t("people.pageFailed"));
  });

  it("two open items at most, never what's put off under Later, then how many more; conversations without the open one, three at most", async () => {
    h.answer = {
      data: page({ items: [item("a", 1), item("l", 2, { later: true }), item("b", 3, { late: true, when: "Yesterday" }), item("c", 4), item("d", 5)], conversations: [thread(9, "Open now"), thread(8, "Lunch"), thread(7, "Invoice"), thread(6, "Trip")] }),
      error: null,
    };
    await render();
    expect(host.textContent).toContain(t("people.between"));
    expect(host.textContent).toContain(t("people.recent"));
    expect(buttons()).toEqual([
      "Asked you, item a, Tomorrow",
      "Asked you, item b, Yesterday",
      t("people.moreInPeople", { count: 2 }),
      expect.stringMatching(/^Lunch, .*, words of 8$/),
      expect.stringMatching(/^Invoice, .*, words of 7$/),
      expect.stringMatching(/^Trip, .*, words of 6$/),
    ]);
    expect(host.textContent).not.toContain("item l");
    expect(host.textContent).not.toContain("Open now");
  });

  it("the stored summary under the newest shown conversation alone; none when it's another's", async () => {
    const two = [thread(8, "Lunch"), thread(7, "Invoice")];
    h.answer = { data: page({ conversations: two, lastSummary: "Ana confirmed Friday.", lastSummaryOf: 8 }), error: null };
    await render();
    expect(buttons()).toEqual([expect.stringMatching(/^Lunch, .*, Ana confirmed Friday\.$/), expect.stringMatching(/^Invoice, .*, words of 7$/)]);
    expect(cardParts(page({ conversations: [thread(9, "Open now"), ...two], lastSummary: "x", lastSummaryOf: 9 }) as never, 9, 0).summaryOf).toBeNull();
  });

  it("nothing open and no other conversation: no empty sections", async () => {
    h.answer = { data: page({ conversations: [thread(9, "Open now")] }), error: null };
    await render();
    expect(host.textContent).not.toContain(t("people.between"));
    expect(host.textContent).not.toContain(t("people.recent"));
  });
});

describe("plan 417: what a press does", () => {
  beforeEach(() => {
    h.answer = { data: page({ items: [item("a", 4), item("here", 9), item("b", 5), item("c", 6)], conversations: [thread(8, "Lunch")] }), error: null };
  });

  it("an item or a conversation: the sheet closes, then its conversation opens in the tab's stack, from every place", async () => {
    await render();
    await press("Asked you, item a, Tomorrow");
    await press(buttons().find((b) => b?.startsWith("Lunch"))!);
    expect(h.closed).toBe(2);
    expect(h.pushed).toEqual([readerHref("mail", "4", PLACE), readerHref("mail", "8", PLACE)]);
  });

  it("the conversation open already: the card closes onto it, no second reader", async () => {
    await render();
    await press("Asked you, item here, Tomorrow");
    expect(h.closed).toBe(1);
    expect(h.pushed).toEqual([]);
  });

  it("more: their page, in the tab's stack", async () => {
    await render();
    await press(t("people.moreInPeople", { count: 2 }));
    expect(h.pushed).toEqual([personHref("ana@x.test", "Ana Ruiz", "mail")]);
  });
});

describe("plan 417: a sender held in a conversation", () => {
  const message = (o: Record<string, unknown> = {}) => ({ id: 31, threadId: 9, accountId: 2, isSent: false, from: { name: "Ana Ruiz", email: "ana@x.test" }, ...o }) as never;
  let opener: (() => void) | undefined;
  function Probe({ m, tab }: { m: never; tab: "mail" | null }) {
    opener = usePersonMenu(m, tab);
    return null;
  }
  const hold = async (m: never, tab: "mail" | null = "mail") => {
    await act(async () => root.render(createElement(Probe, { m, tab })));
    return opener;
  };

  it("opens their card in the sheet, owned by the message, with New message and Open in People; it pushes nothing", async () => {
    const open = await hold(message());
    await act(async () => open!());
    expect(h.held).toBe(1);
    expect(h.owned.at(-1)).toBe(31);
    expect(h.pushed).toEqual([]);
    const [menu] = h.menus;
    expect(menu!.entries.map((e) => [e.label, e.after])).toEqual([
      [t("people.newMessage", { name: "Ana Ruiz" }), true],
      [t("people.openIn"), true],
    ]);
    expect((menu!.head as { props: Record<string, unknown> }).props).toEqual({ email: "ana@x.test", name: "Ana Ruiz", filter: SCOPE, except: 9, tab: "mail" });
    menu!.entries[0]!.onPress!();
    expect(h.composed).toEqual([["client", { kind: "new", accountId: 2, to: "ana@x.test" }, h.boot.accounts, [1, 2]]]);
    menu!.entries[1]!.onPress!();
    expect(h.pushed).toEqual([personHref("ana@x.test", "Ana Ruiz", "mail")]);
  });

  it("none for your own messages (an account's address however it's spelled, or one sent from here: an alias), nor in a preview", async () => {
    expect(await hold(message({ from: { name: "Me", email: "me@mine.test" } }))).toBeUndefined();
    expect(await hold(message({ isSent: true, from: { name: "Me", email: "alias@else.test" } }))).toBeUndefined();
    expect(await hold(message({ from: { name: "", email: "" } }))).toBeUndefined();
    expect(await hold(message(), null)).toBeUndefined();
  });
});
