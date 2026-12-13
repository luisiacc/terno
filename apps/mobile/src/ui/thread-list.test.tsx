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
  return {
    renders: 0,
    rows: [] as number[],
    asked,
    setIds: (next: number[]) => (ids = next),
    emit: (p: unknown) => listeners.forEach((l) => l(p)),
    client: {
      call: () => {
        asked.push(1);
        return Promise.resolve({ items: ids.map((id) => ({ id })), nextCursor: null });
      },
      on: (_: string, l: (p: unknown) => void) => {
        listeners.add(l);
        return () => listeners.delete(l);
      },
    },
  };
});
vi.mock("react-native", () => ({
  StyleSheet: { create: <T,>(s: T) => s },
  View: (p: { children?: ReactNode }) => createElement("div", null, p.children),
  ActivityIndicator: () => null,
}));
vi.mock("@shopify/flash-list", () => ({
  FlashList: (p: { data: { id: number }[]; renderItem: (x: { item: { id: number }; index: number }) => ReactNode }) => {
    h.renders++;
    h.rows = p.data.map((x) => x.id);
    return createElement("ul", null, p.data.map((item, index) => createElement("li", { key: item.id }, p.renderItem({ item, index }))));
  },
}));
vi.mock("../client-context", () => ({ useClient: () => h.client }));
vi.mock("../lib/use-shown", () => ({ useShown: () => true }));
vi.mock("../lib/use-pull", () => ({ checkForMail: async () => true, usePull: () => ({ refreshing: false, failed: false, onRefresh() {}, retry() {} }) }));
vi.mock("../theme", () => ({ usePalette: () => ({ bg: "#fff" }) }));
vi.mock("./empty", () => ({ Empty: () => null }));
vi.mock("./failed-line", () => ({ FailedLine: () => null }));
vi.mock("./list-motion", () => ({ useFlashListMotion: () => ({ current: null }) }));
vi.mock("./swipe-open", () => ({ swipeOpen: { closeAny() {} } }));
vi.mock("./thread-row", () => ({ ThreadRow: (p: { thread: { id: number } }) => createElement("span", null, p.thread.id) }));

const { ThreadList } = await import("./thread-list");

let root: Root;
let host: HTMLDivElement;
const settle = () => act(async () => await new Promise((r) => setTimeout(r, 0)));
const SOURCE = { list: { view: "inbox" as const } };
const list = (active: boolean, empty = "Nothing") => createElement(ThreadList, { source: SOURCE, tab: "mail", label: "Inbox", empty, active });

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  h.renders = 0;
  h.asked.length = 0;
  h.setIds([1, 2]);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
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
    await act(async () => root.render(list(true)));
    expect(h.renders).toBeGreaterThan(frozen);
    await settle();
    expect(h.asked).toHaveLength(2);
    expect(h.rows).toEqual([3, 1, 2]);
    expect(host.textContent).toBe("312");
  });
});
