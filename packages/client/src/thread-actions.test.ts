import type { Account, ThreadSummary } from "@terno/core";
import { RpcError } from "@terno/core/rpc";
import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { RpcLike } from "./rpc";
import { actLeaves, actOnThreads, categoryTargets, folderTargetOk, moveToCategory, moveToFolder, placeActionsOf, staysInView, swipeActs, swipeChoice, type ListPlace } from "./thread-actions";

const INBOX: ListPlace = { view: "inbox", categoryId: null, reviewCategoryId: null, folder: null, query: "" };
const row = (id: number, extra: Partial<ThreadSummary> = {}) => ({ id, unread: true, inInbox: true, ...extra }) as ThreadSummary;

function holds() {
  const log: string[] = [];
  const hold = (kind: string) => (ids: readonly number[] | string) => {
    log.push(`${kind} ${typeof ids === "string" ? ids : ids.join()}`);
    return { end: () => log.push("end"), done: () => log.push("done") };
  };
  return { log, list: { hide: hold("hide"), patch: (ids: readonly number[], _change: unknown, key: string) => hold(`patch`)([...ids, key].join(" ") as unknown as number[]) } };
}

describe("actOnThreads (plan 397)", () => {
  beforeAll(() => setLocale("en", en));

  it("takes Archive's rows out at once, says so with an Undo that puts them back", async () => {
    const calls: unknown[] = [];
    const rpc = { call: vi.fn(async (m: string, p: unknown) => (calls.push([m, p]), m === "threads.act" ? { affected: 1, undoId: 7 } : { restored: 1 })) } as unknown as RpcLike;
    const { log, list } = holds();
    const done = vi.fn();
    // the phone's reader goes back only when the conversation left the list it was opened from (Astra's step 3 review, 5)
    expect(await actOnThreads(rpc, [row(1)], "archive", INBOX, list, { done, failed: vi.fn() })).toBe("left");
    expect(log).toEqual(["hide 1", "done"]);
    expect(done.mock.calls[0]![0]).toBe("Archived");
    await done.mock.calls[0]![1]();
    expect(log.at(-1)).toBe("end");
    expect(calls.at(-1)).toEqual(["threads.undo", { undoId: 7 }]);
  });

  it("keeps a row that stays, changed; a search keeps its rows", async () => {
    const rpc = { call: vi.fn(async () => ({ affected: 1, undoId: 3 })) } as unknown as RpcLike;
    const a = holds();
    const done = vi.fn();
    expect(await actOnThreads(rpc, [row(1)], "markRead", INBOX, a.list, { done, failed: vi.fn() })).toBe("stayed");
    expect(a.log).toEqual(["patch 1 read", "done"]);
    const b = holds();
    expect(await actOnThreads(rpc, [row(2)], "archive", { ...INBOX, query: "invoice" }, b.list, { done, failed: vi.fn() })).toBe("stayed");
    // without a list to hold (the reader's), the answer is the same
    expect(await actOnThreads(rpc, [row(3)], "archive", INBOX, null, { done, failed: vi.fn() })).toBe("left");
    expect(await actOnThreads(rpc, [row(4)], "unstar", { ...INBOX, view: "starred" }, null, { done, failed: vi.fn() })).toBe("left");
    expect(b.log).toEqual(["patch 2 place", "done"]);
  });

  it("Astra's step 2 review, 3: one conversation's read or star says so with its exact Undo; nothing changed, nothing said", async () => {
    const calls: unknown[] = [];
    let undoId: number | null = 5;
    const rpc = { call: vi.fn(async (m: string, p: unknown) => (calls.push([m, p]), m === "threads.act" ? { affected: 1, undoId } : { restored: 2 })) } as unknown as RpcLike;
    const done = vi.fn();
    await actOnThreads(rpc, [row(1)], "markRead", INBOX, null, { done, failed: vi.fn() });
    expect(done.mock.calls[0]![0]).toBe("Marked as read");
    await done.mock.calls[0]![1]();
    expect(calls.at(-1)).toEqual(["threads.undo", { undoId: 5 }]);
    undoId = null;
    done.mockClear();
    await actOnThreads(rpc, [row(1)], "star", INBOX, null, { done, failed: vi.fn() });
    expect(done).not.toHaveBeenCalled();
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

  it("plan 455: each way swipes what it was set to, by the row's state and place", () => {
    const at = (right: string, left: string, extra: Partial<ThreadSummary> = {}) => swipeActs(row(1, extra), { right, left });
    expect(at("archive", "read")).toEqual({ leading: "archive", trailing: "markRead" });
    expect(at("read", "read", { unread: false })).toEqual({ leading: "markUnread", trailing: "markUnread" });
    expect(at("star", "trash")).toEqual({ leading: "star", trailing: "trash" });
    expect(at("star", "none", { starred: true })).toEqual({ leading: "unstar", trailing: null });
    expect(at("none", "none")).toEqual({ leading: null, trailing: null });
    // archived: Archive is Delete (today's); Delete is Delete
    expect(at("archive", "trash", { inInbox: false })).toEqual({ leading: "trash", trailing: "trash" });
    // in Trash both moving acts restore; in Spam Archive is Not spam and Delete deletes, as the menu's (Codex's critique, 2)
    const trash = { inTrash: true, inInbox: false };
    const spam = { inSpam: true, inInbox: false };
    expect(at("archive", "trash", trash)).toEqual({ leading: "moveToInbox", trailing: "moveToInbox" });
    expect(at("archive", "trash", spam)).toEqual({ leading: "notSpam", trailing: "trash" });
    // read and star stay themselves anywhere
    for (const place of [trash, spam]) expect(at("read", "star", place)).toEqual({ leading: "markRead", trailing: "star" });
    // a value a newer build wrote, or none given, is that way's default
    expect(at("snooze", "move")).toEqual({ leading: "markRead", trailing: "archive" });
    expect(swipeActs(row(1), { left: "star" })).toEqual({ leading: "markRead", trailing: "star" });
    expect([swipeChoice("snooze", "right"), swipeChoice(undefined, "left"), swipeChoice("none", "left")]).toEqual(["read", "archive", "none"]);
  });

  it("plan 419: All keeps a conversation moved to a tab; Newsletters loses one starred", () => {
    expect(staysInView({ ...INBOX, inboxPart: "all" }, "toPromotions")).toBe(true);
    expect(staysInView({ ...INBOX, inboxPart: "main" }, "toPromotions")).toBe(false);
    expect(staysInView({ ...INBOX, inboxPart: "newsletters" }, "star")).toBe(false);
    // plan 439: Newsletters hold every tab but Social
    expect(staysInView({ ...INBOX, inboxPart: "newsletters" }, "toPromotions")).toBe(true);
    expect(staysInView({ ...INBOX, inboxPart: "newsletters" }, "toPrimary")).toBe(true);
    expect(staysInView({ ...INBOX, inboxPart: "newsletters" }, "toOther")).toBe(true);
    expect(staysInView({ ...INBOX, inboxPart: "newsletters" }, "toSocial")).toBe(false);
    expect(staysInView({ ...INBOX, inboxPart: "main" }, "star")).toBe(true);
  });
});

describe("moves (plan 397)", () => {
  beforeAll(() => setLocale("en", en));

  it("to a category the Inbox hides: the row leaves, and the Undo takes the batch back", async () => {
    const calls: unknown[] = [];
    const rpc = { call: vi.fn(async (m: string, p: unknown) => (calls.push([m, p]), m === "categories.moveThreads" ? { batchId: 4, moved: [1], addedIds: [1] } : { removed: 1 })) } as unknown as RpcLike;
    const { log, list } = holds();
    const done = vi.fn();
    expect(await moveToCategory(rpc, [row(1)], { id: 9, name: "Bills", showInInbox: false }, INBOX, list, { done, failed: vi.fn() })).toBe("left");
    expect(log).toEqual(["hide 1", "done"]);
    expect(done.mock.calls[0]![0]).toBe("Moved to Bills");
    await done.mock.calls[0]![1]();
    expect(calls.at(-1)).toEqual(["categorize.undo", { batchId: 4 }]);
    // shown in the Inbox: it stays, in its new category
    const b = holds();
    expect(await moveToCategory(rpc, [row(2)], { id: 9, name: "Bills", showInInbox: true }, INBOX, b.list, { done, failed: vi.fn() })).toBe("stayed");
    expect(b.log).toEqual(["patch 2 category", "done"]);
  });

  it("to a folder: from the folder listed, the row leaves the Inbox, and Undo is threads.undo", async () => {
    const calls: unknown[] = [];
    const rpc = { call: vi.fn(async (m: string, p: unknown) => (calls.push([m, p]), { affected: 1, kept: 0, undoId: 8 })) } as unknown as RpcLike;
    const { log, list } = holds();
    const done = vi.fn();
    const place = { ...INBOX, view: "all" as const, accountId: 2, folder: "Label_1" };
    expect(await moveToFolder(rpc, [row(1, { accountId: 2, categoryIds: [] })], { accountId: 2, key: "Label_2", name: "Work" }, place, [], list, { done, failed: vi.fn() })).toBe("left");
    expect(calls[0]).toEqual(["folders.moveThreads", { accountId: 2, folder: "Label_2", from: "Label_1", threadIds: [1] }]);
    expect(log).toEqual(["hide 1", "done"]);
    expect(done.mock.calls[0]![0]).toBe("Moved to Work");
  });

  it("Astra's step 2 review, 4: never to the folder listed on screen (it would only clear the Inbox flag)", async () => {
    const rpc = { call: vi.fn() } as unknown as RpcLike;
    const place = { ...INBOX, view: "all" as const, accountId: 2, folder: "Label_1" };
    const r = row(1, { accountId: 2, categoryIds: [] });
    expect(folderTargetOk([r], place, { accountId: 2, key: "Label_1" })).toBe(false);
    expect(folderTargetOk([r], place, { accountId: 2, key: "Label_2" })).toBe(true);
    expect(folderTargetOk([r], { ...place, query: "x" }, { accountId: 2, key: "Label_1" })).toBe(true);
    expect(await moveToFolder(rpc, [r], { accountId: 2, key: "Label_1", name: "Work" }, place, [], null, { done: vi.fn(), failed: vi.fn() })).toBe(false);
    expect(rpc.call).not.toHaveBeenCalled();
  });

  it("Astra's step 2 review, 5: a move stored before a later step failed keeps its Undo on the failure", async () => {
    const calls: unknown[] = [];
    const rpc = { call: vi.fn(async (m: string, p: unknown) => { calls.push([m, p]); if (m === "folders.moveThreads") throw new RpcError("INTERNAL", "disk full", { undoId: 9 }); return { restored: 1 }; }) } as unknown as RpcLike;
    const failed = vi.fn();
    await moveToFolder(rpc, [row(1, { accountId: 2, categoryIds: [] })], { accountId: 2, key: "Label_2", name: "Work" }, { ...INBOX, accountId: 2 }, [], null, { done: vi.fn(), failed });
    expect(failed.mock.calls[0]![0]).toContain("disk full");
    await failed.mock.calls[0]![1]();
    expect(calls.at(-1)).toEqual(["threads.undo", { undoId: 9 }]);
  });

  it("Astra's step 2 review, 8: a conversation may move to a category it's in with another, not to its only one", () => {
    const cats = [{ id: 1 }, { id: 2 }, { id: 3 }];
    expect(categoryTargets({ categoryIds: [1, 2] }, cats).map((c) => c.id)).toEqual([1, 2, 3]);
    expect(categoryTargets({ categoryIds: [1] }, cats).map((c) => c.id)).toEqual([2, 3]);
  });
});

describe("a row's acts by where it is (Astra's step 2 review, 7)", () => {
  const gmail = [{ id: 1, kind: "gmail", separateTabs: true }] as Account[];
  const acts = (r: ThreadSummary, accounts: Account[] = gmail) => placeActionsOf(r, accounts).map((a) => (a.restore ? `${a.action}:restore` : a.action));
  it("Spam: Not spam and Delete, never Move to Inbox too; Trash: Restore; the archive: back to the Inbox", () => {
    expect(acts(row(1, { inSpam: true, inInbox: false }))).toEqual(["notSpam", "trash"]);
    expect(acts(row(1, { inTrash: true, inInbox: false }))).toEqual(["moveToInbox:restore"]);
    expect(acts(row(1, { inInbox: false }))).toEqual(["moveToInbox", "trash", "spam"]);
    expect(acts(row(1))).toEqual(["archive", "trash", "spam"]);
  });
  it("a Promotions row its account keeps apart can go to the Inbox; one in an account that doesn't, can't", () => {
    const promo = row(1, { accountId: 1, tab: 2 });
    expect(acts(promo)).toEqual(["moveToInbox", "archive", "trash", "spam"]);
    expect(acts(promo, [{ id: 1, kind: "gmail", separateTabs: false } as Account])).toEqual(["archive", "trash", "spam"]);
  });
});

describe("an act that takes its row out of the list (plan 399 §1)", () => {
  it("leaves where the list wouldn't hold it, never in a search's results", () => {
    const inbox: ListPlace = { view: "inbox", query: "", folder: null, categoryId: null, reviewCategoryId: null };
    expect(actLeaves(inbox, "archive")).toBe(true);
    expect(actLeaves(inbox, "markRead")).toBe(false);
    expect(actLeaves({ ...inbox, query: "invoice" }, "archive")).toBe(false);
  });
});
