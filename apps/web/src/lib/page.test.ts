// @vitest-environment jsdom
/**
 * Plan 24: which page List shows, the ways in and out of it, and what Split
 * keeps exactly as it was. Node, the RPC client mocked.
 */
import type { ThreadSummary } from "@terno/core";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => {
  const g = globalThis as Record<string, unknown>;
  g.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  g.requestAnimationFrame = () => 0;
  return { handlers: {} as Record<string, (params: unknown) => Promise<unknown>>, calls: [] as string[] };
});

vi.mock("~/rpc/connection", () => ({
  client: {
    call: (method: string, params: unknown) => {
      fake.calls.push(method);
      return fake.handlers[method]?.(params) ?? Promise.resolve({ items: [], nextCursor: null, undoId: null });
    },
    on: () => () => {},
    onAnyEvent: () => () => {},
  },
}));

const { useAppearance } = await import("~/lib/appearance");
const { closePage, currentPage, forwardNavKey, openThread, pageOf } = await import("./page");
const { selectionInstead } = await import("./page-of");
const { act, toggleStar } = await import("./actions");
const { extendSelection, pickRow, pressRow, releaseRow, selectAll, selectWhere, toggleCurrent } = await import("./select");
const { loadThread, useThreads } = await import("~/state/threads");
const { openCompose } = await import("./compose");
const { useDrafts } = await import("./drafts");
const { getApp, navigate, setApp, setListAutoSelection, travelOf } = await import("~/state/app");
const { move, reply } = await import("./keyboard");
const { editCount, listAnchor, listKey, patchRows, refreshList, reloadList, syncRow, useList } = await import("~/state/list");

const row = (id: number): ThreadSummary => ({ id, unread: true, starred: false, categoryIds: [], lastDate: 1000 - id }) as unknown as ThreadSummary;
const layout = (l: "split" | "list") => useAppearance.setState({ layout: l });

beforeEach(async () => {
  fake.handlers = {};
  layout("list");
  const items = [row(1), row(2), row(3), row(4)];
  setApp({ view: "inbox", query: "", categoryId: null, reviewCategoryId: null, accountId: null, checked: new Set(), scope: null, readerOpen: false, compose: null, listFilters: new Map() });
  // a list load the mailbox change above started lands now, before the rows below are set
  await new Promise((r) => setTimeout(r, 0));
  fake.calls = [];
  setApp({ selectedId: 1 });
  useList.setState({ items, index: new Map(items.map((t, i) => [t.id, i])), key: listKey(), itemsKey: listKey() });
  fake.handlers["threads.act"] = async () => ({ undoId: null });
});

describe("the page (plan 24)", () => {
  it("List: the list until a conversation is opened, a new message wins; Split never has pages", () => {
    expect(currentPage()).toBe("list");
    setApp({ readerOpen: true });
    expect(currentPage()).toBe("thread");
    expect(pageOf({ compose: { key: "d", seq: 1 }, heldView: null, readerOpen: true, selectedId: 1 })).toBe("compose");
    expect(pageOf({ compose: null, heldView: null, readerOpen: true, selectedId: null })).toBe("list");
    // plan 182: a new message just sent keeps its page through its Undo window
    expect(pageOf({ compose: null, heldView: 7, readerOpen: false, selectedId: 1 })).toBe("compose");
    layout("split");
    expect(currentPage()).toBe("list");
  });

  it("opening in List ends a multi-selection (its actions must mean the open thread only, R2); Split keeps it", () => {
    setApp({ checked: new Set([2, 3]) });
    openThread(2);
    expect(getApp()).toMatchObject({ selectedId: 2, readerOpen: true });
    expect(getApp().checked.size).toBe(0);
    layout("split");
    setApp({ checked: new Set([3, 4]) });
    openThread(3);
    expect(getApp().checked.size).toBe(2);
  });

  it("a press only moves List's cursor (it may be a drag starting); the click opens. Split opens on the press, as before", () => {
    pressRow(3, { meta: false, ctrl: false, shift: false });
    expect(getApp()).toMatchObject({ selectedId: 3, readerOpen: false });
    releaseRow(3);
    expect(currentPage()).toBe("thread");
    layout("split");
    setApp({ readerOpen: false });
    pressRow(2, { meta: false, ctrl: false, shift: false });
    expect(getApp()).toMatchObject({ selectedId: 2, readerOpen: true });
  });

  it("List's checkbox checks a row without opening it or moving the cursor; ⇧ checks the range from the last one clicked", () => {
    setApp({ selectedId: 1, anchorId: null });
    pickRow(2, false);
    expect(getApp()).toMatchObject({ selectedId: 1, readerOpen: false, anchorId: 2 });
    expect([...getApp().checked]).toEqual([2]);
    expect(currentPage()).toBe("list");
    // ⇧ from the last one clicked, both ways
    pickRow(4, true);
    expect([...getApp().checked].sort()).toEqual([2, 3, 4]);
    pickRow(1, true);
    expect([...getApp().checked].sort()).toEqual([1, 2, 3, 4]);
    // a second click unchecks, as x does; ends "all N" too
    setApp({ scope: { key: listKey(), scope: { kind: "view" }, label: "", count: 9 } as never });
    pickRow(3, false);
    expect(getApp().scope).toBeNull();
    expect([...getApp().checked].sort()).toEqual([1, 2, 4]);
    // (Codex review) "all N", rows paged in after it: they show checked, so a click unchecks the one clicked and keeps the rest
    setApp({ checked: new Set([1, 2]), scope: { key: listKey(), scope: { kind: "view" }, label: "", count: 9 } as never });
    pickRow(3, false);
    expect([...getApp().checked].sort()).toEqual([1, 2, 4]);
    // ⇧ with nothing checked is one row: a range needs a start the user can see
    setApp({ checked: new Set(), anchorId: 1 });
    pickRow(3, true);
    expect([...getApp().checked]).toEqual([3]);
    // plan 590: beside an open conversation too, which stays open
    setApp({ checked: new Set(), readerOpen: true });
    pickRow(2, false);
    expect([...getApp().checked]).toEqual([2]);
    expect(getApp()).toMatchObject({ selectedId: 1, readerOpen: true });
  });

  it("navigating to another list closes the page", async () => {
    setApp({ readerOpen: true });
    navigate({ view: "sent" });
    expect(currentPage()).toBe("list");
    // the new list's load lands here, not in the next test
    await new Promise((r) => setTimeout(r, 0));
  });

  it("plan 590: an action that takes the open thread away opens the next one beside the list, as Split does", async () => {
    setApp({ selectedId: 2, readerOpen: true });
    await act("archive");
    expect(currentPage()).toBe("thread");
    expect(getApp().selectedId).toBe(3);
  });

  it("plan 590: a star and mark unread keep it open, as in Split", async () => {
    setApp({ selectedId: 2, readerOpen: true });
    await act("star");
    expect(currentPage()).toBe("thread");
    await act("markUnread");
    expect(currentPage()).toBe("thread");
    expect(getApp().selectedId).toBe(2);
  });

  it("an action on the list page, or in Split, changes no page", async () => {
    setApp({ selectedId: 2 });
    await act("archive");
    expect(getApp()).toMatchObject({ readerOpen: false, selectedId: 3 });
    layout("split");
    setApp({ readerOpen: true });
    await act("archive");
    expect(getApp().readerOpen).toBe(true);
  });

  it("closePage leaves a new message the way Esc does (kept if written), and lands on the list (R1)", () => {
    setApp({ selectedId: 2, readerOpen: false, compose: { key: "nope", seq: 1 } });
    expect(currentPage()).toBe("compose");
    closePage();
    expect(getApp().compose).toBeNull();
    expect(currentPage()).toBe("list");
  });

  it("plan 182 (Codex critique #6): a new message just sent is a page Back closes, and opening a conversation replaces", () => {
    setApp({ selectedId: 2, readerOpen: false, compose: null, heldView: 9 });
    expect(currentPage()).toBe("compose");
    closePage();
    expect(getApp().heldView).toBeNull();
    expect(currentPage()).toBe("list");
    setApp({ heldView: 9 });
    openThread(3);
    expect(getApp().heldView).toBeNull();
    expect(currentPage()).toBe("thread");
  });
});

describe("what the Codex code review found", () => {
  it("plan 590: a selection is made beside an open conversation as on the list alone; in List's What matters and People, where no row or bar would show it, none is (⌘A, x, ⇧J, * r), so nothing unseen is acted on", async () => {
    setApp({ selectedId: 2, readerOpen: true });
    selectAll();
    expect(getApp().checked.size).toBe(4);
    expect(currentPage()).toBe("thread");
    const rows = [row(1), row(2), row(3), row(4)];
    for (const place of [{ today: true }, { people: true }] as const) {
      const acted: unknown[] = [];
      fake.handlers["threads.act"] = async (params) => (acted.push((params as { threadIds: number[] }).threadIds), { undoId: null });
      setApp({ ...place, checked: new Set(), selectedId: null, readerOpen: false });
      useList.setState({ items: rows, index: new Map(rows.map((r, i) => [r.id, i])), key: listKey(), itemsKey: listKey() });
      selectAll();
      toggleCurrent();
      extendSelection(1);
      selectWhere(() => true);
      expect(getApp().checked.size).toBe(0);
      await act("trash");
      expect(acted).toEqual([]);
      setApp({ today: false, people: false });
    }
    // Split's reader says what's selected there: as ever
    layout("split");
    setApp({ today: true });
    useList.setState({ items: rows, index: new Map(rows.map((r, i) => [r.id, i])), key: listKey(), itemsKey: listKey() });
    selectAll();
    expect(getApp().checked.size).toBe(4);
    setApp({ today: false });
  });

  it("plan 590: a press beside a new message is only a press (it may be a drag): the click is what leaves the message", () => {
    setApp({ selectedId: 1, compose: { key: "k", seq: 1 } });
    pressRow(3, { meta: false, ctrl: false, shift: false });
    expect(getApp()).toMatchObject({ selectedId: 1, compose: { key: "k" } });
    releaseRow(3);
    expect(getApp()).toMatchObject({ selectedId: 3, compose: null });
    expect(currentPage()).toBe("thread");
  });

  it("plan 590: with one open beside the list, the press opens the next, as in Split; a press on a checked row opens it on the click alone", () => {
    setApp({ selectedId: 1, readerOpen: true });
    pressRow(3, { meta: false, ctrl: false, shift: false });
    expect(getApp()).toMatchObject({ selectedId: 3, readerOpen: true });
    setApp({ checked: new Set([2, 4]) });
    pressRow(2, { meta: false, ctrl: false, shift: false });
    expect(getApp()).toMatchObject({ selectedId: 3, readerOpen: true });
    expect(getApp().checked.size).toBe(2);
    releaseRow(2);
    expect(getApp()).toMatchObject({ selectedId: 2, readerOpen: true });
    expect(getApp().checked.size).toBe(0);
  });

  it("plan 590: Esc inside the mail clears the rows checked beside it first, then closes it", () => {
    const esc = () => forwardNavKey(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
    setApp({ selectedId: 2, readerOpen: true, checked: new Set([3, 4]) });
    esc();
    expect(getApp()).toMatchObject({ readerOpen: true, selectedId: 2 });
    expect(getApp().checked.size).toBe(0);
    esc();
    expect(currentPage()).toBe("list");
    expect(getApp().selectedId).toBe(2);
  });

  it("plan 590: rows checked beside an open conversation leave it the reader's: a reply there still opens, and only List's list alone or Split's selection refuses one", () => {
    const several = { scope: null, checked: new Set([3, 4]), compose: null, heldView: null, selectedId: 2 };
    expect(selectionInstead({ ...several, readerOpen: true })).toBe(false);
    expect(selectionInstead({ ...several, readerOpen: false })).toBe(true);
    layout("split");
    expect(selectionInstead({ ...several, readerOpen: true })).toBe(true);
    expect(selectionInstead({ ...several, checked: new Set([3]), readerOpen: true })).toBe(false);
  });

  it("plan 590: in a window too narrow for both, nothing is selected under what's open: not by a key, nor as the window narrows; the list alone selects as ever", () => {
    const wide = window.innerWidth;
    try {
      window.innerWidth = 800;
      selectAll();
      expect(getApp().checked.size).toBe(4);
      openThread(2);
      selectAll();
      toggleCurrent();
      expect(getApp().checked.size).toBe(0);
      window.innerWidth = 1200;
      selectAll();
      expect(getApp().checked.size).toBe(4);
      window.innerWidth = 800;
      setApp({ draftFocus: null });
      expect(getApp().checked.size).toBe(0);
    } finally {
      window.innerWidth = wide;
    }
  });

  it("plan 590: Split → List in What matters or People: what was selected goes, having no bar there to say so; a mailbox keeps it", () => {
    for (const [state, kept] of [[{ view: "all", today: true }, 0], [{ view: "all", people: true }, 0], [{ view: "inbox" }, 2]] as const) {
      layout("split");
      setApp({ today: false, people: false, ...state });
      setApp({ checked: new Set([1, 2]) });
      layout("list");
      expect(getApp().checked.size).toBe(kept);
    }
    // brought back later (Undo of what was done to them in Split)
    layout("list");
    setApp({ view: "all", today: true });
    setApp({ checked: new Set([1, 2]) });
    expect(getApp().checked.size).toBe(0);
    // and a person's page has no conversation selected behind it
    layout("split");
    setApp({ view: "all", today: false, people: true, person: "a@b.c", selectedId: 2, readerOpen: true });
    layout("list");
    expect(getApp().selectedId).toBeNull();
    setApp({ today: false, people: false, person: null });
  });

  it("plan 590: marking all N unread is by hand for the one open beside them: its dwell doesn't read it back", async () => {
    const { onReadSetByHand } = await import("./read-by-hand");
    const said: number[] = [];
    const off = onReadSetByHand((ids) => void said.push(...ids));
    setApp({ selectedId: 2, readerOpen: true, checked: new Set([1, 2, 3, 4]), scope: { key: listKey(), scope: { kind: "view", view: "inbox" }, label: "", count: 4 } as never });
    void act("markUnread").catch(() => {});
    off();
    expect(said).toContain(2);
  });

  it("⇧J while the list's first page is on its way moves and writes nothing (Codex code review)", async () => {
    const { getSelectionWriteRevision } = await import("~/state/app");
    closePage();
    setApp({ selectedId: 2 });
    useList.setState({ items: [], index: new Map(), itemsKey: "" });
    const revision = getSelectionWriteRevision();
    extendSelection(1);
    expect(getSelectionWriteRevision()).toBe(revision);
    expect(getApp()).toMatchObject({ selectedId: 2, checked: new Set() });
  });

  it("a conversation the list doesn't hold (a reload on one): its star toggles from what the reader shows (its read: read-on-show.test)", async () => {
    const acts: string[] = [];
    fake.handlers["threads.act"] = async (p) => (acts.push((p as { action: string }).action), { undoId: null });
    useThreads.setState({ details: new Map([[99, { thread: { ...row(99), starred: true, unread: true }, messages: [] } as never]]) });
    setApp({ selectedId: 99, readerOpen: true });
    toggleStar();
    await vi.waitFor(() => expect(acts).toEqual(["unstar"]));
  });

  it("Split → List lands on the list, the cursor kept (Split's open thread isn't a page)", () => {
    layout("split");
    setApp({ selectedId: 3, readerOpen: true });
    layout("list");
    expect(currentPage()).toBe("list");
    expect(getApp().selectedId).toBe(3);
  });

  it("plan 68 (Codex R5): another folder of the same account with one open is another list", () => {
    setApp({ view: "all", accountId: 2, folder: "Label_1" });
    setApp({ selectedId: 2, readerOpen: true });
    expect(currentPage()).toBe("thread");
    setApp({ folder: "Label_2" });
    expect(currentPage()).toBe("list");
  });

  it("a search with one open (the palette's, a sender's): the list shows with its results", () => {
    setApp({ selectedId: 2, readerOpen: true });
    setApp({ query: "factura" });
    expect(currentPage()).toBe("list");
  });

  it("List keeps a deep window through an ordinary refresh too (an archive 600 rows down returns to the same list)", async () => {
    const many = Array.from({ length: 1200 }, (_, i) => row(i + 1));
    useList.setState({ items: many, index: new Map(many.map((t, i) => [t.id, i])) });
    const limits: number[] = [];
    fake.handlers["threads.list"] = async (p) => {
      const { limit, cursor } = p as { limit: number; cursor?: { id: number } };
      limits.push(limit);
      const start = cursor ? cursor.id : 0;
      return { items: many.slice(start, start + limit), nextCursor: { lastDate: 0, id: start + limit } };
    };
    refreshList();
    await vi.waitFor(() => expect(limits).toEqual([500, 500, 200]));
    // an undo's refresh, a bulk result's: the same (third Codex review)
    limits.length = 0;
    await vi.waitFor(() => expect(useList.getState().items).toHaveLength(1200));
    void reloadList({ keepSelection: true });
    await vi.waitFor(() => expect(limits).toEqual([500, 500, 200]));
    // Split: today's single capped page
    limits.length = 0;
    await vi.waitFor(() => expect(useList.getState().items).toHaveLength(1200));
    layout("split");
    refreshList();
    await vi.waitFor(() => expect(limits).toEqual([500]));
  });
});

describe("what the fourth Codex review found", () => {
  it("an edit to one thread doesn't hold back another thread's refetched row (per-thread edit marks)", () => {
    const since = editCount();
    patchRows([1], (t) => ({ ...t, starred: true }));
    syncRow({ id: 4, starred: true, unread: true, categoryIds: [] }, since);
    expect(useList.getState().items[3]!.starred).toBe(true);
    // the edited one is still held back
    syncRow({ id: 1, starred: false, unread: true, categoryIds: [] }, since);
    expect(useList.getState().items[0]!.starred).toBe(true);
  });

  it("r on a conversation still loading, then Back: no draft is created and nothing takes focus later", async () => {
    let answer!: (v: unknown) => void;
    fake.handlers["threads.get"] = () => new Promise((r) => (answer = r));
    setApp({ accounts: [{ id: 1, email: "a@b.c" }] as never, draftFocus: null });
    const before = Object.keys(useDrafts.getState().drafts).length;
    openThread(4);
    const pending = openCompose("reply", 4);
    closePage({ focus: true });
    answer({ thread: { ...row(4), accountId: 1 }, messages: [{ id: 40, from: { name: "Ana", email: "ana@x.y" }, to: [], cc: [], subject: "Hola", isSent: false }] });
    await pending;
    expect(Object.keys(useDrafts.getState().drafts)).toHaveLength(before);
    expect(getApp().draftFocus).toBeNull();
  });

  it("a growing window refresh (after a stale cursor) grows, past 500 rows too", async () => {
    const many = Array.from({ length: 900 }, (_, i) => row(i + 1));
    const loaded = many.slice(0, 600);
    useList.setState({ items: loaded, index: new Map(loaded.map((t, i) => [t.id, i])) });
    fake.handlers["threads.list"] = async (p) => {
      const { limit, cursor } = p as { limit: number; cursor?: { id: number } };
      const start = cursor ? cursor.id : 0;
      return { items: many.slice(start, start + limit), nextCursor: start + limit < many.length ? { lastDate: 0, id: start + limit } : null };
    };
    await reloadList({ keepSelection: true, grow: true });
    expect(useList.getState().items).toHaveLength(700);
  });
});

describe("what the third Codex review found", () => {
  it("any fresh detail updates its row (stepping onto a conversation another client starred: its star toggles off)", async () => {
    const acts: string[] = [];
    fake.handlers["threads.act"] = async (p) => (acts.push((p as { action: string }).action), { undoId: null });
    fake.handlers["threads.get"] = async () => ({ thread: { ...row(3), starred: true }, messages: [] });
    setApp({ selectedId: 3, readerOpen: true });
    await loadThread(3, true);
    expect(useList.getState().items[2]!.starred).toBe(true);
    toggleStar();
    await vi.waitFor(() => expect(acts).toEqual(["unstar"]));
  });

  it("archiving a search result keeps it open beside the results (the row stays: it's a search), as in Split", async () => {
    setApp({ query: "concierto" });
    setApp({ selectedId: 2, readerOpen: true });
    await act("archive");
    expect(currentPage()).toBe("thread");
    expect(useList.getState().index.has(2)).toBe(true);
  });
});

describe("what the second Codex review found", () => {
  it("the open thread's row follows its refreshed detail while the list waits, so the star toggles the right way", async () => {
    const acts: string[] = [];
    fake.handlers["threads.act"] = async (p) => (acts.push((p as { action: string }).action), { undoId: null });
    setApp({ selectedId: 2, readerOpen: true });
    // another client starred it: the reader's detail says so; the covered list's row doesn't yet
    syncRow({ id: 2, starred: true, unread: true, categoryIds: [] }, editCount());
    toggleStar();
    await vi.waitFor(() => expect(acts).toEqual(["unstar"]));
  });

  it("a refetch older than an optimistic edit doesn't overwrite it", () => {
    const since = editCount();
    patchRows([3], (t) => ({ ...t, starred: true }));
    syncRow({ id: 3, starred: false, unread: true, categoryIds: [] }, since);
    expect(useList.getState().items[2]!.starred).toBe(true);
  });

  it("a search or another list while writing a new message shows the list (the draft left as Esc leaves it)", () => {
    setApp({ compose: { key: "k1", seq: 1 } });
    expect(currentPage()).toBe("compose");
    setApp({ query: "factura" });
    expect(currentPage()).toBe("list");
    expect(getApp().compose).toBeNull();
    setApp({ query: "", compose: { key: "k2", seq: 2 } });
    navigate({ view: "sent" });
    expect(currentPage()).toBe("list");
    expect(getApp().compose).toBeNull();
  });

  it("archiving the list's only thread from its page closes the page for good (nothing left to open with j)", async () => {
    useList.setState({ items: [row(7)], index: new Map([[7, 0]]) });
    setApp({ selectedId: 7, readerOpen: true });
    await act("archive");
    expect(getApp()).toMatchObject({ selectedId: null, readerOpen: false });
  });

  it("the window refresh reaches the rows that were on screen when new mail pushed them past the old count", async () => {
    // 100 loaded, the first row on screen is #95; 30 new threads arrive above everything
    const old = Array.from({ length: 100 }, (_, i) => row(i + 1));
    const fresh = Array.from({ length: 30 }, (_, i) => row(1000 + i));
    const now = [...fresh, ...old];
    useList.setState({ items: old, index: new Map(old.map((t, i) => [t.id, i])) });
    setApp({ selectedId: 96 });
    listAnchor.firstVisible = () => 95;
    fake.handlers["threads.list"] = async (p) => {
      const { limit, cursor } = p as { limit: number; cursor?: { id: number } };
      const start = cursor ? cursor.id : 0;
      return { items: now.slice(start, start + limit), nextCursor: start + limit < now.length ? { lastDate: 0, id: start + limit } : null };
    };
    refreshList();
    // the refresh landed (the new mail is in), and it reaches the rows that were on screen
    await vi.waitFor(() => expect(useList.getState().index.has(1000)).toBe(true));
    expect(useList.getState().index.has(95)).toBe(true);
    expect(useList.getState().index.has(96)).toBe(true);
    listAnchor.firstVisible = undefined;
  });
});

describe("the list's refresh beside what's open (plan 590)", () => {
  it("new mail refreshes the list while a conversation is open: its whole loaded window, in pieces of at most 500", async () => {
    const many = Array.from({ length: 1200 }, (_, i) => row(i + 1));
    useList.setState({ items: many, index: new Map(many.map((t, i) => [t.id, i])) });
    const limits: number[] = [];
    fake.handlers["threads.list"] = async (p) => {
      const { limit, cursor } = p as { limit: number; cursor?: { id: number } };
      limits.push(limit);
      const start = cursor ? cursor.id : 0;
      const items = many.slice(start, start + limit);
      return { items, nextCursor: start + limit < 2000 ? { lastDate: 0, id: start + limit } : null };
    };
    setApp({ selectedId: 2, readerOpen: true });
    refreshList();
    await vi.waitFor(() => expect(limits).toEqual([500, 500, 200]));
    await vi.waitFor(() => expect(useList.getState().items).toHaveLength(1200));
  });
});

describe("plan 210 (Codex code review): Esc from inside a mail frame", () => {
  it("puts What matters' open conversation away, as Esc outside the mail does; elsewhere in Split it closes nothing", () => {
    layout("split");
    setApp({ view: "all", today: true, selectedId: 2 });
    const esc = new KeyboardEvent("keydown", { key: "Escape", cancelable: true });
    forwardNavKey(esc);
    expect(getApp().selectedId).toBeNull();
    expect(esc.defaultPrevented).toBe(true);
    setApp({ today: false, view: "inbox", selectedId: 2 });
    forwardNavKey(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
    expect(getApp().selectedId).toBe(2);
  });
});

describe("plan 395: a removal steps on the way the cursor was moving", () => {
  const five = () => {
    const items = [row(1), row(2), row(3), row(4), row(5)];
    useList.setState({ items, index: new Map(items.map((t, i) => [t.id, i])), key: listKey(), itemsKey: listKey() });
  };

  it("after k, Archive opens the row above, and the next Archive goes on up (List and Split)", async () => {
    five();
    setApp({ selectedId: 4, readerOpen: true });
    move(-1, true);
    expect(getApp().selectedId).toBe(3);
    await act("archive");
    expect(currentPage()).toBe("thread");
    expect(getApp().selectedId).toBe(2);
    await act("archive");
    expect(getApp().selectedId).toBe(1);
    // at the top: nothing left above, so down
    await act("archive");
    expect(getApp().selectedId).toBe(4);
    layout("split");
    five();
    setApp({ selectedId: 3 });
    move(-1, true);
    await act("trash");
    expect(getApp().selectedId).toBe(1);
  });

  it("after j it's down, as before; a click on a row, even the one k reached, is down again", async () => {
    layout("split");
    five();
    setApp({ selectedId: 2 });
    move(1, true);
    await act("archive");
    expect(getApp().selectedId).toBe(4);
    move(-1, true);
    expect(getApp().selectedId).toBe(2);
    pressRow(2, { meta: false, ctrl: false, shift: false });
    await act("archive");
    expect(getApp().selectedId).toBe(4);
  });

  it("a ⌘-click checks without forgetting the way; a removal of several skips every removed row going up", async () => {
    layout("split");
    five();
    setApp({ selectedId: 5 });
    move(-1, true);
    pressRow(3, { meta: true, ctrl: true, shift: false });
    expect(travelOf(4)).toBe(-1);
    // ⇧K grows the range up: the cursor's way too
    extendSelection(-1);
    expect(getApp().selectedId).toBe(3);
    expect(travelOf(3)).toBe(-1);
    await act("archive", [3, 4]);
    expect(getApp().selectedId).toBe(2);
  });

  it("another list forgets it, even coming back to the same row (Codex critique #1)", () => {
    five();
    setApp({ selectedId: 3 });
    move(-1, true);
    expect(travelOf(2)).toBe(-1);
    setApp({ selectedId: null });
    setListAutoSelection(2);
    expect(travelOf(2)).toBe(1);
  });

  it("a search for the same row, and back, forgets it too (Codex code review)", () => {
    five();
    setApp({ selectedId: 3 });
    move(-1, true);
    setApp({ query: "subject:two" });
    setApp({ query: "" });
    expect(getApp().selectedId).toBe(2);
    expect(travelOf(2)).toBe(1);
  });

  it("a conversation that isn't among the loaded rows steps to the first that stays, not the second (Codex critique #4)", async () => {
    layout("split");
    five();
    setApp({ selectedId: 99 });
    await act("archive", [99]);
    expect(getApp().selectedId).toBe(1);
  });
});

describe("plan 578: the same Inbox list in Split and List (Codex code review)", () => {
  it("#1 one row checked in List with the cursor elsewhere: Split shows the cursor's, so the check, which its buttons would act on, goes; several stay, with their bar", () => {
    pickRow(3, false);
    layout("split");
    expect(getApp()).toMatchObject({ selectedId: 1, checked: new Set() });
    layout("list");
    pickRow(3, false);
    pickRow(4, false);
    layout("split");
    expect(getApp()).toMatchObject({ selectedId: 1, checked: new Set([3, 4]) });
    // the open one's own check is what the reader shows
    layout("list");
    setApp({ checked: new Set([1]) });
    layout("split");
    expect(getApp().checked).toEqual(new Set([1]));
  });

  it("#2 x checks a row of the list, never a conversation open over it (its check would be nowhere to see)", () => {
    layout("split");
    setApp({ selectedId: 77 });
    toggleCurrent();
    expect(getApp().checked.size).toBe(0);
    setApp({ selectedId: 2 });
    toggleCurrent();
    expect(getApp().checked).toEqual(new Set([2]));
  });

  it("#3 a conversation open over Split's list archived, List shown, then undone: the cursor is a row of the list", async () => {
    const { undoLast } = await import("./snack");
    fake.handlers["threads.list"] = async () => ({ items: [row(1), row(2), row(3), row(4)], nextCursor: null });
    fake.handlers["threads.act"] = async () => ({ undoId: 5 });
    setApp({ ready: true });
    layout("split");
    setApp({ selectedId: 77 });
    await act("archive");
    expect(getApp().selectedId).toBe(1);
    layout("list");
    fake.calls = [];
    undoLast();
    await vi.waitFor(() => expect(fake.calls).toContain("threads.list"));
    await new Promise((r) => setTimeout(r, 5));
    expect(getApp().selectedId).toBe(1);
    setApp({ ready: false });
  });
});

describe("plan 578: nothing open in Split (an Inbox pill just chosen; Codex's review)", () => {
  const visible = (id: number | null) => (listAnchor.firstVisible = id === null ? undefined : () => id);
  it("⌘-click opens the row it checks", () => {
    layout("split");
    setApp({ selectedId: null });
    pressRow(3, { meta: true, ctrl: true, shift: false });
    expect(getApp()).toMatchObject({ selectedId: 3, checked: new Set([3]) });
  });

  it("j and k open the first row on screen, wherever the list is scrolled", () => {
    layout("split");
    for (const delta of [1, -1]) {
      setApp({ selectedId: null });
      visible(3);
      move(delta);
      expect(getApp().selectedId).toBe(3);
    }
    visible(null);
    setApp({ selectedId: null });
    move(1);
    expect(getApp().selectedId).toBe(1);
  });

  it("List shown then has its cursor on the first row on screen", () => {
    setApp({ ready: true });
    layout("split");
    setApp({ selectedId: null });
    visible(3);
    layout("list");
    expect(getApp().selectedId).toBe(3);
    visible(null);
    setApp({ ready: false });
  });

  it("r has nothing to answer: it starts no message", async () => {
    layout("split");
    setApp({ selectedId: null });
    reply("reply");
    await new Promise((r) => setTimeout(r, 5));
    expect(getApp().compose).toBeNull();
    expect(Object.keys(useDrafts.getState().drafts)).toHaveLength(0);
  });
});

describe("plan 578: the Codex re-check", () => {
  const toggle = { meta: true, ctrl: true, shift: false };
  it("⌘-click with a conversation open over Split's list shows the row it checks: the reader's buttons act on what's shown", () => {
    layout("split");
    setApp({ selectedId: 77, readerOpen: true });
    pressRow(2, toggle);
    expect(getApp()).toMatchObject({ selectedId: 2, checked: new Set([2]) });
    // from a row of the list, it stays open and both are checked
    setApp({ selectedId: 1, checked: new Set() });
    pressRow(2, toggle);
    expect(getApp()).toMatchObject({ selectedId: 1, checked: new Set([1, 2]) });
  });

  it("Undo in List checks again only rows it shows", async () => {
    const { undoLast } = await import("./snack");
    setApp({ ready: true });
    // read, and gone from the unread list by the time it's undone
    fake.handlers["threads.list"] = async () => ({ items: [row(1), row(3)], nextCursor: null });
    fake.handlers["threads.act"] = async () => ({ undoId: 5 });
    layout("split");
    setApp({ selectedId: 2, checked: new Set([2, 3]), anchorId: 2 });
    await act("archive");
    layout("list");
    undoLast();
    await vi.waitFor(() => expect(getApp().checked).toEqual(new Set([3])));
    expect(getApp().anchorId).toBeNull();
    setApp({ ready: false });
  });

  it("List's page of a conversation that isn't in the list closes onto a row of it (Esc, or g i): e never acts on one unseen", () => {
    setApp({ ready: true });
    setApp({ selectedId: 77, readerOpen: true });
    closePage();
    expect(useList.getState().index.has(getApp().selectedId!)).toBe(true);
    setApp({ selectedId: 77, readerOpen: true });
    navigate({ view: "inbox" });
    expect(currentPage()).toBe("list");
    expect(useList.getState().index.has(getApp().selectedId!)).toBe(true);
    // one of its rows stays the cursor
    setApp({ selectedId: 3, readerOpen: true });
    closePage();
    expect(getApp().selectedId).toBe(3);
    setApp({ ready: false });
  });
});

describe("plan 473: Back through places, as installed (the Codex code review)", () => {
  const popped = () => new Promise<void>((r) => window.addEventListener("popstate", () => setTimeout(r, 0), { once: true }));

  it("#6 Back from an account's focus to the same list keeps the conversation it had open (Split)", async () => {
    const { installPage, bootPage, goBack } = await import("./page");
    const { focusAccount } = await import("./account-folders");
    layout("split");
    setApp({ accounts: [{ id: 1, email: "a@example.com", displayName: "A" }] as never, accountId: 1, soloAccountId: null });
    // the account's list, loaded, its third conversation open
    await new Promise((r) => setTimeout(r, 0));
    const items = [row(1), row(2), row(3), row(4)];
    useList.setState({ items, index: new Map(items.map((t, i) => [t.id, i])), key: listKey(), itemsKey: listKey() });
    setApp({ selectedId: 3 });
    const uninstall = installPage();
    bootPage();
    focusAccount(1);
    expect(getApp().soloAccountId).toBe(1);
    await Promise.resolve();
    const landed = popped();
    goBack();
    await landed;
    const { soloAccountId, accountId, selectedId } = getApp();
    expect({ soloAccountId, accountId, selectedId }).toEqual({ soloAccountId: null, accountId: 1, selectedId: 3 });
    uninstall();
  });

  it("plan 581: the browser's Back over a visit still waiting for its list ends the visit, the list shown the same or not", async () => {
    const { installPage, bootPage } = await import("./page");
    const { focusAccount } = await import("./account-folders");
    const { goingPolicy, stillGoing, visit, WAIT_MS } = await import("./going");
    layout("split");
    setApp({ accounts: [{ id: 1, email: "a@example.com", displayName: "A" }] as never, accountId: 1, soloAccountId: null });
    await new Promise((r) => setTimeout(r, 0));
    const uninstall = installPage();
    bootPage();
    focusAccount(1);
    await Promise.resolve();
    fake.handlers["threads.list"] = () => new Promise(() => {});
    goingPolicy.waits = true;
    visit({ view: "sent", accountId: null });
    expect(stillGoing()).toBe(true);
    const landed = popped();
    window.history.back();
    await landed;
    expect(stillGoing()).toBe(false);
    await new Promise((r) => setTimeout(r, WAIT_MS + 20));
    goingPolicy.waits = false;
    expect(getApp()).toMatchObject({ view: "inbox", accountId: 1, soloAccountId: null });
    uninstall();
  });

  it("re-check #7: a folder renamed during a search: the search's place follows it, so its step does too", async () => {
    const { installPage, bootPage, refolderPage } = await import("./page");
    layout("split");
    setApp({ accounts: [{ id: 2, email: "b@example.com", displayName: "B" }] as never, folders: [{ accountId: 2, key: "Work", selectable: true }] as never, view: "all", accountId: 2, folder: "Work" });
    const uninstall = installPage();
    bootPage();
    setApp({ query: "pago" });
    refolderPage(2, "Work", "Job");
    setApp({ folder: "Job" });
    expect((window.history.state as { place: { folder: string } }).place.folder).toBe("Job");
    setApp({ query: "" });
    uninstall();
  });

  it("re-check #3: a Forward that loads the page reopens a conversation only over the list it was opened on", async () => {
    const { installPage, bootPage } = await import("./page");
    const { placeOf } = await import("./place");
    layout("list");
    const mailbox = `${location.pathname}${location.search}`;
    const entry = { terno: 2, kind: "thread", id: 3, place: placeOf(getApp()), list: "a search's results", idx: 1, key: "k", mailbox, renames: 0, doc: "gone" };
    window.history.replaceState(entry, "", "#/thread/3");
    const real = performance.getEntriesByType.bind(performance);
    performance.getEntriesByType = ((type: string) => (type === "navigation" ? [{ type: "back_forward" }] : real(type))) as typeof performance.getEntriesByType;
    const uninstall = installPage();
    expect(bootPage()).toBeNull();
    // the same entry over this very list: reopened
    window.history.replaceState({ ...entry, list: listKey() }, "", "#/thread/3");
    expect(bootPage()).toBe(3);
    performance.getEntriesByType = real;
    uninstall();
  });

  it("#12 ⌘[ in a mail's frame and the desktop menu's echo of it are one Back, in either order; the menu's Forward is never taken for one", async () => {
    const { menuNav } = await import("./page");
    const key = () => new KeyboardEvent("keydown", { key: "[", ctrlKey: true, cancelable: true });
    setApp({ selectedId: 2, readerOpen: true });
    expect(currentPage()).toBe("thread");
    // the frame's key first: it closes the page; the menu's command after it is its echo
    forwardNavKey(key());
    expect(currentPage()).toBe("list");
    expect(menuNav(true)).toBe(false);
    expect(menuNav(false)).toBe(true);
    // the menu's first (as the accelerator may be): the frame's key after it does nothing more
    await new Promise((r) => setTimeout(r, 320));
    setApp({ selectedId: 2, readerOpen: true });
    expect(menuNav(true)).toBe(true);
    const e = key();
    forwardNavKey(e);
    expect([e.defaultPrevented, currentPage()]).toEqual([true, "thread"]);
  });
});
