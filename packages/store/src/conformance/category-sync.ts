import { describe, expect, it } from "vitest";
import type { MailStore } from "../mail-store";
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
