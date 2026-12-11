import type { ThreadSummary } from "@terno/core";
import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { addToCategory, inAllOf, removeFromCategory, reorderedBy } from "./categories";
import type { RpcLike } from "./rpc";
import type { ListPlace } from "./thread-actions";

const INBOX: ListPlace = { view: "inbox", categoryId: null, reviewCategoryId: null, folder: null, query: "" };
const row = (id: number, categoryIds: number[] = []) => ({ id, categoryIds, inInbox: true }) as unknown as ThreadSummary;
function holds() {
  const log: string[] = [];
  const hold = (kind: string) => (ids: readonly number[]) => (log.push(`${kind} ${ids.join()}`), { end: () => log.push("end"), done: () => log.push("done") });
  return { log, list: { hide: hold("hide"), patch: (ids: readonly number[]) => hold("patch")(ids) } };
}
const fakeRpc = (answers: Record<string, unknown>) => {
  const calls: [string, unknown][] = [];
  const rpc = { call: vi.fn(async (m: string, p: unknown) => (calls.push([m, p]), answers[m])) } as unknown as RpcLike;
  return { rpc, calls };
};

describe("Category ▸ (plan 382 §2)", () => {
  beforeAll(() => setLocale("en", en));

  it("checks a category only when every row is in it", () => {
    expect(inAllOf([row(1, [3]), row(2, [3, 4])], 3)).toBe(true);
    expect(inAllOf([row(1, [3]), row(2, [4])], 3)).toBe(false);
    expect(inAllOf([], 3)).toBe(false);
  });

  it("adds with an Undo through categorize.undo; nothing added, no Undo (Neon's review, 2)", async () => {
    const { rpc, calls } = fakeRpc({ "categories.addThreads": { batchId: 5, added: 1, addedIds: [1] }, "categorize.undo": { removed: 1 } });
    const { log, list } = holds();
    const done = vi.fn();
    expect(await addToCategory(rpc, [row(1)], { id: 3, name: "Bills", showInInbox: true }, INBOX, list, { done, failed: vi.fn() })).toBe("stayed");
    expect(log).toEqual(["patch 1", "done"]);
    expect(done.mock.calls[0]![0]).toBe("Added to Bills");
    await done.mock.calls[0]![1]();
    expect(calls.at(-1)).toEqual(["categorize.undo", { batchId: 5 }]);
    expect(log.at(-1)).toBe("end");
    // hidden from the Inbox: the row leaves it
    const none = fakeRpc({ "categories.addThreads": { batchId: null, added: 0, addedIds: [] } });
    const b = holds();
    expect(await addToCategory(none.rpc, [row(2)], { id: 3, name: "Bills", showInInbox: false }, INBOX, b.list, { done, failed: vi.fn() })).toBe("left");
    expect(b.log).toEqual(["hide 2", "done"]);
    expect(done.mock.calls[1]![1]).toBeNull();
  });

  it("a refused add puts the rows back and says why", async () => {
    const rpc = { call: vi.fn(async () => Promise.reject(new Error("gone"))) } as unknown as RpcLike;
    const { log, list } = holds();
    const failed = vi.fn();
    expect(await addToCategory(rpc, [row(1)], { id: 3, name: "Bills", showInInbox: false }, INBOX, list, { done: vi.fn(), failed })).toBe(false);
    expect(log).toEqual(["hide 1", "end"]);
    expect(failed).toHaveBeenCalledWith("Couldn’t add: gone");
  });

  it("removes without an Undo (as the desktop); in that category's list the row leaves", async () => {
    const { rpc, calls } = fakeRpc({ "categories.removeThreads": { removed: 1 } });
    const { log, list } = holds();
    const done = vi.fn();
    expect(await removeFromCategory(rpc, [row(1, [3])], { id: 3, name: "Bills" }, { ...INBOX, categoryId: 3 }, list, { done, failed: vi.fn() })).toBe("left");
    expect(calls[0]).toEqual(["categories.removeThreads", { categoryId: 3, threadIds: [1], reason: "user" }]);
    expect(log).toEqual(["hide 1", "done"]);
    expect(done).toHaveBeenCalledWith("1 removed from Bills", null);
    const b = holds();
    expect(await removeFromCategory(rpc, [row(1, [3])], { id: 3, name: "Bills" }, INBOX, b.list, { done, failed: vi.fn() })).toBe("stayed");
    expect(b.log).toEqual(["patch 1", "done"]);
  });

  it("moves a category up or down, never past an end", () => {
    const list = [{ id: 1 }, { id: 2 }, { id: 3 }];
    expect(reorderedBy(list, 2, -1)).toEqual([2, 1, 3]);
    expect(reorderedBy(list, 2, 1)).toEqual([1, 3, 2]);
    expect(reorderedBy(list, 1, -1)).toBeNull();
    expect(reorderedBy(list, 3, 1)).toBeNull();
    expect(reorderedBy(list, 7, 1)).toBeNull();
  });
});
