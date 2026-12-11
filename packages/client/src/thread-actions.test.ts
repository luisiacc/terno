import type { ThreadSummary } from "@terno/core";
import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { RpcLike } from "./rpc";
import { actOnThreads, moveToCategory, moveToFolder, staysInView, swipeActs, type ListPlace } from "./thread-actions";

const INBOX: ListPlace = { view: "inbox", categoryId: null, reviewCategoryId: null, folder: null, query: "" };
const row = (id: number, extra: Partial<ThreadSummary> = {}) => ({ id, unread: true, inInbox: true, ...extra }) as ThreadSummary;

function holds() {
  const log: string[] = [];
  const hold = (kind: string) => (ids: readonly number[]) => {
    log.push(`${kind} ${ids.join()}`);
    return { end: () => log.push("end"), done: () => log.push("done") };
  };
  return { log, list: { hide: hold("hide"), patch: hold("patch") } };
}

describe("actOnThreads (plan 377)", () => {
  beforeAll(() => setLocale("en", en));

  it("takes Archive's rows out at once, says so with an Undo that puts them back", async () => {
    const calls: unknown[] = [];
    const rpc = { call: vi.fn(async (m: string, p: unknown) => (calls.push([m, p]), m === "threads.act" ? { affected: 1, undoId: 7 } : { restored: 1 })) } as unknown as RpcLike;
    const { log, list } = holds();
    const done = vi.fn();
    await actOnThreads(rpc, [row(1)], "archive", INBOX, list, { done, failed: vi.fn() });
    expect(log).toEqual(["hide 1", "done"]);
    expect(done.mock.calls[0]![0]).toBe("Archived");
    await done.mock.calls[0]![1]();
    expect(log.at(-1)).toBe("end");
    expect(calls.at(-1)).toEqual(["threads.undo", { undoId: 7 }]);
  });

  it("keeps a row that stays, changed; one conversation's read state says nothing; a search keeps its rows", async () => {
    const rpc = { call: vi.fn(async () => ({ affected: 1, undoId: 3 })) } as unknown as RpcLike;
    const a = holds();
    const done = vi.fn();
    await actOnThreads(rpc, [row(1)], "markRead", INBOX, a.list, { done, failed: vi.fn() });
    expect(a.log).toEqual(["patch 1", "done"]);
    expect(done).not.toHaveBeenCalled();
    const b = holds();
    await actOnThreads(rpc, [row(2)], "archive", { ...INBOX, query: "invoice" }, b.list, { done, failed: vi.fn() });
    expect(b.log).toEqual(["patch 2", "done"]);
  });

  it("puts the rows back and says why when the act fails", async () => {
    const rpc = { call: vi.fn(async () => { throw new Error("offline"); }) } as unknown as RpcLike;
    const { log, list } = holds();
    const failed = vi.fn();
    expect(await actOnThreads(rpc, [row(1)], "trash", INBOX, list, { done: vi.fn(), failed })).toBe(false);
    expect(log).toEqual(["hide 1", "end"]);
    expect(failed).toHaveBeenCalledWith("Couldn’t complete: offline");
  });

  it("swipes by where a row is", () => {
    expect(swipeActs(row(1))).toEqual({ leading: "markRead", trailing: "archive" });
    expect(swipeActs(row(1, { unread: false, inInbox: false }))).toEqual({ leading: "markUnread", trailing: "trash" });
    expect(swipeActs(row(1, { inTrash: true, inInbox: false })).trailing).toBe("moveToInbox");
    expect(swipeActs(row(1, { inSpam: true, inInbox: false })).trailing).toBe("notSpam");
    expect(staysInView({ ...INBOX, view: "trash" }, "moveToInbox")).toBe(false);
  });
});

describe("moves (plan 377)", () => {
  beforeAll(() => setLocale("en", en));

  it("to a category the Inbox hides: the row leaves, and the Undo takes the batch back", async () => {
    const calls: unknown[] = [];
    const rpc = { call: vi.fn(async (m: string, p: unknown) => (calls.push([m, p]), m === "categories.moveThreads" ? { batchId: 4, moved: [1], addedIds: [1] } : { removed: 1 })) } as unknown as RpcLike;
    const { log, list } = holds();
    const done = vi.fn();
    await moveToCategory(rpc, [row(1)], { id: 9, name: "Bills", showInInbox: false }, INBOX, list, { done, failed: vi.fn() });
    expect(log).toEqual(["hide 1", "done"]);
    expect(done.mock.calls[0]![0]).toBe("Moved to Bills");
    await done.mock.calls[0]![1]();
    expect(calls.at(-1)).toEqual(["categorize.undo", { batchId: 4 }]);
    // shown in the Inbox: it stays, in its new category
    const b = holds();
    await moveToCategory(rpc, [row(2)], { id: 9, name: "Bills", showInInbox: true }, INBOX, b.list, { done, failed: vi.fn() });
    expect(b.log).toEqual(["patch 2", "done"]);
  });

  it("to a folder: from the folder listed, the row leaves the Inbox, and Undo is threads.undo", async () => {
    const calls: unknown[] = [];
    const rpc = { call: vi.fn(async (m: string, p: unknown) => (calls.push([m, p]), { affected: 1, kept: 0, undoId: 8 })) } as unknown as RpcLike;
    const { log, list } = holds();
    const done = vi.fn();
    const place = { ...INBOX, view: "all" as const, accountId: 2, folder: "Label_1" };
    await moveToFolder(rpc, [row(1, { categoryIds: [] })], { accountId: 2, key: "Label_2", name: "Work" }, place, [], list, { done, failed: vi.fn() });
    expect(calls[0]).toEqual(["folders.moveThreads", { accountId: 2, folder: "Label_2", from: "Label_1", threadIds: [1] }]);
    expect(log).toEqual(["hide 1", "done"]);
    expect(done.mock.calls[0]![0]).toBe("Moved to Work");
  });
});
