import { describe, expect, it } from "vitest";
import type { MailStore } from "../mail-store";
import { DONE_KIND, doneKey, type FilterSync } from "../category-sync";
import type { SyncChange } from "../sync-records";
import { ingest, msg, threadOf, withAccounts } from "./fixtures";

const NOW = Date.UTC(2026, 11, 7, 12);
const ACCT = "acct-c";
const hlc = (n: number) => `${NOW.toString(36).padStart(10, "0")}.${n.toString(36).padStart(4, "0")}.i1`;
let n = 0;
const change = (kind: string, key: string, value: unknown): SyncChange => {
  const at = hlc(++n);
  const v = JSON.stringify(value);
  return { acct: ACCT, mirror: [{ kind, key, hlc: at, deleted: false, value: v, holds: "" }], outbox: [{ kind, key, hlc: at, payload: JSON.stringify({ v, d: false, h: "" }) }], now: NOW };
};

/**
 * Plan 321: categories and filters named alike on every device (`sync_id`), a thread's categories as another device's
 * record says (`reconcileThread`), and the commands that write their records with their change (only when they changed
 * something). The same in both stores.
 */
export function defineCategorySyncConformance(fresh: () => Promise<MailStore>): void {
  describe("categories and filters on every device (plan 321)", () => {
    const queued = async (s: MailStore) => (await s.syncRecords.outbox.next(ACCT, 100)).map((e) => `${e.kind}:${e.key}`);

    it("a new category and filter get a name of their own, another device's keep theirs; a name taken can't be given twice", async () => {
      const s = await fresh();
      const a = await s.categories.create("Travel", "cyan");
      expect(a.syncId).toMatch(/^[0-9a-f-]{36}$/);
      const b = await s.categories.create("Bills", "emerald", { syncId: "cat-b" });
      expect(b.syncId).toBe("cat-b");
      expect((await s.categories.list()).map((c) => c.syncId)).toEqual([a.syncId, "cat-b"]);
      const f = await s.filters.save({ name: "F", enabled: true, source: "manual", rule: { match: "all", conditions: [{ field: "from", op: "contains", value: "x" }], actions: [{ type: "archive" }] } }, NOW);
      expect(f.syncId).toMatch(/^[0-9a-f-]{36}$/);
      const g = await s.filters.save({ name: "G", enabled: true, source: "learned", learnedKey: "k1", syncId: "fil-g", rule: { match: "all", conditions: [{ field: "from", op: "contains", value: "y" }], actions: [{ type: "star" }] } }, NOW);
      expect([g.syncId, g.learnedKey]).toEqual(["fil-g", "k1"]);
      // a first join's merge: the account's name for one of this device's
      expect(await s.categories.setSyncId("category", a.id, "cat-b")).toBe(false);
      expect(await s.categories.setSyncId("category", a.id, "cat-a")).toBe(true);
      expect(await s.categories.setSyncId("category", b.id, "cat-b")).toBe(true);
      expect(await s.categories.setSyncId("filter", f.id, "fil-f")).toBe(true);
      expect(await s.categories.setSyncId("filter", 999_999, "fil-x")).toBe(false);
      expect((await s.categories.list()).find((c) => c.id === a.id)?.syncId).toBe("cat-a");
      expect((await s.filters.get(f.id))?.syncId).toBe("fil-f");
      expect(await s.categories.fillSyncIds(10)).toEqual({ filled: 0, more: false });
    });

    it("each command writes its record with its change, and nothing when it changed nothing", async () => {
      const s = await fresh();
      const [acct] = await withAccounts(s, 1);
      await ingest(s, [msg({ accountId: acct!, providerMsgId: "c1" })], NOW);
      const t = await threadOf(s, "c1");
      const c = await s.categories.create("Travel", "cyan", {}, change("cat", "k1", { name: "Travel" }));
      await s.categories.update(c.id, { color: "rose" }, change("cat", "k2", {}));
      await s.categories.update(999_999, { color: "rose" }, change("cat", "gone", {}));
      await s.categories.reorder([c.id], change("catOrder", "o", []));
      await s.categories.add({ categoryId: c.id, threadIds: [t], addedBy: "user", now: NOW }, change("threadCats", "t1", {}));
      // already there: nothing added, nothing written
      await s.categories.add({ categoryId: c.id, threadIds: [t], addedBy: "user", now: NOW }, change("threadCats", "t2", {}));
      await s.categories.remove({ categoryId: c.id, threadIds: [t], reason: "user", now: NOW }, change("threadCats", "t3", {}));
      await s.categories.remove({ categoryId: c.id, threadIds: [t], reason: "user", now: NOW }, change("threadCats", "t4", {}));
      await s.categorize.reject(t, c.id, NOW, change("reject", "r1", {}));
      await s.putAway.keep({ categoryId: c.id, sender: "ana@example.com", threadId: null, now: NOW }, change("kept", "k", {}));
      await s.putAway.keep({ categoryId: c.id, sender: "ana@example.com", threadId: null, now: NOW }, change("kept", "k-again", {}));
      await s.putAway.removeKept(c.id, "ana@example.com", change("kept", "k-off", {}));
      await s.putAway.removeKept(c.id, "ana@example.com", change("kept", "k-off-again", {}));
      await s.forwards.setCategory(c.id, { addresses: [{ name: "", email: "b@x.com" }], enabled: true }, NOW, change("cat", "fwd", {}));
      await s.forwards.setCategory(999_999, null, NOW, change("cat", "fwd-gone", {}));
      const f = await s.filters.save({ name: "F", enabled: true, source: "manual", rule: { match: "all", conditions: [{ field: "from", op: "contains", value: "x" }], actions: [{ type: "archive" }] } }, NOW, change("filter", "f1", {}));
      await s.filters.delete(f.id, undefined, change("filter", "f2", {}));
      await s.categories.delete(c.id, change("cat", "del", {}));
      await s.categories.delete(c.id, change("cat", "del-again", {}));
      expect(await queued(s)).toEqual(["cat:k1", "cat:k2", "catOrder:o", "threadCats:t1", "threadCats:t3", "reject:r1", "kept:k", "kept:k-off", "cat:fwd", "filter:f1", "filter:f2", "cat:del"]);
    });

    it("a rule's forwarding `since` is read with it and set as another device's record has it", async () => {
      const s = await fresh();
      const c = await s.categories.create("Travel", "cyan");
      expect(await s.forwards.setSince({ kind: "category", id: c.id }, NOW - 5)).toBe(false);
      await s.forwards.setCategory(c.id, { addresses: [{ name: "", email: "b@x.com" }], enabled: true }, NOW);
      expect(await s.forwards.setSince({ kind: "category", id: c.id }, NOW - 5)).toBe(true);
      expect((await s.categories.list())[0]?.forward).toEqual({ addresses: [{ name: "", email: "b@x.com" }], enabled: true, since: NOW - 5 });
      const f = await s.filters.save({ name: "F", enabled: true, source: "manual", rule: { match: "all", conditions: [{ field: "from", op: "contains", value: "x" }], actions: [{ type: "forward", to: [{ name: "", email: "b@x.com" }] }] } }, NOW);
      expect(f.forwardSince).toBe(NOW);
      expect(await s.forwards.setSince({ kind: "filter", id: f.id }, NOW - 7)).toBe(true);
      expect((await s.filters.get(f.id))?.forwardSince).toBe(NOW - 7);
    });

    it("a thread's categories as a person's record says: the set replaces the machine's and other filings, a newer filter's filing stays, the adds and removals train", async () => {
      const s = await fresh();
      const [acct] = await withAccounts(s, 1);
      await ingest(s, [msg({ accountId: acct!, providerMsgId: "r1", from: { name: "Shop", email: "shop@example.com" } })], NOW);
      const t = await threadOf(s, "r1");
      const [receipts, travel, work, old, later] = await Promise.all(["Receipts", "Travel", "Work", "Old", "Later"].map((name) => s.categories.create(name, "cyan")));
      await s.categories.add({ categoryId: receipts!.id, threadIds: [t], addedBy: "auto", now: NOW - 5000 });
      await s.categories.add({ categoryId: old!.id, threadIds: [t], addedBy: "filter", now: NOW - 5000 });
      await s.categories.add({ categoryId: later!.id, threadIds: [t], addedBy: "filter", now: NOW + 5000 });
      await s.categories.add({ categoryId: work!.id, threadIds: [t], addedBy: "auto", now: NOW - 5000 });
      // the other device right-clicked Travel onto the thread it showed in Receipts, and had taken it out of Work
      const r = await s.categories.reconcileThread({ threadId: t, set: [receipts!.id, travel!.id], removed: [work!.id], addedBy: "user", keepFiltersAfter: NOW, now: NOW });
      expect(r.added).toEqual([travel!.id]);
      expect(r.removed.sort()).toEqual([old!.id, work!.id].sort());
      const after = await s.categories.memberships([t]);
      expect(after.map((m) => [m.categoryId, m.addedBy]).sort()).toEqual([[receipts!.id, "auto"], [travel!.id, "user"], [later!.id, "filter"]].sort());
      const examples = (await s.debug.snapshot()).examples.filter((e) => e.threadId === t).map((e) => [e.categoryId, e.label, e.source]);
      expect(examples.sort()).toEqual([[travel!.id, 1, "user"], [work!.id, -1, "removal"]].sort());
      // "not this" for a category it was never in here
      await s.categories.reconcileThread({ threadId: t, set: [receipts!.id, travel!.id, later!.id], removed: [old!.id], addedBy: "user", keepFiltersAfter: NOW, now: NOW + 1 });
      expect((await s.debug.snapshot()).examples.find((e) => e.threadId === t && e.categoryId === old!.id)).toMatchObject({ label: -1, source: "removal" });
      // a machine's decision replaces only the machine's filings, and trains nothing
      const d = await s.categories.reconcileThread({ threadId: t, set: [work!.id], removed: [], addedBy: "auto", keepFiltersAfter: NOW, now: NOW + 2 });
      expect(d).toMatchObject({ added: [work!.id], removed: [receipts!.id] });
      expect((await s.categories.memberships([t])).map((m) => m.categoryId).sort()).toEqual([travel!.id, work!.id, later!.id].sort());
      expect((await s.debug.snapshot()).examples.some((e) => e.threadId === t && e.categoryId === work!.id && e.label > 0)).toBe(false);
      // a thread or a category gone meanwhile: nothing, no error
      expect(await s.categories.reconcileThread({ threadId: 999_999, set: [travel!.id], removed: [], addedBy: "user", keepFiltersAfter: NOW, now: NOW })).toEqual({ added: [], removed: [], deltas: [] });
      await s.categories.reconcileThread({ threadId: t, set: [999_999], removed: [999_998], addedBy: "user", keepFiltersAfter: NOW + 10_000, now: NOW + 3 });
      expect(await s.categories.memberships([t])).toEqual([]);
    });

    /** a syncing device's filters (§5), with the done records its units write */
    const syncing = (s: MailStore, accounts: Map<number, { kind: string; key: string }>) => {
      let k = 0;
      const sync: FilterSync = {
        acct: ACCT,
        accounts,
        done: (writes) => {
          const at = hlc(1000 + ++k);
          return { acct: ACCT, mirror: writes.map((w) => ({ kind: DONE_KIND, key: w.key, hlc: at, deleted: false, value: "{}", holds: w.holds })), outbox: writes.map((w) => ({ kind: DONE_KIND, key: w.key, hlc: at, payload: JSON.stringify({ v: "{}", d: false, h: w.holds }) })), now: NOW };
        },
      };
      return sync;
    };
    const archiveRule = (categoryId: number, body = false) => ({ match: "all" as const, conditions: [{ field: body ? ("body" as const) : ("subject" as const), op: "contains" as const, value: "invoice" }], actions: [{ type: "archive" as const }, { type: "addCategory" as const, categoryId }] });

    it("§5: a syncing device's filter files a first sync's mail but acts on live mail only; a message another device acted on is skipped; what it acts on it says so in the same unit", async () => {
      const s = await fresh();
      const [acct] = await withAccounts(s, 1);
      const c = await s.categories.create("Bills", "cyan");
      const f = await s.filters.save({ name: "Bills", enabled: true, source: "manual", rule: archiveRule(c.id) }, NOW);
      const sync = syncing(s, new Map([[acct!, { kind: "gmail", key: "gmail\u0000me0@example.com" }]]));
      // a first sync's mail: filed, still in the Inbox, nothing queued, nothing recorded
      const old = await s.sync.ingest([msg({ accountId: acct!, providerMsgId: "old1", subject: "invoice 1" })], { applyFilters: true, now: NOW, classifier: null, filterSync: { ...sync, live: false } });
      expect(old.opIds).toEqual([]);
      const oldThread = await threadOf(s, "old1");
      expect((await s.categories.memberships([oldThread])).map((m) => m.categoryId)).toEqual([c.id]);
      expect((await s.threads.summaries([oldThread]))[0]?.inInbox).toBe(true);
      // live mail another device already archived (its done record pulled before)
      const doneElsewhere = doneKey("gmail\u0000me0@example.com", "live2", f.syncId!);
      await s.syncRecords.put(ACCT, [{ kind: DONE_KIND, key: doneElsewhere, hlc: hlc(900), deleted: false, value: "{}", holds: "gmail\u0000me0@example.com" }], NOW);
      const live = await s.sync.ingest([msg({ accountId: acct!, providerMsgId: "live1", subject: "invoice 2" }), msg({ accountId: acct!, providerMsgId: "live2", subject: "invoice 3" })], { applyFilters: true, now: NOW, classifier: null, filterSync: { ...sync, live: true } });
      expect(live.opIds.length).toBeGreaterThan(0);
      const [t1, t2] = [await threadOf(s, "live1"), await threadOf(s, "live2")];
      const inbox = new Map((await s.threads.summaries([t1, t2])).map((t) => [t.id, t.inInbox]));
      expect([inbox.get(t1), inbox.get(t2)]).toEqual([false, true]);
      expect((await s.categories.memberships([t2])).map((m) => m.categoryId)).toEqual([c.id]);
      expect(await queued(s)).toEqual([`${DONE_KIND}:${doneKey("gmail\u0000me0@example.com", "live1", f.syncId!)}`]);
      // a Mac on its own: as today
      await s.sync.ingest([msg({ accountId: acct!, providerMsgId: "own1", subject: "invoice 4" })], { applyFilters: true, now: NOW, classifier: null });
      expect((await s.threads.summaries([await threadOf(s, "own1")]))[0]?.inInbox).toBe(false);
    });

    it("§5: a body filter acts when the body comes only on mail that came in live; applying a filter by hand writes done records", async () => {
      const s = await fresh();
      const [acct] = await withAccounts(s, 1);
      const c = await s.categories.create("Bills", "cyan");
      const f = await s.filters.save({ name: "Bills", enabled: true, source: "manual", rule: archiveRule(c.id, true) }, NOW);
      const sync = syncing(s, new Map([[acct!, { kind: "gmail", key: "gmail\u0000me0@example.com" }]]));
      const bare = { bodyText: null, bodyState: "none" as const };
      await s.sync.ingest([msg({ accountId: acct!, providerMsgId: "b-old", ...bare })], { applyFilters: true, now: NOW, classifier: null, filterSync: { ...sync, live: false } });
      await s.sync.ingest([msg({ accountId: acct!, providerMsgId: "b-live", ...bare })], { applyFilters: true, now: NOW, classifier: null, filterSync: { ...sync, live: true } });
      const ids = new Map((await s.debug.snapshot()).messages.map((m) => [m.providerMsgId, m.id]));
      await s.sync.setBody(ids.get("b-old")!, "your invoice", null, { now: NOW, classifier: null, filterSync: sync });
      await s.sync.setBody(ids.get("b-live")!, "your invoice", null, { now: NOW, classifier: null, filterSync: sync });
      const [oldT, liveT] = [await threadOf(s, "b-old"), await threadOf(s, "b-live")];
      const byId = new Map((await s.threads.summaries([oldT, liveT])).map((t) => [t.id, t]));
      const [old, live] = [byId.get(oldT), byId.get(liveT)];
      expect([old?.inInbox, live?.inInbox]).toEqual([true, false]);
      expect(old?.categoryIds).toEqual([c.id]);
      expect(await queued(s)).toEqual([`${DONE_KIND}:${doneKey("gmail\u0000me0@example.com", "b-live", f.syncId!)}`]);
      // by hand: acts wherever the mail is and says so
      const g = await s.filters.save({ name: "Ana", enabled: true, source: "manual", rule: { match: "all", conditions: [{ field: "from", op: "contains", value: "ana" }], actions: [{ type: "star" }] } }, NOW);
      const r = await s.filters.applyChunk(g.id, JSON.stringify(g.rule), [ids.get("b-old")!], NOW, { filterSync: sync });
      expect(r.opIds.length).toBeGreaterThan(0);
      expect(await queued(s)).toContain(`${DONE_KIND}:${doneKey("gmail\u0000me0@example.com", "b-old", g.syncId!)}`);
    });

    it("§5: a body an upsert completes acts as its message came in, not as the batch did (the code review's A7)", async () => {
      const s = await fresh();
      const [acct] = await withAccounts(s, 1);
      const c = await s.categories.create("Bills", "cyan");
      await s.filters.save({ name: "Bills", enabled: true, source: "manual", rule: archiveRule(c.id, true) }, NOW);
      const sync = syncing(s, new Map([[acct!, { kind: "gmail", key: "gmail\u0000me0@example.com" }]]));
      const bare = { bodyText: null, bodyState: "none" as const };
      // a first sync's header, then a live one
      await s.sync.ingest([msg({ accountId: acct!, providerMsgId: "u-old", ...bare })], { applyFilters: true, now: NOW, classifier: null, filterSync: { ...sync, live: false } });
      await s.sync.ingest([msg({ accountId: acct!, providerMsgId: "u-live", ...bare })], { applyFilters: true, now: NOW, classifier: null, filterSync: { ...sync, live: true } });
      // the old one's body comes in a live batch, the live one's in a backfill: each acts as its message came in
      await s.sync.ingest([msg({ accountId: acct!, providerMsgId: "u-old", bodyText: "your invoice", bodyState: "full" })], { applyFilters: true, now: NOW, classifier: null, filterSync: { ...sync, live: true } });
      await s.sync.ingest([msg({ accountId: acct!, providerMsgId: "u-live", bodyText: "your invoice", bodyState: "full" })], { applyFilters: true, now: NOW, classifier: null, filterSync: { ...sync, live: false } });
      const [oldT, liveT] = [await threadOf(s, "u-old"), await threadOf(s, "u-live")];
      const byId = new Map((await s.threads.summaries([oldT, liveT])).map((t) => [t.id, t]));
      expect([byId.get(oldT)?.inInbox, byId.get(liveT)?.inInbox]).toEqual([true, false]);
      expect(byId.get(oldT)?.categoryIds).toEqual([c.id]);
      // its mark is used: a second completion (a repair) acts on nothing more
      const ids = new Map((await s.debug.snapshot()).messages.map((m) => [m.providerMsgId, m.id]));
      await s.threads.act({ threadIds: [liveT], action: "moveToInbox", signal: null, now: NOW });
      await s.sync.setBody(ids.get("u-live")!, "your invoice", null, { now: NOW, classifier: null, filterSync: sync });
      expect((await s.threads.summaries([liveT]))[0]?.inInbox).toBe(true);
    });

    it("a batch's next slice, previewed: a move, a move that leaves, its undo, an add's undo", async () => {
      const s = await fresh();
      const [acct] = await withAccounts(s, 1);
      await ingest(s, [msg({ accountId: acct!, providerMsgId: "p1" }), msg({ accountId: acct!, providerMsgId: "p2" })], NOW);
      const [t1, t2] = [await threadOf(s, "p1"), await threadOf(s, "p2")];
      const [a, b, c] = await Promise.all(["A", "B", "C"].map((name) => s.categories.create(name, "cyan")));
      await s.categories.add({ categoryId: a!.id, threadIds: [t1], addedBy: "auto", now: NOW });
      await s.categories.add({ categoryId: b!.id, threadIds: [t1, t2], addedBy: "user", now: NOW });
      const { batchId } = await s.categories.beginMove({ to: c!.id, threadIds: [t1, t2], addedBy: "agent", now: NOW, source: "drag" });
      expect(await s.categories.slicePreview(batchId, [t2, t1])).toEqual([
        { threadId: t1, set: [c!.id], removed: [a!.id, b!.id], addedBy: "agent", undo: false, one: false },
        { threadId: t2, set: [c!.id], removed: [b!.id], addedBy: "agent", undo: false, one: false },
      ]);
      // plan 321's code review, A6: a slice of one from a move of two is still the move of two (the batch keeps its count)
      expect(await s.categories.slicePreview(batchId, [t2])).toEqual([{ threadId: t2, set: [c!.id], removed: [b!.id], addedBy: "agent", undo: false, one: false }]);
      await s.categories.applyMoveSlice(batchId, [t1, t2], NOW);
      await s.categories.trainMoveSlice(batchId, [t1, t2], NOW);
      // nothing left to move
      expect(await s.categories.slicePreview(batchId, [t1])).toEqual([]);
      expect(await s.categories.undoMoveBegin(batchId, NOW)).toBe(true);
      expect(await s.categories.slicePreview(batchId, [t1, t2])).toEqual([
        { threadId: t1, set: [a!.id, b!.id], removed: [c!.id], addedBy: "auto", undo: true, one: false },
        { threadId: t2, set: [b!.id], removed: [c!.id], addedBy: "auto", undo: true, one: false },
      ]);
      await s.categories.undoMoveSlice(batchId, [t1, t2], NOW);
      // a move that only leaves
      const leave = await s.categories.beginMove({ to: b!.id, threadIds: [t1], addedBy: "user", now: NOW, source: "sender", leave: true });
      expect(await s.categories.slicePreview(leave.batchId, [t1])).toEqual([{ threadId: t1, set: [a!.id], removed: [b!.id], addedBy: "user", undo: false, one: true }]);
      // an add's undo
      const batch = await s.categories.createBatch(c!.id, "snackbar", { kind: "threads" }, NOW);
      await s.categories.add({ categoryId: c!.id, threadIds: [t2], addedBy: "bulk", now: NOW, batchId: batch });
      expect(await s.categories.slicePreview(batch, [t1, t2])).toEqual([{ threadId: t2, set: [b!.id], removed: [c!.id], addedBy: "auto", undo: true, one: false }]);
    });

    it("an undo arriving as the set it restored takes back the add's example, learning no \"not this\"", async () => {
      const s = await fresh();
      const [acct] = await withAccounts(s, 1);
      await ingest(s, [msg({ accountId: acct!, providerMsgId: "u1" })], NOW);
      const t = await threadOf(s, "u1");
      const c = await s.categories.create("Travel", "cyan");
      await s.categories.reconcileThread({ threadId: t, set: [c.id], removed: [], addedBy: "user", keepFiltersAfter: NOW, now: NOW });
      expect((await s.debug.snapshot()).examples.filter((e) => e.threadId === t)).toHaveLength(1);
      await s.categories.reconcileThread({ threadId: t, set: [], removed: [c.id], addedBy: "user", undo: true, keepFiltersAfter: NOW, now: NOW + 1 });
      expect(await s.categories.memberships([t])).toEqual([]);
      expect((await s.debug.snapshot()).examples.filter((e) => e.threadId === t)).toEqual([]);
    });
  });
}
