// @vitest-environment jsdom
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Plan 425: a pill not chosen (`active` false) is frozen: nothing under it renders, its rows stay as they were, and its
 * list asks nothing on a change; chosen again, the rows it held show at once and it asks once.
 */
const h = vi.hoisted(() => {
  const listeners = new Set<(p: unknown) => void>();
  let ids = [1, 2];
  const asked: number[] = [];
  /** while set, answers wait here until the test lets them go */
  const held: { on: boolean; go: (() => void)[] } = { on: false, go: [] };
  /** plan 428: what the excerpts ask was for, what it answers, and each row's last props and renders */
  const excerptAsks: number[][] = [];
  return {
    cards: false,
    os: "ios",
    reduced: false,
    mvcp: undefined as unknown,
    extra: null as unknown,
    style: null as unknown,
    renders: 0,
    rows: [] as number[],
    inert: [] as boolean[],
    asked,
    held,
    excerptAsks,
    excerpts: {} as Record<number, string>,
    trashed: new Set<number>(),
    viewable: null as null | ((e: { viewableItems: { item: unknown; index: number }[] }) => void),
    rowProps: new Map<number, { match: unknown; excerpt: string | undefined; first: boolean; card?: boolean }>(),
    rowRenders: new Map<number, number>(),
    setIds: (next: number[]) => (ids = next),
    emit: (p: unknown) => listeners.forEach((l) => l(p)),
    client: {
      call: (method: string, params: { threadIds?: number[] }) => {
        if (method === "threads.excerpts") {
          const threadIds = params.threadIds!;
          excerptAsks.push(threadIds);
          return Promise.resolve({ excerpts: threadIds.flatMap((id) => (h.excerpts[id] ? [{ threadId: id, text: h.excerpts[id] }] : [])) });
        }
        asked.push(1);
        const answer = { items: ids.map((id) => ({ id, fromName: "Ana", fromEmail: "ana@example.com", subject: "Hello", snippet: "See you soon", inTrash: h.trashed.has(id) })), nextCursor: null };
        if (held.on) return new Promise((r) => held.go.push(() => r(answer)));
        return Promise.resolve(answer);
      },
      on: (_: string, l: (p: unknown) => void) => {
        listeners.add(l);
        return () => listeners.delete(l);
      },
    },
  };
});
vi.mock("react-native", () => ({
  Platform: {
    get OS() {
      return h.os;
    },
  },
  StyleSheet: { create: <T,>(s: T) => s },
  View: (p: { children?: ReactNode }) => createElement("div", null, p.children),
  ActivityIndicator: () => null,
}));
vi.mock("@shopify/flash-list", () => ({
  FlashList: (p: { data: { id: number }[]; extraData?: unknown; style?: unknown; ListHeaderComponent?: ReactNode; onViewableItemsChanged?: typeof h.viewable; renderItem: (x: { item: { id: number }; index: number }) => ReactNode }) => {
    h.renders++;
    h.mvcp = (p as { maintainVisibleContentPosition?: unknown }).maintainVisibleContentPosition;
    h.extra = p.extraData;
    h.style = p.style;
    h.viewable = p.onViewableItemsChanged ?? null;
    h.rows = p.data.map((x) => x.id);
    return createElement("ul", null, p.ListHeaderComponent, p.data.map((item, index) => createElement("li", { key: item.id }, p.renderItem({ item, index }))));
  },
}));
vi.mock("../client-context", () => ({ useClient: () => h.client }));
vi.mock("../lib/use-shown", () => ({ useShown: () => true }));
vi.mock("../lib/use-pull", () => ({ checkForMail: async () => true, usePull: () => ({ refreshing: false, failed: false, onRefresh() {}, retry() {} }) }));
vi.mock("../theme", () => ({ usePalette: () => ({ bg: "#fff", canvas: "#eee" }) }));
// plan 454: the setting as the bootstrap gives it, read through the real `list-look` (Codex's code review, 4)
vi.mock("../lib/boot", () => ({ useBoot: () => ({ settings: { phoneListCards: h.cards } }) }));
vi.mock("./empty", () => ({ Empty: () => null }));
vi.mock("./failed-line", () => ({ FailedLine: () => null }));
vi.mock("./list-motion", () => ({ useFlashListMotion: () => ({ current: null }) }));
vi.mock("./swipe-open", () => ({ swipeOpen: { closeAny() {} } }));
vi.mock("./reduce-motion", () => ({ useReduceMotion: () => h.reduced }));
vi.mock("./thread-row", async () => ({
  // memoized as the real row is, so a test can count which rows render
  ThreadRow: (await import("react")).memo((p: { thread: { id: number }; first: boolean; inert: boolean; match?: unknown; excerpt?: string; card?: boolean }) => {
    h.inert.push(p.inert);
    h.rowProps.set(p.thread.id, { match: p.match, excerpt: p.excerpt, first: p.first, card: p.card });
    h.rowRenders.set(p.thread.id, (h.rowRenders.get(p.thread.id) ?? 0) + 1);
    return createElement("span", null, p.thread.id);
  }),
}));

const { ThreadList } = await import("./thread-list");
const { SightContext } = await import("./list-sight");
const { useContext, useEffect } = await import("react");

let root: Root;
let host: HTMLDivElement;
const settle = () => act(async () => await new Promise((r) => setTimeout(r, 0)));
const SOURCE = { list: { view: "inbox" as const } };
const list = (active: boolean, empty = "Nothing", extra: { header?: ReturnType<typeof createElement>; inert?: boolean } = {}) =>
  createElement(ThreadList, { source: SOURCE, tab: "mail", label: "Inbox", empty, active, ...extra });

beforeEach(() => {
  h.cards = false;
  h.os = "ios";
  h.reduced = false;
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  h.renders = 0;
  h.asked.length = 0;
  h.inert.length = 0;
  h.held.on = false;
  h.held.go.length = 0;
  h.setIds([1, 2]);
  h.excerptAsks.length = 0;
  h.excerpts = {};
  h.trashed = new Set();
  h.viewable = null;
  h.rowProps.clear();
  h.rowRenders.clear();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("the rows' hairlines (the owner, 2026-12-13)", () => {
  it("only the top row goes without one: new mail on top takes it, and the row it pushed down draws one again (Codex code review, 2)", async () => {
    const firsts = () => h.rows.map((id) => h.rowProps.get(id)!.first);
    await act(async () => root.render(list(true)));
    await settle();
    expect(firsts()).toEqual([true, false]);
    h.setIds([3, 1, 2]);
    h.emit({ threadIds: [3], views: true });
    await settle();
    expect([h.rows, firsts()]).toEqual([[3, 1, 2], [true, false, false]]);
  });
});

describe("new mail comes into view (plan 481)", () => {
  const shown = async (showsNew?: boolean) => {
    const props = { source: SOURCE, tab: "mail" as const, label: "Inbox", empty: "Nothing", ...(showsNew === undefined ? {} : { showsNew }) };
    await act(async () => root.render(createElement(ThreadList, props)));
    return h.mvcp;
  };
  it("the Inbox's list scrolls up to rows coming in above it within 40 pt of its top (FlashList holds your place further down)", async () => {
    expect(await shown(true)).toEqual({ autoscrollToTopThreshold: 40 });
  });
  it("never elsewhere (a pushed mailbox's transparent title, Search), under Reduce Motion, or on Android (Codex's critique)", async () => {
    // a list that doesn't ask (every caller but Mail's pills) holds its place (Codex code review, 4)
    expect(await shown()).toBeUndefined();
    expect(await shown(false)).toBeUndefined();
    h.reduced = true;
    expect(await shown(true)).toBeUndefined();
    h.reduced = false;
    h.os = "android";
    expect(await shown(true)).toBeUndefined();
  });
});

describe("cards (plan 454)", () => {
  it("the setting turned on redraws the rows it holds as cards, with no new ask; a frozen pill takes it when chosen again", async () => {
    await act(async () => root.render(list(true)));
    await settle();
    const before = h.extra;
    expect(h.rows.map((id) => h.rowProps.get(id)!.card)).toEqual([false, false]);
    const asked = h.asked.length;
    h.cards = true;
    await act(async () => root.render(list(true)));
    expect(h.extra).not.toBe(before);
    expect(h.rows.map((id) => h.rowProps.get(id)!.card)).toEqual([true, true]);
    expect(h.style).toEqual({ backgroundColor: "#eee" });
    expect(h.asked).toHaveLength(asked);
    // out of sight, it changes back: nothing renders until the pill is chosen, then the rows are rows again
    await act(async () => root.render(list(false)));
    const frozen = h.renders;
    h.cards = false;
    await act(async () => root.render(list(false)));
    expect(h.renders).toBe(frozen);
    await act(async () => root.render(list(true)));
    expect(h.rows.map((id) => h.rowProps.get(id)!.card)).toEqual([false, false]);
    expect(h.style).toEqual({ backgroundColor: "#fff" });
  });
});

describe("a pill's list out of sight (plan 425)", () => {
  it("frozen: renders nothing and asks nothing; chosen again: its rows at once, then one ask", async () => {
    await act(async () => root.render(list(true)));
    await settle();
    expect(h.rows).toEqual([1, 2]);
    await act(async () => root.render(list(false)));
    const frozen = h.renders;
    // the Inbox drawn again (its counts, its menu): nothing under the frozen list renders
    await act(async () => root.render(list(false, "Still nothing")));
    expect(h.renders).toBe(frozen);
    h.setIds([3, 1, 2]);
    h.emit({ threadIds: [3], views: true });
    await settle();
    expect(h.asked).toHaveLength(1);
    expect(h.renders).toBe(frozen);
    // chosen again, its answer held: the rows it had show at once (never a blank list: code review, 9)
    h.held.on = true;
    await act(async () => root.render(list(true)));
    expect(h.renders).toBeGreaterThan(frozen);
    expect(h.asked).toHaveLength(2);
    expect(host.textContent).toBe("12");
    await act(async () => h.held.go.shift()!());
    await settle();
    expect(h.rows).toEqual([3, 1, 2]);
    expect(host.textContent).toBe("312");
  });

  it("tells what's in it (its header's timer) whether it's shown, frozen or not (code review, 8)", async () => {
    const heard: boolean[] = [];
    function Probe() {
      const sight = useContext(SightContext);
      useEffect(() => sight.on(() => heard.push(sight.shown())), [sight]);
      return null;
    }
    const header = createElement(Probe);
    await act(async () => root.render(list(true, "Nothing", { header })));
    await settle();
    await act(async () => root.render(list(false, "Nothing", { header })));
    await act(async () => root.render(list(true, "Nothing", { header })));
    expect(heard).toEqual([false, true]);
  });

  it("inert: its rows are shown, none opened or acted on (Search's words not yet asked: code review, 4)", async () => {
    await act(async () => root.render(list(true, "Nothing", { inert: true })));
    await settle();
    expect(host.textContent).toBe("12");
    expect(h.inert.length).toBeGreaterThan(0);
    expect(h.inert.every((x) => x)).toBe(true);
  });
});

describe("a search's rows show why they're there (plan 428)", () => {
  const search = (query: string, keep = false, inert = false) => createElement(ThreadList, { source: { search: { query } }, tab: "mail", label: "Search", empty: "None", keep, inert, searches: true });
  /** the rows on screen, by their place in the list */
  const onScreen = (ids: number[], from = 0) => act(() => h.viewable!({ viewableItems: ids.map((id, i) => ({ item: { id }, index: from + i })) }));
  const window = () => act(async () => await new Promise((r) => setTimeout(r, 160)));
  const wordsOf = (id: number) => (h.rowProps.get(id)?.match as { subject: { words: string[] }[] } | null)?.subject[0]?.words;

  it("marks with its words, asks the sentence for the rows on screen that don't show them, and only those rows draw again", async () => {
    await act(async () => root.render(search("invoice")));
    await settle();
    expect(wordsOf(1)).toEqual(["invoice"]);
    expect(h.rowProps.get(1)!.match).toBe(h.rowProps.get(2)!.match);
    h.excerpts = { 1: "The invoice is attached." };
    await onScreen([1, 2]);
    const before = { 1: h.rowRenders.get(1)!, 2: h.rowRenders.get(2)! };
    await window();
    await settle();
    expect(h.excerptAsks).toEqual([[1, 2]]);
    expect(h.rowProps.get(1)!.excerpt).toBe("The invoice is attached.");
    expect(h.rowProps.get(2)!.excerpt).toBeUndefined();
    // an excerpt for row 1 only: row 1 draws again, row 2 doesn't (Codex review, 7)
    expect(h.rowRenders.get(1)).toBe(before[1] + 1);
    expect(h.rowRenders.get(2)).toBe(before[2]);
  });

  it("rows already on screen are asked about once their question's rows come, without a scroll (the same indices)", async () => {
    await act(async () => root.render(search("invoice")));
    await settle();
    await onScreen([1, 2]);
    await window();
    await settle();
    h.setIds([3, 4]);
    await act(async () => root.render(search("receipt")));
    await settle();
    await window();
    await settle();
    expect(h.excerptAsks).toEqual([[1, 2], [3, 4]]);
    expect(wordsOf(3)).toEqual(["receipt"]);
  });

  it("rows kept while the new words are asked keep their own question's marks and ask nothing", async () => {
    await act(async () => root.render(search("invoice", true)));
    await settle();
    h.held.on = true;
    await act(async () => root.render(search("receipt", true)));
    await onScreen([1, 2]);
    await window();
    expect(wordsOf(1)).toEqual(["invoice"]);
    expect(h.excerptAsks).toEqual([]);
  });

  it("a mailbox's rows: no marks, and its scroll isn't tracked at all (Codex code review, 7)", async () => {
    await act(async () => root.render(list(true)));
    await settle();
    expect(h.viewable).toBeNull();
    expect(h.rowProps.get(1)!.match).toBeNull();
    expect(h.excerptAsks).toEqual([]);
  });

  it("asks only for the rows on screen, wherever they are in the list (code review, 8)", async () => {
    h.setIds([1, 2, 3, 4]);
    await act(async () => root.render(search("invoice")));
    await settle();
    await onScreen([2, 3], 1);
    await window();
    expect(h.excerptAsks).toEqual([[2, 3]]);
  });

  it("what was waiting to be asked goes when the rows turn inert or leave the screen (code review, 3)", async () => {
    await act(async () => root.render(search("invoice")));
    await settle();
    await onScreen([1, 2]);
    // new words typed before the window ends
    await act(async () => root.render(search("invoice", false, true)));
    await window();
    expect(h.excerptAsks).toEqual([]);
    await act(async () => root.render(search("invoice")));
    await onScreen([]);
    await window();
    expect(h.excerptAsks).toEqual([]);
  });

  it("a row moved to Trash or Spam shows no excerpt (code review, 5)", async () => {
    h.excerpts = { 1: "The invoice is attached." };
    await act(async () => root.render(search("invoice")));
    await settle();
    await onScreen([1, 2]);
    await window();
    await settle();
    expect(h.rowProps.get(1)!.excerpt).toBe("The invoice is attached.");
    h.setIds([1, 2]);
    h.trashed = new Set([1]);
    h.emit({ threadIds: [1], views: true });
    await settle();
    expect(h.rowProps.get(1)!.excerpt).toBeUndefined();
  });
});

