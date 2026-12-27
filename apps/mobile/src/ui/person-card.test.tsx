// @vitest-environment jsdom
import type { ListPlace } from "@terno/client/thread-actions";
import { t } from "@terno/i18n";
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Plan 422: a sender's card, in the head of the menu sheet. React Native's views are DOM elements (a pressable is a
 * button named as VoiceOver names it); the page's answer, the router and the sheet's close are given here. An item is
 * drawn by People's own words (`itemParts`, `itemWhen`), stood in for by its fields.
 */
type Item = { id: string; thread: number; label: string; text: string; when: string; later?: boolean; late?: boolean };
const h = vi.hoisted(() => ({
  answer: { data: undefined, error: null } as { data: unknown; error: unknown },
  asked: [] as unknown[],
  pushed: [] as unknown[],
  closed: 0,
  copied: [] as string[],
  props: new Map<string, { onLongPress?: () => void; onAccessibilityAction?: (e: { nativeEvent: { actionName: string } }) => void; accessibilityActions?: unknown }>(),
}));

vi.mock("react-native", () => {
  type P = { children?: ReactNode; accessibilityLabel?: string; accessibilityRole?: string };
  const aria = (p: P) => ({ "aria-label": p.accessibilityLabel, role: p.accessibilityRole === "header" ? "heading" : undefined });
  return {
    StyleSheet: { create: <T,>(s: T) => s, hairlineWidth: 1 },
    View: (p: P) => createElement("div", aria(p), p.children),
    Text: (p: P & { selectable?: boolean }) => createElement("span", { ...aria(p), "data-selectable": p.selectable ? "true" : undefined }, p.children),
    Pressable: (p: P & { onPress?: () => void }) => (h.props.set(p.accessibilityLabel ?? "", p as never), createElement("button", { ...aria(p), onClick: p.onPress }, p.children)),
    ActivityIndicator: (p: P) => createElement("progress", aria(p)),
  };
});
vi.mock("expo-router", () => ({ useRouter: () => ({ push: (to: unknown) => h.pushed.push(to) }) }));
// (the card's module also holds the opener, `usePersonMenu`: message-header.test.tsx)
vi.mock("../client-context", () => ({ useClient: () => null }));
vi.mock("../lib/boot", () => ({ useBoot: () => null }));
vi.mock("../lib/space", () => ({ useSpace: () => ({}) }));
vi.mock("../lib/composer", () => ({ composer: {} }));
vi.mock("../lib/copy", () => ({ copyText: async () => true, useCopied: () => ({ said: null, copy: (s: string) => void h.copied.push(s), failed: () => {} }) }));
vi.mock("../lib/haptics", () => ({ haptic: {} }));
vi.mock("./menu-store", () => ({ useOwnedMenu: () => () => {} }));
vi.mock("../lib/use-rpc", () => ({ useRpc: (_m: string, params: unknown) => (h.asked.push(params), h.answer) }));
vi.mock("../theme", () => ({ usePalette: () => ({}), metrics: { gutter: 16 }, markOf: () => "#000" }));
vi.mock("./action-sheet", () => ({ useMenuSheetClose: () => (then: () => void) => (h.closed++, then()) }));
vi.mock("./avatar", () => ({ Avatar: () => null, colorOf: () => 1 }));
vi.mock("./kit", () => ({ ripple: () => ({}), showsPressed: () => false }));
vi.mock("./type", () => ({ type: {} }));
vi.mock("@terno/client/people", () => ({
  itemParts: (i: Item) => ({ label: i.label, text: i.text }),
  itemWhen: (i: Item) => ({ text: i.when, later: i.later === true, late: i.late === true }),
}));
vi.mock("@terno/core", async (actual) => ({ ...(await actual<typeof import("@terno/core")>()), personItemId: (i: Item) => i.id, personItemThread: (i: Item) => ({ id: i.thread }) }));

const { PersonCard, cardParts, CARD_CONVERSATIONS } = await import("./person-card");
const { readerHref, personHref } = await import("../routes");
const { deliveredOf, recipientRows } = await import("./card-recipients");

const item = (id: string, thread: number, o: Partial<Item> = {}): Item => ({ id, thread, label: "Asked you", text: `item ${id}`, when: "Tomorrow", ...o });
const thread = (id: number, subject: string, snippet = `words of ${id}`) => ({ id, accountId: 1, subject, snippet, lastDate: Date.UTC(2026, 11, id), fromName: "Ana", fromEmail: "ana@x.test", messageCount: 1, unread: false, starred: false, hasAttachments: false, categoryIds: [] });
const page = (o: Record<string, unknown> = {}) => ({ key: "ana@x.test", email: "ana@x.test", name: "Ana Ruiz", items: [], conversations: [], more: false, ...o });
const PLACE: ListPlace = { view: "all", query: "", folder: null, categoryId: null, reviewCategoryId: null };
const SCOPE = { accounts: [2] };

let root: Root;
let host: HTMLElement;
type Delivered = import("./card-recipients").Delivered;
const render = (except: number | null = 9, o: { name?: string; reads?: boolean; delivered?: Delivered } = {}) => act(async () => root.render(createElement(PersonCard, { email: "ana@x.test", name: o.name ?? "Ana", filter: SCOPE, except, tab: "mail", ...(o.reads !== undefined ? { reads: o.reads } : {}), ...(o.delivered ? { delivered: o.delivered } : {}) })));
const buttons = () => [...host.querySelectorAll("button")].map((b) => b.getAttribute("aria-label"));
const press = (name: string) => act(async () => [...host.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === name)!.click());

beforeEach(() => {
  host = document.createElement("div");
  root = createRoot(host);
  h.answer = { data: undefined, error: null };
  h.asked.length = 0;
  h.pushed.length = 0;
  h.closed = 0;
  h.copied.length = 0;
  h.props.clear();
});
afterEach(() => act(() => root.unmount()));

describe("plan 422: what the card shows", () => {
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

  it("an address alone: the heading is the address, selectable there; with no page, that alone (Astra's review, 4)", async () => {
    h.answer = { data: null, error: null };
    await render(9, { name: "" });
    const heading = host.querySelector("[role=heading]")!;
    expect(heading.textContent).toBe("ana@x.test");
    expect(heading.getAttribute("data-selectable")).toBe("true");
    expect(host.textContent).toBe("ana@x.test");
  });

  it("where People isn't offered: who they are, nothing asked, no spinner (Astra's review, 1)", async () => {
    await render(9, { reads: false });
    expect(h.asked.at(-1)).toBeNull();
    expect(host.querySelector("progress")).toBeNull();
  });

  it("a refresh that fails keeps what was shown and says so (Astra's review, 5)", async () => {
    h.answer = { data: page({ items: [item("a", 1)] }), error: new Error("down") };
    await render();
    expect(buttons()).toEqual(["Asked you, item a, Tomorrow"]);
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

  it("a conversation's words on one run: a letter's line breaks folded (Dear Luis,⏎…)", async () => {
    h.answer = { data: page({ conversations: [thread(8, "Lunch", "Dear Luis,\n\n19 November  is it")] }), error: null };
    await render();
    expect(buttons()).toEqual([expect.stringMatching(/, Dear Luis, 19 November is it$/)]);
  });

  it("nothing open and no other conversation: no empty sections", async () => {
    h.answer = { data: page({ conversations: [thread(9, "Open now")] }), error: null };
    await render();
    expect(host.textContent).not.toContain(t("people.between"));
    expect(host.textContent).not.toContain(t("people.recent"));
  });
});

describe("plan 422: what a press does", () => {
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

describe("plan 577: who the message went to", () => {
  const WORK = { email: "me@work.test", displayName: "Work", color: "rose" as const };
  const ROLES = [t("reader.to"), t("reader.cc")];
  // the people rows, as VoiceOver reads them: their list, name and address
  const people = () => buttons().filter((b) => ROLES.some((r) => b?.startsWith(`${r} `)));

  it("To then Cc under who they are, a person a row: a name with its address, an address alone; the label on each list's first", async () => {
    h.answer = { data: null, error: null };
    await render(9, { delivered: { to: [{ name: "Luis", email: "me@mine.test" }, { name: "", email: "bo@x.test" }], cc: [{ name: "cc@x.test", email: "cc@x.test" }], account: null } });
    expect(people()).toEqual([`${t("reader.to")} Luis me@mine.test`, `${t("reader.to")} bo@x.test`, `${t("reader.cc")} cc@x.test`]);
    expect(host.textContent).toBe(`Anaana@x.test${t("reader.to")}Luisme@mine.testbo@x.test${t("reader.cc")}cc@x.test`);
    // nothing in the rows is selectable text (only the sender's address above them, plan 422): the address copies through
    // the helper (Codex's code review, 1)
    expect([...host.querySelectorAll("[data-selectable=true]")].map((e) => e.textContent)).toEqual(["ana@x.test"]);
  });

  it("a long press on a person, or VoiceOver's action, copies their address alone", async () => {
    h.answer = { data: null, error: null };
    await render(9, { delivered: { to: [{ name: "Luis", email: "me@mine.test" }], cc: [], account: null } });
    const row = h.props.get(`${t("reader.to")} Luis me@mine.test`)!;
    expect(row.accessibilityActions).toEqual([{ name: "copy", label: t("people.copyAddress") }]);
    await act(async () => row.onLongPress!());
    await act(async () => row.onAccessibilityAction!({ nativeEvent: { actionName: "copy" } }));
    expect(h.copied).toEqual(["me@mine.test", "me@mine.test"]);
    expect(h.closed).toBe(0);
  });

  it("an empty list has no row; with nobody at all and no account, nothing is drawn", async () => {
    h.answer = { data: null, error: null };
    await render(9, { delivered: { to: [], cc: [{ name: "", email: "cc@x.test" }], account: null } });
    expect(people()).toEqual([`${t("reader.cc")} cc@x.test`]);
    await render(9, { delivered: { to: [], cc: [], account: null } });
    expect(host.textContent).toBe("Anaana@x.test");
  });

  it("the account it came to, first: its name and address, named Received in", async () => {
    h.answer = { data: null, error: null };
    await render(9, { delivered: { to: [{ name: "", email: "me@work.test" }], cc: [], account: WORK } });
    expect(host.textContent).toBe(`Anaana@x.testWorkme@work.test${t("reader.to")}me@work.test`);
    expect(host.querySelector(`[aria-label="${t("mobile.card.receivedIn", { account: "Work, me@work.test" })}"]`)).not.toBeNull();
    // an account known only by its address says it once
    await render(9, { delivered: { to: [], cc: [], account: { ...WORK, displayName: "" } } });
    expect(host.querySelector(`[aria-label="${t("mobile.card.receivedIn", { account: "me@work.test" })}"]`)?.textContent).toBe("me@work.test");
  });

  it("past five people the rest fold under N more, which shows them in place, twenty at a time (Codex's critique, 3)", async () => {
    h.answer = { data: null, error: null };
    const to = Array.from({ length: 4 }, (_, i) => ({ name: "", email: `to${i}@x.test` }));
    const cc = Array.from({ length: 26 }, (_, i) => ({ name: "", email: `cc${i}@x.test` }));
    await render(9, { delivered: { to, cc, account: null } });
    expect(people().map((b) => b!.split(" ")[1])).toEqual(["to0@x.test", "to1@x.test", "to2@x.test", "to3@x.test", "cc0@x.test"]);
    expect(host.textContent).toContain(t("mobile.card.morePeople", { count: 25 }));
    await press(t("mobile.card.showMorePeople", { count: 20 }));
    expect(people()).toHaveLength(25);
    await press(t("mobile.card.showMorePeople", { count: 5 }));
    expect(people()).toHaveLength(30);
    expect(host.textContent).not.toContain(t("mobile.card.morePeople", { count: 5 }));
    expect(h.closed).toBe(0);
  });
});

describe("plan 577: deliveredOf", () => {
  const A = (id: number, email: string) => ({ id, email, displayName: "", color: "rose" as const });
  const to = [{ name: "", email: "me@a.test" }];
  it("names the account with more than one, never with one; a missing account is none", () => {
    expect(deliveredOf({ accountId: 2, to, cc: [] }, [A(1, "me@a.test"), A(2, "me@b.test")]).account).toEqual({ email: "me@b.test", displayName: "", color: "rose" });
    expect(deliveredOf({ accountId: 1, to, cc: [] }, [A(1, "me@a.test")]).account).toBeNull();
    expect(deliveredOf({ accountId: 9, to, cc: [] }, [A(1, "me@a.test"), A(2, "me@b.test")]).account).toBeNull();
  });
  it("rows are made for what's shown only, To before Cc (Codex's code review, 5)", () => {
    const many = (n: number, k: string) => Array.from({ length: n }, (_, i) => ({ name: "", email: `${k}${i}@x.test` }));
    expect(recipientRows({ to: many(3, "t"), cc: many(1000, "c") }, 5)).toMatchObject({ rows: [{ first: true }, {}, {}, { first: true }, {}], more: 998 });
    expect(recipientRows({ to: many(8, "t"), cc: many(2, "c") }, 5).rows.map((r) => r.a.email)).toEqual(["t0@x.test", "t1@x.test", "t2@x.test", "t3@x.test", "t4@x.test"]);
  });
  it("with nobody in To or Cc (Bcc'd), the one account too", () => {
    expect(deliveredOf({ accountId: 1, to: [], cc: [] }, [A(1, "me@a.test")])).toEqual({ to: [], cc: [], account: { email: "me@a.test", displayName: "", color: "rose" } });
  });
});
