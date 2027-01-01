// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { ThreadSummary } from "@terno/core";
import type { ReactVirtualizerOptions } from "@tanstack/react-virtual";
import { HEADER_ROOM, nextRoom, skipToList, ThreadList } from "./thread-list";
import { listKey, useList } from "~/state/list";
import { client } from "~/rpc/connection";
import { useApp } from "~/state/app";
import { useAppearance } from "~/lib/appearance";

const row = (id: number): ThreadSummary => ({ id, accountId: 1, subject: "Synthetic", snippet: "", fromName: "Sender", fromEmail: "sender@example.test", messageCount: 1, hasAttachments: false, starred: false, categoryIds: [], unread: false, lastDate: 1000 - id });

const probe = vi.hoisted(() => ({ estimates: 0, scroll: undefined as undefined | ((offset: number, scrolling: boolean) => void) }));
vi.hoisted(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("matchMedia", (media: string) => ({ media, matches: false, addEventListener() {}, removeEventListener() {} }));
});
vi.mock("@tanstack/react-virtual", async (original) => {
  const real = await original<typeof import("@tanstack/react-virtual")>();
  return { ...real, useVirtualizer: (options: ReactVirtualizerOptions<HTMLDivElement, Element>) => real.useVirtualizer({
    ...options,
    estimateSize: (i) => { probe.estimates++; return options.estimateSize(i); },
    observeElementRect: (_instance, cb) => { cb({ width: 600, height: 600 }); return () => {}; },
    observeElementOffset: (_instance, cb) => { probe.scroll = cb; cb(0, false); return () => { probe.scroll = undefined; }; },
    scrollToFn: () => {},
  }) };
});
// (plan 576: List's Inbox pills listen for counts while they show)
vi.mock("~/rpc/connection", () => ({ client: { call: vi.fn().mockResolvedValue({ items: [], nextCursor: null }), on: () => () => {}, onAttach: () => () => {} } }));
// plan 221: what the list reports for warming, recorded (nothing is fetched here)
const warm = vi.hoisted(() => ({ onScreen: [] as { ids: number[]; scrolling: boolean }[], next: [] as number[][], nothing: 0, pointer: [] as [number | null, boolean][], after: [] as (number | null)[] }));
vi.mock("~/lib/warm", () => ({
  warmOnScreen: (ids: readonly number[], scrolling = false) => { warm.onScreen.push({ ids: [...ids], scrolling }); },
  warmNext: (ids: readonly number[]) => { warm.next.push([...ids]); },
  warmNothing: () => { warm.nothing++; },
  warmPointer: (id: number | null, now = false) => { warm.pointer.push([id, now]); },
  warmAfter: (id: number | null) => { warm.after.push(id); },
}));
vi.mock("~/lib/drag-install", () => ({ installDragController: () => () => {} }));
vi.mock("~/lib/scroll-hairline", () => ({ installScrollHairline: () => () => {} }));
vi.mock("./thread-menu", () => ({ ThreadMenu: ({ children }: { children: ReactNode }) => children }));
vi.mock("./drafts-strip", () => ({ DraftsStrip: () => null }));
vi.mock("./learned-banner", () => ({ LEARNED_H: 36, LearnedBanner: () => null, LearnedSource: () => null, useLearnedProposal: () => ({ proposal: null, height: 36 }) }));
vi.mock("./put-away-notice", () => ({ PutAwayNotice: () => null, PutAwaySource: () => null, usePutAwayNotice: () => ({ shown: false, height: 36 }) }));
vi.mock("./diag/report-row", () => ({ ReportRow: () => null }));
// plan 320: Devices' notices ask the backend on mount; this list's mocked client answers every call as a page of rows
vi.mock("./devices-notices", () => ({ MainDevicesNotices: () => null }));
vi.mock("~/lib/web-parts", () => ({ DesktopBanner: null }));
vi.mock("./thread-row", () => ({ ThreadRow: ({ thread, top, height }: { thread: ThreadSummary; top: number; height: number }) => <div id={`thread-${thread.id}`} data-testid="thread-row" data-thread-id={thread.id} style={{ transform: `translateY(${top}px)`, height }}><span data-testid="row-subject">Synthetic</span><span data-row-control data-testid="row-pick" /></div> }));

it("scrolling a 50k loaded list reuses measurements; replacements and density still remeasure", async () => {
  const app = useApp.getState(), list = useList.getState(), appearance = useAppearance.getState();
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host);
  const items = Array.from({ length: 50_000 }, (_, i) => row(i + 1));
  const publish = (rows: ThreadSummary[]) => useList.setState({ items: rows, index: new Map(rows.map((row, i) => [row.id, i])), loading: false, nextCursor: null });
  try {
    publish(items);
    await act(async () => root.render(<ThreadList />));
    expect(probe.estimates).toBeGreaterThanOrEqual(items.length);
    const before = probe.estimates;
    for (const offset of [1000, 3000, 5000, 5000]) await act(async () => probe.scroll!(offset, true));
    await act(async () => probe.scroll!(5000, false));
    await act(async () => root.render(<ThreadList />));
    expect(host.querySelectorAll('[data-testid="thread-row"]').length).toBeLessThanOrEqual(60);
    expect(host.querySelector('[data-testid="thread-row"]')?.getAttribute("data-thread-id")).not.toBe("1");
    expect(probe.estimates - before, "same rows must not be remeasured on scroll").toBe(0);
    const reversed = [...items].reverse();
    await act(async () => publish(reversed));
    expect(probe.estimates).toBeGreaterThan(before);
    const first = host.querySelector<HTMLElement>('[data-testid="thread-row"]')!;
    const oldHeight = first.style.height;
    const height = Number.parseFloat(oldHeight);
    const firstIndex = Math.max(0, Math.floor(5000 / height) - 10);
    expect(first.dataset.threadId).toBe(String(reversed[firstIndex]!.id));
    expect(first.style.transform).toBe(`translateY(${firstIndex * height}px)`);
    const visible = [...host.querySelectorAll<HTMLElement>('[data-testid="thread-row"]')];
    for (const [i, node] of visible.entries()) {
      expect(node.dataset.threadId).toBe(String(reversed[firstIndex + i]!.id));
      expect(node.style.transform).toBe(`translateY(${(firstIndex + i) * height}px)`);
    }
    const swapped = [...reversed];
    [swapped[firstIndex], swapped[firstIndex + 1]] = [swapped[firstIndex + 1]!, swapped[firstIndex]!];
    await act(async () => publish(swapped));
    const reordered = [...host.querySelectorAll<HTMLElement>('[data-testid="thread-row"]')];
    expect(reordered[0]).toBe(visible[1]); expect(reordered[1]).toBe(visible[0]);
    expect(reordered[0]!.style.transform).toBe(`translateY(${firstIndex * height}px)`);
    await act(async () => publish(reversed));
    const appended = [...reversed, row(50_001)];
    await act(async () => publish(appended));
    await act(async () => probe.scroll!(50_000 * height, true));
    expect(host.querySelector('[data-thread-id="50001"]')).not.toBeNull();
    await act(async () => publish(appended.slice(0, 100)));
    await act(async () => probe.scroll!(0, false));
    expect(host.querySelector('[data-thread-id="50001"]')).toBeNull();
    expect(host.querySelector('[data-testid="thread-row"]')?.getAttribute("data-thread-id")).toBe("50000");
    // plan 187: the preview's lines are the rows' shape too: a line less, every position recomputed, then back
    const shown = probe.estimates;
    await act(async () => useAppearance.setState({ previewLines: 0 }));
    expect(probe.estimates).toBeGreaterThan(shown);
    const none = host.querySelector<HTMLElement>('[data-testid="thread-row"]')!;
    expect(Number.parseFloat(none.style.height)).toBeLessThan(Number.parseFloat(oldHeight));
    expect(none.parentElement!.style.height).toBe(`${100 * Number.parseFloat(none.style.height)}px`);
    await act(async () => useAppearance.setState({ previewLines: 1 }));
    expect(host.querySelector<HTMLElement>('[data-testid="thread-row"]')!.style.height).toBe(oldHeight);
    const replacementCount = probe.estimates;
    // (the painted appearance's, as applyAppearance sets it: plan 187)
    await act(async () => useAppearance.setState({ density: "compact" }));
    expect(probe.estimates).toBeGreaterThan(replacementCount);
    const compact = host.querySelector<HTMLElement>('[data-testid="thread-row"]')!;
    expect(compact.style.height).not.toBe(oldHeight);
    const compactHeight = Number.parseFloat(compact.style.height);
    expect(compact.style.transform).toBe("translateY(0px)");
    expect(compact.parentElement!.style.height).toBe(`${100 * compactHeight}px`);
    await act(async () => probe.scroll!(compactHeight * 25, true));
    const compactFirst = host.querySelector<HTMLElement>('[data-testid="thread-row"]')!;
    expect(compactFirst.dataset.threadId).toBe(String(reversed[15]!.id));
    expect(compactFirst.style.transform).toBe(`translateY(${15 * compactHeight}px)`);
  } finally {
    await act(async () => root.unmount());
    useApp.setState(app, true); useList.setState(list, true); useAppearance.setState(appearance, true); host.remove();
  }
});


it("the visible-range pagination trigger appends current keys once and keeps the cursor", async () => {
  const app = useApp.getState(), list = useList.getState();
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host);
  const items = Array.from({ length: 100 }, (_, i) => row(i + 1));
  let deliver!: (page: { items: ThreadSummary[]; nextCursor: null }) => void;
  const page = new Promise<{ items: ThreadSummary[]; nextCursor: null }>((resolve) => { deliver = resolve; });
  const call = vi.mocked(client.call);
  call.mockClear(); call.mockImplementation(() => page as never);
  try {
    useApp.setState({ selectedId: 75 });
    const key = listKey();
    useList.setState({ key, itemsKey: key, items, index: new Map(items.map((t, i) => [t.id, i])), loading: false, loadingMore: false, nextCursor: { id: 100, lastDate: 900 } });
    await act(async () => root.render(<ThreadList />));
    expect(call).not.toHaveBeenCalled();
    const height = Number.parseFloat(host.querySelector<HTMLElement>('[data-testid="thread-row"]')!.style.height);
    await act(async () => probe.scroll!(height * 70, true));
    expect(call).toHaveBeenCalledTimes(1);
    expect(call.mock.calls[0]![0]).toBe("threads.list");
    await act(async () => probe.scroll!(height * 71, true));
    expect(call).toHaveBeenCalledTimes(1);
    await act(async () => { deliver({ items: [row(101), row(102)], nextCursor: null }); await page; });
    expect(useList.getState().items.map((t) => t.id)).toEqual([...items.map((t) => t.id), 101, 102]);
    expect(useApp.getState().selectedId).toBe(75);
    await act(async () => probe.scroll!(height * 95, false));
    expect(host.querySelector('[data-thread-id="102"]')?.getAttribute("id")).toBe("thread-102");
    expect(host.querySelectorAll('[data-testid="thread-row"]').length).toBeLessThanOrEqual(60);
    expect(call).toHaveBeenCalledTimes(1);
  } finally {
    deliver({ items: [], nextCursor: null }); await page;
    await act(async () => root.unmount());
    useApp.setState(app, true); useList.setState(list, true); host.remove();
    call.mockReset(); call.mockResolvedValue({ items: [], nextCursor: null } as never);
  }
});

it("plan 221: the rows on screen are reported for warming, not the overscan, with the scroll's state; again when the layout changes on the same rows; another list drops the keyboard's next; unmount clears", async () => {
  const app = useApp.getState(), list = useList.getState(), appearance = useAppearance.getState();
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host);
  const items = Array.from({ length: 100 }, (_, i) => row(i + 1));
  Object.assign(warm, { onScreen: [], next: [], nothing: 0 });
  try {
    useApp.setState({ selectedId: null });
    const key = listKey();
    // (another list's key: the same shape, another view)
    const other = JSON.stringify((JSON.parse(key) as unknown[]).map((part, i) => (i === 0 ? "elsewhere" : part)));
    useList.setState({ key, itemsKey: key, items, index: new Map(items.map((t, i) => [t.id, i])), loading: false, loadingMore: false, nextCursor: null });
    await act(async () => root.render(<ThreadList />));
    const rendered = host.querySelectorAll('[data-testid="thread-row"]').length;
    const height = Number.parseFloat(host.querySelector<HTMLElement>('[data-testid="thread-row"]')!.style.height);
    const first = warm.onScreen.at(-1)!;
    expect(first.ids[0]).toBe(1);
    expect(first.ids.length).toBe(Math.ceil(600 / height));
    expect(first.ids.length).toBeLessThan(rendered);
    expect(first.scrolling).toBe(false);
    await act(async () => probe.scroll!(height * 30, true));
    expect(warm.onScreen.at(-1)).toMatchObject({ scrolling: true });
    expect(warm.onScreen.at(-1)!.ids[0]).toBe(31);
    await act(async () => probe.scroll!(height * 30, false));
    expect(warm.onScreen.at(-1)).toMatchObject({ scrolling: false });
    // List (its own rows, one line each) then Split: what shows is reported again, Split's as they were
    const reports = warm.onScreen.length;
    await act(async () => useAppearance.setState({ layout: "list" }));
    await act(async () => useAppearance.setState({ layout: "split" }));
    expect(warm.onScreen.length).toBeGreaterThanOrEqual(reports + 2);
    expect(warm.onScreen.at(-1)!.ids).toEqual(warm.onScreen[reports - 1]!.ids);
    // another list: the keyboard's next were the last one's
    const nexts = warm.next.length;
    await act(async () => useList.setState({ key: other, itemsKey: other }));
    expect(warm.next.slice(nexts)).toEqual([[]]);
    expect(warm.nothing).toBe(0);
    await act(async () => root.unmount());
    expect(warm.nothing).toBe(1);
  } finally {
    await act(async () => root.unmount());
    useApp.setState(app, true); useList.setState(list, true); useAppearance.setState(appearance, true); host.remove();
  }
});

it("plan 472: a mouse moving over a row aims at it (not its controls, a held button, touch, or a row moving under a still pointer); List's plain press warms at once; leaving or blurring ends it", async () => {
  const app = useApp.getState(), list = useList.getState(), appearance = useAppearance.getState();
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host);
  const items = Array.from({ length: 50 }, (_, i) => row(i + 1));
  // jsdom has no PointerEvent: a MouseEvent carrying its fields
  const pointer = (type: string, init: { pointerType?: string; buttons?: number; button?: number; movementX?: number; shiftKey?: boolean }) => {
    const e = new MouseEvent(type, { bubbles: true, button: init.button ?? 0, buttons: init.buttons ?? 0, shiftKey: init.shiftKey ?? false });
    Object.defineProperties(e, { pointerType: { value: init.pointerType ?? "mouse" }, movementX: { value: init.movementX ?? 0 }, movementY: { value: 0 } });
    return e;
  };
  try {
    useApp.setState({ selectedId: null });
    const key = listKey();
    useList.setState({ key, itemsKey: key, items, index: new Map(items.map((t, i) => [t.id, i])), loading: false, loadingMore: false, nextCursor: null });
    await act(async () => root.render(<ThreadList />));
    warm.pointer.length = 0;
    const subject = (id: number) => host.querySelector(`[data-thread-id="${id}"] [data-testid=row-subject]`)!;
    subject(3).dispatchEvent(pointer("pointermove", { movementX: 2 }));
    // the row's own check, a still pointer, a held button, a finger: none is aim
    host.querySelector('[data-thread-id="4"] [data-testid=row-pick]')!.dispatchEvent(pointer("pointermove", { movementX: 2 }));
    subject(5).dispatchEvent(pointer("pointermove", {}));
    subject(6).dispatchEvent(pointer("pointermove", { movementX: 2, buttons: 1 }));
    subject(7).dispatchEvent(pointer("pointermove", { movementX: 2, pointerType: "touch" }));
    subject(7).dispatchEvent(pointer("pointermove", { movementX: 2, pointerType: "" }));
    expect(warm.pointer).toEqual([[3, false], [null, false]]);
    // a press: only in List, only plain and primary
    warm.pointer.length = 0;
    // Split's press opens by itself; in List a range, a menu or a row's control ends the aim (Codex review #3)
    subject(8).dispatchEvent(pointer("pointerdown", {}));
    await act(async () => useAppearance.setState({ layout: "list" }));
    subject(8).dispatchEvent(pointer("pointerdown", { shiftKey: true }));
    subject(8).dispatchEvent(pointer("pointerdown", { button: 2 }));
    host.querySelector('[data-thread-id="8"] [data-testid=row-pick]')!.dispatchEvent(pointer("pointerdown", {}));
    subject(8).dispatchEvent(pointer("pointerdown", {}));
    expect(warm.pointer).toEqual([[null, true], [null, true], [null, true], [null, true], [8, true]]);
    warm.pointer.length = 0;
    host.querySelector("[role=listbox]")!.dispatchEvent(pointer("pointerleave", {}));
    window.dispatchEvent(new Event("blur"));
    expect(warm.pointer).toEqual([[null, false], [null, false]]);
  } finally {
    await act(async () => root.unmount());
    useApp.setState(app, true); useList.setState(list, true); useAppearance.setState(appearance, true); host.remove();
  }
});

it("plan 472: in Split the open conversation's successor is reported (the way it travelled, past the screen too); none in List or What matters", async () => {
  const app = useApp.getState(), list = useList.getState(), appearance = useAppearance.getState();
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host);
  const items = Array.from({ length: 100 }, (_, i) => row(i + 1));
  const settled = () => act(async () => { await Promise.resolve(); });
  try {
    useAppearance.setState({ layout: "split" });
    useApp.setState({ selectedId: null, today: false });
    const key = listKey();
    useList.setState({ key, itemsKey: key, items, index: new Map(items.map((t, i) => [t.id, i])), loading: false, loadingMore: false, nextCursor: null });
    await act(async () => root.render(<ThreadList />));
    warm.after.length = 0;
    // the last row long past the screen
    await act(async () => useApp.setState({ selectedId: 90 }));
    await settled();
    expect(warm.after.at(-1)).toBe(91);
    // travelling up: the one above
    const { noteTravel } = await import("~/state/app");
    await act(async () => { useApp.setState({ selectedId: 60 }); noteTravel(60, -1); });
    await settled();
    expect(warm.after.at(-1)).toBe(59);
    // the last row: the one before it
    await act(async () => useApp.setState({ selectedId: 100 }));
    await settled();
    expect(warm.after.at(-1)).toBe(99);
    await act(async () => useAppearance.setState({ layout: "list" }));
    await act(async () => useApp.setState({ selectedId: 20 }));
    await settled();
    expect(warm.after.at(-1)).toBe(null);
  } finally {
    await act(async () => root.unmount());
    useApp.setState(app, true); useList.setState(list, true); useAppearance.setState(appearance, true); host.remove();
  }
});

it("plan 158: the skip link with no rows lands on the list's first control, a preview's header as well as the list's", () => {
  useList.setState({ items: [] });
  document.body.innerHTML = '<section data-testid="thread-list"><div data-testid="action-preview-header"><button disabled>no</button><button id="first">Back</button></div></section>';
  skipToList();
  expect(document.activeElement?.id).toBe("first");
  document.body.innerHTML = "";
});

it("plan 483 (Codex review): Lumen's Archived chip, turned off from the keyboard, hands its focus to More, where Archived is", async () => {
  const app = useApp.getState(), list = useList.getState(), appearance = useAppearance.getState();
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host);
  try {
    useAppearance.setState({ design: "lumen" });
    useApp.setState({ ready: true, dialog: null, menuOpen: false, categoryId: 7, reviewCategoryId: null, categories: [{ id: 7, name: "Test" }] as never, view: "archive", selectedId: null, listFilters: new Map(), query: "" });
    await act(async () => root.render(<ThreadList />));
    const chip = host.querySelector<HTMLButtonElement>("[data-testid=quick-filter-archived-on]")!;
    expect(chip.getAttribute("aria-pressed")).toBe("true");
    chip.focus();
    await act(async () => chip.click());
    expect(useApp.getState().view).toBe("inbox");
    expect(chip.isConnected).toBe(false);
    expect(document.activeElement?.getAttribute("data-testid")).toBe("quick-filter-more");
  } finally {
    await act(async () => root.unmount());
    useApp.setState(app, true); useList.setState(list, true); useAppearance.setState(appearance, true); host.remove();
  }
});

it("plan 590: List's header by its width, a width near a line not flipping it back and forth", () => {
  const [one, all] = HEADER_ROOM;
  expect([300, one, all - 1, all].map((w) => nextRoom(0, w))).toEqual([0, 1, 1, 2]);
  expect([all - 10, all - 17, one - 10, one - 17].map((w) => nextRoom(2, w))).toEqual([2, 1, 1, 0]);
  // one that only just fits less isn't given more until it's all there
  expect(nextRoom(1, all - 1)).toBe(1);
  expect(nextRoom(0, one - 1)).toBe(0);
});
