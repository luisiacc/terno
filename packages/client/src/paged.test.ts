import type { ThreadSummary } from "@terno/core";
import type { ThreadPage } from "@terno/core/rpc";
import { RpcError } from "@terno/core/rpc";
import { describe, expect, it } from "vitest";
import { pagedThreads, type PagedState } from "./paged";
import type { RpcLike } from "./rpc";

/** a fake connection: each threads.list ask waits until the test answers it */
function fake() {
  const asks: { params: { cursor?: { id: number }; limit: number }; answer: (page: ThreadPage) => void; fail: (e: Error) => void }[] = [];
  const listeners = new Set<(e: { threadIds: number[]; views: boolean }) => void>();
  const rpc = {
    call: (_method: string, params: never) => new Promise((answer, fail) => asks.push({ params, answer, fail })),
    on: (_event: string, l: (e: { threadIds: number[]; views: boolean }) => void) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  } as unknown as RpcLike;
  const methods: string[] = [];
  (rpc as unknown as { call: unknown }).call = (method: string, params: never) => {
    methods.push(method);
    return new Promise((answer, fail) => asks.push({ params, answer, fail }));
  };
  return { rpc, asks, methods, change: (e = { threadIds: [] as number[], views: true }) => listeners.forEach((l) => l(e)) };
}
const row = (id: number) => ({ id }) as ThreadSummary;
const page = (ids: number[], next: number | null): ThreadPage => ({ items: ids.map(row), nextCursor: next === null ? null : { lastDate: 0, id: next } });
const settle = () => new Promise((r) => setTimeout(r, 0));
const ids = (s: PagedState | undefined) => s?.items.map((r) => r.id);

describe("pagedThreads (plan 397)", () => {
  it("pages on, and from the top asks for as many rows as are shown", async () => {
    const f = fake();
    let last: PagedState | undefined;
    const list = pagedThreads(f.rpc, { list: { view: "inbox" } }, (s) => (last = s), 2);
    expect(f.asks[0]!.params).toEqual({ view: "inbox", limit: 2 });
    list.more(); // nothing yet: the first page is on its way
    expect(f.asks).toHaveLength(1);
    f.asks[0]!.answer(page([1, 2], 2));
    await settle();
    expect(last).toMatchObject({ loading: false, done: false });
    list.more();
    list.more(); // one at a time
    expect(f.asks).toHaveLength(2);
    expect(f.asks[1]!.params).toMatchObject({ cursor: { id: 2 }, limit: 2 });
    f.asks[1]!.answer(page([2, 3], null));
    await settle();
    expect(ids(last)).toEqual([1, 2, 3]);
    expect(last!.done).toBe(true);
    f.change();
    expect(f.asks[2]!.params).toEqual({ view: "inbox", limit: 3 });
  });

  it("drops a page an ask from the top overtook, and coalesces changes", async () => {
    const f = fake();
    let last: PagedState | undefined;
    const list = pagedThreads(f.rpc, { list: { view: "inbox" } }, (s) => (last = s), 2);
    f.asks[0]!.answer(page([1, 2], 2));
    await settle();
    list.more(); // asks[1]
    f.change(); // asks[2]: from the top
    f.change();
    f.change();
    expect(f.asks).toHaveLength(3);
    f.asks[1]!.answer(page([9], null));
    await settle();
    expect(ids(last)).toEqual([1, 2]);
    f.asks[2]!.answer(page([5, 1], 1));
    await settle();
    expect(ids(last)).toEqual([5, 1]);
    // the changes while it was asked: once more
    expect(f.asks).toHaveLength(4);
  });

  it("hides an act's rows until it fails, or until an answer asked after it's done", async () => {
    const f = fake();
    let last: PagedState | undefined;
    const list = pagedThreads(f.rpc, { list: { view: "inbox" } }, (s) => (last = s), 5);
    f.asks[0]!.answer(page([1, 2, 3], null));
    await settle();
    const a = list.hide([2]);
    expect(ids(last)).toEqual([1, 3]);
    // an answer asked before the act was stored still holds the row: it stays hidden
    f.change();
    a.done();
    f.asks[1]!.answer(page([1, 2, 3], null));
    await settle();
    expect(ids(last)).toEqual([1, 3]);
    // the ask after it: an Undo put it back, and it shows
    f.asks[2]!.answer(page([1, 2, 3], null));
    await settle();
    expect(ids(last)).toEqual([1, 2, 3]);

    const b = list.hide([3]);
    const c = list.hide([3]);
    b.end();
    expect(ids(last)).toEqual([1, 2]);
    c.end();
    expect(ids(last)).toEqual([1, 2, 3]);
  });

  it("changes a row in place, and ignores a change to conversations it doesn't show", async () => {
    const f = fake();
    let last: PagedState | undefined;
    const list = pagedThreads(f.rpc, { list: { view: "inbox" } }, (s) => (last = s), 5);
    f.asks[0]!.answer(page([1, 2], null));
    await settle();
    const read = list.patch([2], (r) => ({ ...r, unread: false }), "read");
    expect(last!.items[1]).toEqual({ id: 2, unread: false });
    f.change({ threadIds: [7], views: false });
    expect(f.asks).toHaveLength(1);
    read.end();
    expect(last!.items[1]).toEqual({ id: 2 });
    f.change({ threadIds: [2], views: false });
    expect(f.asks).toHaveLength(2);
  });

  it("asks again for every row shown, past the backend's 500, page by page; and searches the same way", async () => {
    const f = fake();
    let last: PagedState | undefined;
    const list = pagedThreads(f.rpc, { search: { query: "x" } }, (s) => (last = s), 400);
    const n = (from: number, count: number) => Array.from({ length: count }, (_, i) => from + i);
    f.asks[0]!.answer(page(n(0, 400), 399));
    await settle();
    list.more();
    f.asks[1]!.answer(page(n(400, 400), 799));
    await settle();
    expect(last!.items).toHaveLength(800);
    f.change();
    expect(f.asks[2]!.params).toEqual({ query: "x", limit: 500 });
    f.asks[2]!.answer(page(n(0, 500), 499));
    await settle();
    expect(f.asks[3]!.params).toMatchObject({ cursor: { id: 499 }, limit: 300 });
    f.asks[3]!.answer(page(n(500, 300), 799));
    await settle();
    expect(last!.items).toHaveLength(800);
    expect(last!.done).toBe(false);
    expect(new Set(f.methods)).toEqual(new Set(["threads.search"]));
  });

  it("keeps its rows beside a failure, and says nothing after stop", async () => {
    const f = fake();
    const seen: PagedState[] = [];
    const list = pagedThreads(f.rpc, { list: { view: "inbox" } }, (s) => seen.push(s), 2);
    f.asks[0]!.answer(page([1], null));
    await settle();
    f.change();
    f.asks[1]!.fail(new Error("down"));
    await settle();
    expect(seen.at(-1)).toMatchObject({ error: "down", items: [{ id: 1 }] });
    list.stop();
    f.change();
    expect(f.asks).toHaveLength(2);
  });

  // plan 400, Astra's review 12: the pull's indicator went away as the refresh was asked, before its answer
  it("says when the refresh it was asked for has come, or failed; one asked meanwhile is the next ask's", async () => {
    const f = fake();
    let last: PagedState | undefined;
    const list = pagedThreads(f.rpc, { list: { view: "inbox" } }, (s) => (last = s), 2);
    const ended: string[] = [];
    // asked before the first answer: that ask started before it, so the next one is its own
    const first = list.refresh().then((r) => ended.push(`first ${r}`));
    f.asks[0]!.answer(page([1], null));
    await settle();
    expect(ended).toEqual([]);
    expect(f.asks).toHaveLength(2);
    // a second pull while it runs joins it
    const second = list.refresh().then((r) => ended.push(`second ${r}`));
    f.asks[1]!.answer(page([1, 2], null));
    await settle();
    expect(ended).toEqual(["first done"]);
    f.asks[2]!.fail(new Error("down"));
    await first;
    await second;
    expect(ended).toEqual(["first done", "second failed"]);
    expect(last).toMatchObject({ error: "down", items: [{ id: 1 }, { id: 2 }] });
    // a STALE answer asks again as the same refresh; a list that stops ends what waits
    const third = list.refresh();
    let r3: string | null = null;
    void third.then((r) => (r3 = r));
    f.asks[3]!.fail(new RpcError("STALE", "stale"));
    await settle();
    expect(r3).toBeNull();
    list.stop();
    expect(await third).toBe("stopped");
    expect(await list.refresh()).toBe("stopped");
  });

  describe("Astra's review of step 1", () => {
    it("1: a search's cursor gone STALE starts over from the top, as deep, a bounded number of times", async () => {
      const f = fake();
      let last: PagedState | undefined;
      const list = pagedThreads(f.rpc, { search: { query: "x" } }, (s) => (last = s), 2);
      f.asks[0]!.answer(page([1, 2], 2));
      await settle();
      list.more();
      f.asks[1]!.fail(new RpcError("STALE", "stale"));
      await settle();
      expect(f.asks[2]!.params).toEqual({ query: "x", limit: 4 });
      // a chained refresh that goes stale too: again, then it says so
      f.asks[2]!.fail(new RpcError("STALE", "stale"));
      await settle();
      f.asks[3]!.fail(new RpcError("STALE", "stale"));
      await settle();
      f.asks[4]!.fail(new RpcError("STALE", "stale"));
      await settle();
      expect(f.asks).toHaveLength(5);
      expect(last!.error).toBe("stale");
    });

    it("2: a search asks again on any change; a list does while a page is on its way", async () => {
      const f = fake();
      pagedThreads(f.rpc, { search: { query: "x" } }, () => {}, 2);
      f.asks[0]!.answer(page([1], null));
      await settle();
      f.change({ threadIds: [9], views: false });
      expect(f.asks).toHaveLength(2);
      const g = fake();
      const list = pagedThreads(g.rpc, { list: { view: "inbox" } }, () => {}, 2);
      g.asks[0]!.answer(page([1, 2], 2));
      await settle();
      list.more();
      g.change({ threadIds: [3], views: false });
      g.asks[1]!.answer(page([3], null));
      await settle();
      expect(g.asks).toHaveLength(3);
    });

    it("6: a conversation on two pages of a deep refresh comes once", async () => {
      const f = fake();
      let last: PagedState | undefined;
      const list = pagedThreads(f.rpc, { list: { view: "inbox" } }, (s) => (last = s), 3);
      f.asks[0]!.answer(page([1, 2, 3], 3));
      await settle();
      list.more();
      f.asks[1]!.answer(page([4, 5, 6], 6));
      await settle();
      f.change();
      f.asks[2]!.answer(page([1, 2, 3, 4, 5, 6].slice(0, 6), 6));
      await settle();
      expect(ids(last)).toEqual([1, 2, 3, 4, 5, 6]);
      // past one page: the second repeats a row
      const g = fake();
      let seen: PagedState | undefined;
      const deep = pagedThreads(g.rpc, { list: { view: "inbox" } }, (s) => (seen = s), 500);
      const n = (from: number, count: number) => Array.from({ length: count }, (_, i) => from + i);
      g.asks[0]!.answer(page(n(0, 500), 499));
      await settle();
      deep.more();
      g.asks[1]!.answer(page(n(500, 2), null));
      await settle();
      g.change();
      g.asks[2]!.answer(page(n(0, 500), 499));
      await settle();
      g.asks[3]!.answer(page([499, 500, 501], null));
      await settle();
      expect(seen!.items).toHaveLength(502);
      expect(new Set(ids(seen)).size).toBe(502);
    });

    it("7: a newer act on a row wins over an older one still running", async () => {
      const f = fake();
      let last: PagedState | undefined;
      const list = pagedThreads(f.rpc, { list: { view: "inbox" } }, (s) => (last = s), 5);
      f.asks[0]!.answer(page([1], null));
      await settle();
      list.patch([1], (r) => ({ ...r, unread: false }), "read");
      const unread = list.patch([1], (r) => ({ ...r, unread: true }), "read");
      unread.done();
      f.asks[1]!.answer({ items: [{ id: 1, unread: true } as ThreadSummary], nextCursor: null });
      await settle();
      expect(last!.items[0]).toEqual({ id: 1, unread: true });
    });
  });

  describe("Astra's review of step 2", () => {
    it("9: a newer act changing something else lays over an older one still running (Read, then Star)", async () => {
      const f = fake();
      let last: PagedState | undefined;
      const list = pagedThreads(f.rpc, { list: { view: "inbox" } }, (s) => (last = s), 5);
      f.asks[0]!.answer({ items: [{ id: 1, unread: true, starred: false } as ThreadSummary], nextCursor: null });
      await settle();
      list.patch([1], (r) => ({ ...r, unread: false }), "read");
      const star = list.patch([1], (r) => ({ ...r, starred: true }), "star");
      expect(last!.items[0]).toMatchObject({ unread: false, starred: true });
      // the star is stored and an answer asked after it comes before the read's: the read still shows
      star.done();
      f.asks[1]!.answer({ items: [{ id: 1, unread: true, starred: true } as ThreadSummary], nextCursor: null });
      await settle();
      expect(last!.items[0]).toMatchObject({ unread: false, starred: true });
    });
  });

describe("pagedThreads out of sight (plan 425)", () => {
  it("made out of sight: asks its first page, and a change meanwhile waits until it's back (code review, 5)", async () => {
    const f = fake();
    let last: PagedState | undefined;
    const list = pagedThreads(f.rpc, { list: { view: "inbox" } }, (s) => (last = s), 2, { paused: true });
    expect(f.asks).toHaveLength(1);
    f.change();
    f.asks[0]!.answer(page([1, 2], 2));
    await settle();
    expect(ids(last)).toEqual([1, 2]);
    expect(f.asks).toHaveLength(1);
    list.resume();
    expect(f.asks).toHaveLength(2);
  });

  it("a change's ask queued in sight waits once hidden; a pull's queued doesn't (code review, 5)", async () => {
    const f = fake();
    const list = pagedThreads(f.rpc, { list: { view: "inbox" } }, () => {}, 2);
    f.asks[0]!.answer(page([1, 2], 2));
    await settle();
    f.change(); // asks[1]
    f.change(); // queued behind it
    list.pause();
    f.asks[1]!.answer(page([1, 2], 2));
    await settle();
    expect(f.asks).toHaveLength(2);
    list.resume();
    expect(f.asks).toHaveLength(3);
    // a pull queued behind a change's ask, then hidden: it asks
    f.asks[2]!.answer(page([1, 2], 2));
    await settle();
    f.change(); // asks[3]
    const pulled = list.refresh();
    list.pause();
    f.asks[3]!.answer(page([1, 2], 2));
    await settle();
    expect(f.asks).toHaveLength(5);
    f.asks[4]!.answer(page([1, 2], 2));
    expect(await pulled).toBe("done");
  });

  it("the end reached while an ask from the top runs: its page is asked once that's answered, the same rows or not (code review, 2)", async () => {
    const f = fake();
    let last: PagedState | undefined;
    const list = pagedThreads(f.rpc, { list: { view: "inbox" } }, (s) => (last = s), 2);
    f.asks[0]!.answer(page([1, 2], 2));
    await settle();
    const shown = last!.items;
    f.change(); // asks[1]: from the top
    list.more(); // the end, reached meanwhile
    expect(f.asks).toHaveLength(2);
    f.asks[1]!.answer(page([1, 2], 2));
    await settle();
    expect(last!.items).toBe(shown); // the same rows, the same array: the list wouldn't ask again
    expect(f.asks).toHaveLength(3);
    expect(f.asks[2]!.params).toMatchObject({ cursor: { id: 2 }, limit: 2 });
    // a page an ask from the top overtook is asked again after it
    f.asks[2]!.answer(page([3], 3));
    await settle();
    list.more(); // asks[3]
    f.change(); // asks[4]
    f.asks[3]!.answer(page([4], null));
    f.asks[4]!.answer(page([1, 2, 3], 3));
    await settle();
    expect(f.asks).toHaveLength(6);
    expect(f.asks[5]!.params).toMatchObject({ cursor: { id: 3 } });
  });

  it("paused, notes a change instead of asking, asks no page, and asks once when it's back", async () => {
    const f = fake();
    let last: PagedState | undefined;
    const list = pagedThreads(f.rpc, { list: { view: "inbox" } }, (s) => (last = s), 2);
    f.asks[0]!.answer(page([1, 2], 2));
    await settle();
    list.pause();
    f.change();
    f.change();
    list.more();
    expect(f.asks).toHaveLength(1);
    list.resume();
    expect(f.asks).toHaveLength(2);
    expect(f.asks[1]!.params).toEqual({ view: "inbox", limit: 2 });
    f.asks[1]!.answer(page([3, 1], 1));
    await settle();
    expect(ids(last)).toEqual([3, 1]);
    // nothing came while paused: back in sight asks nothing
    list.pause();
    list.resume();
    expect(f.asks).toHaveLength(2);
  });

  it("paused, a pull still asks, and an act's hold and its confirming read run", async () => {
    const f = fake();
    let last: PagedState | undefined;
    const list = pagedThreads(f.rpc, { list: { view: "inbox" } }, (s) => (last = s), 5);
    f.asks[0]!.answer(page([1, 2, 3], null));
    await settle();
    list.pause();
    const refreshed = list.refresh();
    expect(f.asks).toHaveLength(2);
    f.asks[1]!.answer(page([1, 2, 3], null));
    expect(await refreshed).toBe("done");
    const archive = list.hide([2]);
    expect(ids(last)).toEqual([1, 3]);
    archive.done();
    expect(f.asks).toHaveLength(3);
    f.asks[2]!.answer(page([1, 3], null));
    await settle();
    expect(ids(last)).toEqual([1, 3]);
  });

  it("Archive, its confirming read, another pill, Undo, back: the row returns", async () => {
    const f = fake();
    let last: PagedState | undefined;
    const list = pagedThreads(f.rpc, { list: { view: "inbox" } }, (s) => (last = s), 5);
    f.asks[0]!.answer(page([1, 2, 3], null));
    await settle();
    const archive = list.hide([2]);
    archive.done();
    f.asks[1]!.answer(page([1, 3], null));
    await settle();
    expect(ids(last)).toEqual([1, 3]);
    list.pause(); // another pill chosen
    f.change({ threadIds: [2], views: true }); // the Undo's change
    expect(f.asks).toHaveLength(2);
    list.resume();
    f.asks[2]!.answer(page([1, 2, 3], null));
    await settle();
    expect(ids(last)).toEqual([1, 2, 3]);
  });

  it("a re-ask bringing the same rows keeps every row and the array, and pushes nothing", async () => {
    const f = fake();
    const pushed: PagedState[] = [];
    const full = (id: number, subject: string) => ({ id, subject, categoryIds: [4] }) as unknown as ThreadSummary;
    pagedThreads(f.rpc, { list: { view: "inbox" } }, (s) => pushed.push(s), 5);
    f.asks[0]!.answer({ items: [full(1, "a"), full(2, "b")], nextCursor: null });
    await settle();
    expect(pushed).toHaveLength(1);
    const [one, two] = pushed[0]!.items;
    f.change();
    f.asks[1]!.answer({ items: [full(1, "a"), full(2, "b")], nextCursor: null });
    await settle();
    expect(pushed).toHaveLength(1);
    // one row changed: the other is the object shown before
    f.change();
    f.asks[2]!.answer({ items: [full(1, "a"), full(2, "b2")], nextCursor: null });
    await settle();
    expect(pushed).toHaveLength(2);
    expect(pushed[1]!.items[0]).toBe(one);
    expect(pushed[1]!.items[1]).not.toBe(two);
    expect(pushed[1]!.items[1]).toMatchObject({ subject: "b2" });
  });

  it("a patched row keeps its object across publishes", async () => {
    const f = fake();
    let last: PagedState | undefined;
    const list = pagedThreads(f.rpc, { list: { view: "inbox" } }, (s) => (last = s), 5);
    f.asks[0]!.answer(page([1, 2, 3], null));
    await settle();
    list.patch([2], (r) => ({ ...r, unread: false }), "read");
    const read = last!.items[1];
    list.hide([3]);
    expect(ids(last)).toEqual([1, 2]);
    expect(last!.items[1]).toBe(read);
  });
});
});
