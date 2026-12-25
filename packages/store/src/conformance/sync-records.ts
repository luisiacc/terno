import { describe, expect, it } from "vitest";
import type { MailStore } from "../mail-store";
import type { SyncMirrorWrite } from "../sync-records";
import { ingest, msg, threadOf, withAccounts } from "./fixtures";

const NOW = Date.UTC(2026, 11, 7, 12);
const DAY = 86_400_000;
const A = "acct-a";
const B = "acct-b";
const addr = (email: string) => ({ name: "", email });

/** A clock that sorts as text (§5.2's shape: wall time, counter, install). */
const hlc = (t: number, n = 0, install = "i1") => `${t.toString(36).padStart(10, "0")}.${n.toString(36).padStart(4, "0")}.${install}`;
const rec = (kind: string, key: string, at: number, over: Partial<SyncMirrorWrite> = {}): SyncMirrorWrite => ({ kind, key, hlc: hlc(at), deleted: false, value: JSON.stringify({ v: key, at }), holds: "", ...over });
const keys = async (p: Promise<{ key: string }[]>) => (await p).map((r) => r.key);
const thread = (key: string, at: number, anchors: string[], over: Partial<SyncMirrorWrite> = {}) => rec("pin", key, at, { holds: "h1", anchors, threadId: null, ...over });

/**
 * Plan 320 §5.3: the records layer's local store. Newest clock wins; a raw value is kept whole; the outbox holds one row per
 * record whose version moves on with each edit, so an acknowledgement of an older one leaves the newer queued; a pulled page
 * and a local change are all or nothing; thread records wait for their mail by anchor, bounded; everything is per Terno
 * account, and signing out of one leaves the other's rows.
 */
export function defineSyncRecordsConformance(fresh: () => Promise<MailStore>, reopen: (store: MailStore) => Promise<MailStore>): void {
  describe("records sync's local store (plan 320)", () => {
    it("newest clock wins, an equal or older one is refused, the raw value is kept whole, and it all survives a reopen", async () => {
      const s = await fresh();
      const raw = JSON.stringify({ name: "Receipts", color: "brown", fromANewerRelease: { x: [1, 2] } });
      expect(await s.syncRecords.put(A, [rec("setting", "density", 10, { value: raw }), rec("setting", "theme", 10)], NOW)).toEqual([true, true]);
      expect(await s.syncRecords.put(A, [rec("setting", "density", 10, { value: "{}" }), rec("setting", "density", 9, { value: "{}" }), rec("setting", "theme", 11, { deleted: true, value: "null" })], NOW + 1)).toEqual([false, false, true]);
      // another install at the same moment sorts after this one's: it wins
      expect(await s.syncRecords.put(A, [rec("setting", "density", 10, { hlc: hlc(10, 0, "i2"), holds: "h9" })], NOW + 2)).toEqual([true]);
      const store = await reopen(s);
      expect(await store.syncRecords.get(A, "setting", "density")).toEqual({ kind: "setting", key: "density", hlc: hlc(10, 0, "i2"), deleted: false, value: JSON.stringify({ v: "density", at: 10 }), holds: "h9", threadId: null, anchors: null, updatedAt: NOW + 2 });
      expect(await store.syncRecords.get(A, "setting", "theme")).toMatchObject({ hlc: hlc(11), deleted: true, value: "null", updatedAt: NOW + 1 });
      expect(await store.syncRecords.get(B, "setting", "theme")).toBeNull();
      expect((await store.syncRecords.getMany(A, [{ kind: "setting", key: "theme" }, { kind: "setting", key: "nope" }, { kind: "cat", key: "theme" }])).map((r) => r.key)).toEqual(["theme"]);
      await store.syncRecords.put(A, [rec("setting", "raw", 12, { value: raw })], NOW);
      expect((await store.syncRecords.get(A, "setting", "raw"))!.value).toBe(raw);
    });

    it("pages a kind by stable key, after a key and up to a limit, and only that account's", async () => {
      const store = await fresh();
      const keys = ["m", "b", "z", "a", "k", "c"];
      await store.syncRecords.put(A, keys.map((k, i) => rec("cat", k, i + 1)), NOW);
      await store.syncRecords.put(A, [rec("setting", "aa", 1)], NOW);
      await store.syncRecords.put(B, [rec("cat", "bb", 1)], NOW);
      const page = async (after: string | null) => (await store.syncRecords.listByKind(A, "cat", after, 4)).map((r) => r.key);
      expect(await page(null)).toEqual(["a", "b", "c", "k"]);
      expect(await page("k")).toEqual(["m", "z"]);
      expect(await page("bz")).toEqual(["c", "k", "m", "z"]);
      // a key that comes or goes is in the next page's order
      await store.syncRecords.put(A, [rec("cat", "d", 9)], NOW);
      await store.syncRecords.clearAccount(B, 100);
      expect(await page("c")).toEqual(["d", "k", "m", "z"]);
      expect(await page("z")).toEqual([]);
    });

    it("an edit moves the queued push's version on; an acknowledgement of the older one leaves it queued; oldest first", async () => {
      const s = await fresh();
      const push = (key: string, at: number) => ({ kind: "setting", key, hlc: hlc(at), payload: JSON.stringify({ key, at }) });
      expect(await s.syncRecords.outbox.enqueue(A, [push("x", 1), push("y", 2)], NOW)).toEqual([{ kind: "setting", key: "x", version: 1 }, { kind: "setting", key: "y", version: 1 }]);
      expect(await s.syncRecords.outbox.enqueue(A, [push("x", 3)], NOW + 5)).toEqual([{ kind: "setting", key: "x", version: 2 }]);
      await s.syncRecords.outbox.enqueue(B, [push("x", 4)], NOW);
      const store = await reopen(s);
      // x keeps its place (first queued), with its newest payload
      expect(await store.syncRecords.outbox.next(A, 10)).toEqual([
        { kind: "setting", key: "x", hlc: hlc(3), version: 2, payload: JSON.stringify({ key: "x", at: 3 }), createdAt: NOW },
        { kind: "setting", key: "y", hlc: hlc(2), version: 1, payload: JSON.stringify({ key: "y", at: 2 }), createdAt: NOW },
      ]);
      expect((await store.syncRecords.outbox.next(A, 1)).map((e) => e.key)).toEqual(["x"]);
      // the push of version 1 is acknowledged after the edit: version 2 stays
      expect(await store.syncRecords.outbox.ack(A, [{ kind: "setting", key: "x", version: 1 }, { kind: "setting", key: "y", version: 1 }])).toBe(1);
      expect((await store.syncRecords.outbox.next(A, 10)).map((e) => [e.key, e.version])).toEqual([["x", 2]]);
      expect(await store.syncRecords.outbox.ack(A, [{ kind: "setting", key: "x", version: 2 }])).toBe(1);
      expect(await store.syncRecords.outbox.count(A)).toBe(0);
      expect(await store.syncRecords.outbox.count(B)).toBe(1);
    });

    it("plan 475 stage 5: which records are still queued, each at its version, and only that account's", async () => {
      const s = await fresh();
      const push = (key: string, at: number) => ({ kind: "cal", key, hlc: hlc(at), payload: "{}" });
      await s.syncRecords.outbox.enqueue(A, [push("x", 1), push("y", 2)], NOW);
      await s.syncRecords.outbox.enqueue(A, [push("x", 3)], NOW);
      await s.syncRecords.outbox.enqueue(B, [push("z", 1)], NOW);
      await s.syncRecords.outbox.ack(A, [{ kind: "cal", key: "y", version: 1 }]);
      const store = await reopen(s);
      const asked = [{ kind: "cal", key: "x" }, { kind: "cal", key: "y" }, { kind: "cal", key: "z" }, { kind: "calEvent", key: "x" }];
      expect(await store.syncRecords.outbox.queued(A, asked)).toEqual([{ kind: "cal", key: "x", version: 2 }]);
      expect(await store.syncRecords.outbox.queued(B, asked)).toEqual([{ kind: "cal", key: "z", version: 1 }]);
      expect(await store.syncRecords.outbox.queued(A, [])).toEqual([]);
    });

    it("plan 475 stage 5: forgotten mirror rows go whatever their clock, a waiting one's anchors with it, and only that account's", async () => {
      const s = await fresh();
      await s.syncRecords.put(A, [rec("cal", "x", 5), rec("cal", "y", 1), thread("t", 1, ["m1"])], NOW);
      await s.syncRecords.put(B, [rec("cal", "x", 1)], NOW);
      expect(await s.syncRecords.forget(A, [{ kind: "cal", key: "x" }, { kind: "pin", key: "t" }, { kind: "cal", key: "none" }])).toBe(2);
      const store = await reopen(s);
      expect(await keys(store.syncRecords.listByKind(A, "cal", null, 10))).toEqual(["y"]);
      expect(await store.syncRecords.waiting(A, ["m1"])).toEqual([]);
      expect(await keys(store.syncRecords.listByKind(B, "cal", null, 10))).toEqual(["x"]);
      // a record forgotten is new again: an older clock than the one that was there is taken
      expect(await store.syncRecords.put(A, [rec("cal", "x", 2)], NOW)).toEqual([true]);
    });

    it("an older clock never replaces a newer queued push, alone or in a local change; an equal one is the same write", async () => {
      const store = await fresh();
      const push = (at: number, n = 0) => ({ kind: "setting", key: "x", hlc: hlc(at, n), payload: JSON.stringify({ at, n }) });
      expect(await store.syncRecords.outbox.enqueue(A, [push(5)], NOW)).toEqual([{ kind: "setting", key: "x", version: 1 }]);
      // a stale write (pulled late, or behind a newer edit): the queued push and its version stay
      expect(await store.syncRecords.outbox.enqueue(A, [push(4)], NOW)).toEqual([{ kind: "setting", key: "x", version: 1 }]);
      expect(await store.syncRecords.writeLocal({ acct: A, outbox: [push(3)], now: NOW })).toEqual({ applied: [], queued: [{ kind: "setting", key: "x", version: 1 }] });
      expect((await store.syncRecords.outbox.next(A, 10)).map((e) => [e.hlc, e.version, e.payload])).toEqual([[hlc(5), 1, JSON.stringify({ at: 5, n: 0 })]]);
      expect(await store.syncRecords.outbox.enqueue(A, [push(5)], NOW)).toEqual([{ kind: "setting", key: "x", version: 2 }]);
      expect(await store.syncRecords.outbox.enqueue(A, [push(5, 1)], NOW)).toEqual([{ kind: "setting", key: "x", version: 3 }]);
      expect((await store.syncRecords.outbox.next(A, 10)).map((e) => e.hlc)).toEqual([hlc(5, 1)]);
    });

    it("plan 348's review G1: a local change whose mirror write lost queues nothing, and a newer unsent edit's push stays", async () => {
      const store = await fresh();
      const push = (at: number) => ({ kind: "setting", key: "x", hlc: hlc(at), payload: JSON.stringify({ at }) });
      // the person's newer edit, queued and not sent yet
      expect(await store.syncRecords.writeLocal({ acct: A, mirror: [rec("setting", "x", 9)], outbox: [push(9)], now: NOW })).toEqual({ applied: [true], queued: [{ kind: "setting", key: "x", version: 1 }] });
      // an older write of the same record (a first join's, a restore's, a command racing a pull): nothing of it is queued
      expect(await store.syncRecords.writeLocal({ acct: A, mirror: [rec("setting", "x", 5), rec("setting", "y", 5)], outbox: [push(5), { kind: "setting", key: "y", hlc: hlc(5), payload: "{}" }], now: NOW })).toEqual({ applied: [false, true], queued: [{ kind: "setting", key: "y", version: 1 }] });
      expect((await store.syncRecords.outbox.next(A, 10)).map((e) => [e.key, e.hlc, e.version])).toEqual([["x", hlc(9), 1], ["y", hlc(5), 1]]);
      // a pulled record newer than the queued edit, then the command's own older write: still nothing queued over it
      await store.syncRecords.put(A, [rec("setting", "z", 20)], NOW);
      expect((await store.syncRecords.writeLocal({ acct: A, mirror: [rec("setting", "z", 19)], outbox: [{ kind: "setting", key: "z", hlc: hlc(19), payload: "{}" }], now: NOW })).queued).toEqual([]);
      expect(await store.syncRecords.outbox.count(A)).toBe(2);
    });

    it("plan 348's review A10: a write marked `replace` takes the row's place whatever its clock; others go by clock", async () => {
      const store = await fresh();
      await store.syncRecords.put(A, [rec("setting", "x", 50)], NOW);
      expect(await store.syncRecords.put(A, [rec("setting", "x", 10)], NOW)).toEqual([false]);
      expect(await store.syncRecords.applyPage(A, { mirror: [{ ...rec("setting", "x", 10), replace: true }], state: [] }, NOW + 1)).toEqual([true]);
      const row = (await store.syncRecords.get(A, "setting", "x"))!;
      expect([row.hlc, row.updatedAt]).toEqual([hlc(10), NOW + 1]);
      expect(await store.syncRecords.put(A, [rec("setting", "x", 9)], NOW)).toEqual([false]);
    });

    it("a refused clock restamps the queued push at its version, the mirror's own copy and the clock's state together", async () => {
      const store = await fresh();
      await store.syncRecords.writeLocal({ acct: A, mirror: [rec("setting", "x", 100), rec("setting", "y", 100)], outbox: [{ kind: "setting", key: "x", hlc: hlc(100), payload: "{}" }, { kind: "setting", key: "y", hlc: hlc(100), payload: "{}" }], now: NOW });
      // y was applied over from another device meanwhile: its mirror row isn't this device's copy any more
      await store.syncRecords.put(A, [rec("setting", "y", 101, { hlc: hlc(101, 0, "i2") })], NOW);
      const n = await store.syncRecords.outbox.restamp(A, [{ kind: "setting", key: "x", version: 1, hlc: hlc(50, 1) }, { kind: "setting", key: "y", version: 1, hlc: hlc(50, 2) }, { kind: "setting", key: "z", version: 1, hlc: hlc(50, 3) }], [{ k: "clock", v: JSON.stringify(hlc(50, 2)) }]);
      expect(n).toBe(2);
      expect((await store.syncRecords.outbox.next(A, 10)).map((e) => [e.key, e.hlc, e.version])).toEqual([["x", hlc(50, 1), 1], ["y", hlc(50, 2), 1]]);
      expect((await store.syncRecords.get(A, "setting", "x"))!.hlc).toBe(hlc(50, 1));
      expect((await store.syncRecords.get(A, "setting", "y"))!.hlc).toBe(hlc(101, 0, "i2"));
      expect(await store.syncRecords.state.get(A, "clock")).toBe(JSON.stringify(hlc(50, 2)));
      // a version edited since isn't restamped
      await store.syncRecords.outbox.enqueue(A, [{ kind: "setting", key: "x", hlc: hlc(200), payload: "{}" }], NOW);
      expect(await store.syncRecords.outbox.restamp(A, [{ kind: "setting", key: "x", version: 1, hlc: hlc(60) }])).toBe(0);
    });

    it("a pulled page is all or nothing: its records, its cursor and its clock", async () => {
      const s = await fresh();
      await s.syncRecords.state.set(A, [{ k: "cursor:h1", v: '"c1"' }, { k: "clock", v: '"t1"' }]);
      const bad = { ...rec("setting", "y", 5), hlc: "" };
      await expect(s.syncRecords.applyPage(A, { mirror: [rec("setting", "x", 5), bad], state: [{ k: "cursor:h1", v: '"c2"' }] }, NOW)).rejects.toThrow();
      expect(await s.syncRecords.get(A, "setting", "x")).toBeNull();
      expect(await s.syncRecords.state.get(A, "cursor:h1")).toBe('"c1"');
      expect(await s.syncRecords.applyPage(A, { mirror: [rec("setting", "x", 5), rec("setting", "x", 4)], state: [{ k: "cursor:h1", v: '"c2"' }, { k: "clock", v: null }, { k: "seeded:settings", v: "true" }] }, NOW)).toEqual([true, false]);
      const store = await reopen(s);
      expect((await store.syncRecords.get(A, "setting", "x"))!.hlc).toBe(hlc(5));
      expect([...(await store.syncRecords.state.all(A))]).toEqual([["cursor:h1", '"c2"'], ["seeded:settings", "true"]]);
    });

    it("a local change writes the mirror, the outbox and state together, or nothing", async () => {
      const store = await fresh();
      const change = { acct: A, mirror: [rec("setting", "x", 7)], outbox: [{ kind: "setting", key: "x", hlc: hlc(7), payload: '{"v":1}' }], state: [{ k: "clock", v: JSON.stringify(hlc(7)) }], now: NOW };
      await expect(store.syncRecords.writeLocal({ ...change, outbox: [...change.outbox, { kind: "", key: "y", hlc: hlc(7), payload: "{}" }] })).rejects.toThrow();
      expect(await store.syncRecords.get(A, "setting", "x")).toBeNull();
      expect(await store.syncRecords.outbox.count(A)).toBe(0);
      expect(await store.syncRecords.state.get(A, "clock")).toBeNull();
      expect(await store.syncRecords.writeLocal(change)).toEqual({ applied: [true], queued: [{ kind: "setting", key: "x", version: 1 }] });
      expect(await store.syncRecords.state.get(A, "clock")).toBe(JSON.stringify(hlc(7)));
    });

    it("plan 571: state writes with ifNewer never regress a newer stored value across applyPage or writeLocal, while restamps still step back", async () => {
      const s = await fresh();
      await s.syncRecords.applyPage(A, { mirror: [], state: [{ k: "clock", v: JSON.stringify(hlc(10)), ifNewer: true }] }, NOW);
      expect(await s.syncRecords.state.get(A, "clock")).toBe(JSON.stringify(hlc(10)));
      // Older or equal ifNewer writes via applyPage and writeLocal keep hlc(10).
      await s.syncRecords.applyPage(A, { mirror: [], state: [{ k: "clock", v: JSON.stringify(hlc(5)), ifNewer: true }] }, NOW);
      await s.syncRecords.writeLocal({ acct: A, state: [{ k: "clock", v: JSON.stringify(hlc(8)), ifNewer: true }], now: NOW });
      expect(await s.syncRecords.state.get(A, "clock")).toBe(JSON.stringify(hlc(10)));
      // A newer ifNewer write advances it and survives reopen.
      await s.syncRecords.writeLocal({ acct: A, state: [{ k: "clock", v: JSON.stringify(hlc(20)), ifNewer: true }], now: NOW });
      const store = await reopen(s);
      expect(await store.syncRecords.state.get(A, "clock")).toBe(JSON.stringify(hlc(20)));
      // Unconditional write (used by 409 clock restamp) still steps back.
      await store.syncRecords.writeLocal({ acct: A, state: [{ k: "clock", v: JSON.stringify(hlc(12)) }], now: NOW });
      expect(await store.syncRecords.state.get(A, "clock")).toBe(JSON.stringify(hlc(12)));
      // A malformed non-string value (e.g. "null") is repaired by an ifNewer write rather than locking out future clocks.
      await store.syncRecords.state.set(A, [{ k: "clock", v: "null" }]);
      await store.syncRecords.writeLocal({ acct: A, state: [{ k: "clock", v: JSON.stringify(hlc(15)), ifNewer: true }], now: NOW });
      expect(await store.syncRecords.state.get(A, "clock")).toBe(JSON.stringify(hlc(15)));
    });

    describe("thread records and their mail", () => {
      async function setup() {
        const store = await fresh();
        const [a] = await withAccounts(store, 1);
        await ingest(store, [
          msg({ accountId: a!, providerMsgId: "x", rfcMessageId: "x@t", from: addr("ana@friends.com"), date: NOW - 3_600_000 }),
          msg({ accountId: a!, providerMsgId: "y", rfcMessageId: "y@t", from: addr("bo@friends.com"), date: NOW - 1_800_000 }),
        ]);
        return { store, a: a!, x: await threadOf(store, "x"), y: await threadOf(store, "y") };
      }

      it("waits by anchor until bound; a binding is kept by newer clocks, refused for a thread that's gone, and undone to wait again", async () => {
        const { store, x } = await setup();
        await store.syncRecords.put(A, [thread("t1", 1, ["m1", "m2", "m2"]), thread("t2", 1, ["m2", "m3"]), rec("setting", "s", 1)], NOW);
        await store.syncRecords.put(B, [thread("t1", 1, ["m1"])], NOW);
        expect(await keys(store.syncRecords.waiting(A, ["m2"]))).toEqual(["t1", "t2"]);
        expect(await keys(store.syncRecords.waiting(A, ["m1", "m9"]))).toEqual(["t1"]);
        expect(await store.syncRecords.waiting(A, [])).toEqual([]);
        expect(await store.syncRecords.bindThread(A, "pin", "t1", x)).toBe(true);
        expect(await store.syncRecords.bindThread(A, "pin", "t2", 999_999)).toBe(false);
        expect(await store.syncRecords.bindThread(A, "pin", "nope", x)).toBe(false);
        expect(await keys(store.syncRecords.waiting(A, ["m1", "m2"]))).toEqual(["t2"]);
        // the other account's record with the same key still waits
        expect(await keys(store.syncRecords.waiting(B, ["m1"]))).toEqual(["t1"]);
        // a newer clock that doesn't name a thread keeps the binding; new anchors are its own
        await store.syncRecords.put(A, [{ ...thread("t1", 2, ["m4"]), threadId: undefined }], NOW);
        expect(await store.syncRecords.get(A, "pin", "t1")).toMatchObject({ threadId: x, anchors: ["m4"] });
        expect(await keys(store.syncRecords.byThread(A, x))).toEqual(["t1"]);
        expect(await store.syncRecords.byThread(B, x)).toEqual([]);
        // a write naming a thread that's gone waits instead
        await store.syncRecords.put(A, [thread("t3", 1, ["m5"], { threadId: 999_999 })], NOW);
        expect(await keys(store.syncRecords.waiting(A, ["m5"]))).toEqual(["t3"]);
        expect(await store.syncRecords.bindThread(A, "pin", "t1", null)).toBe(true);
        expect(await keys(store.syncRecords.waiting(A, ["m4"]))).toEqual(["t1"]);
      });

      it("only the first 20 distinct anchors are looked up; all are kept", async () => {
        const { store } = await setup();
        const anchors = Array.from({ length: 25 }, (_, i) => `k${i}`);
        await store.syncRecords.put(A, [thread("t", 1, anchors)], NOW);
        expect((await store.syncRecords.get(A, "pin", "t"))!.anchors).toEqual(anchors);
        expect(await keys(store.syncRecords.waiting(A, ["k19"]))).toEqual(["t"]);
        expect(await store.syncRecords.waiting(A, ["k20", "k24"])).toEqual([]);
      });

      it("a merge moves a thread's records to the survivor; a thread that goes leaves its records waiting again", async () => {
        const { store, a, x, y } = await setup();
        await store.syncRecords.put(A, [thread("tx", 1, ["mx"], { threadId: x }), thread("ty", 1, ["my"], { threadId: y })], NOW);
        await ingest(store, [msg({ accountId: a, providerMsgId: "bridge", references: ["x@t", "y@t"], date: NOW })]);
        const merged = await threadOf(store, "bridge");
        expect(await keys(store.syncRecords.byThread(A, merged))).toEqual(["tx", "ty"]);
        expect(await store.syncRecords.waiting(A, ["mx", "my"])).toEqual([]);
        const ids = (await store.debug.snapshot()).messages.map((m) => m.id);
        await store.sync.remove(ids);
        const store2 = await reopen(store);
        expect(await keys(store2.syncRecords.waiting(A, ["mx", "my"]))).toEqual(["tx", "ty"]);
        expect((await store2.syncRecords.get(A, "pin", "tx"))!.threadId).toBeNull();
      });

      it("drops waiting records past 30 days, then the oldest past the cap, a slice at a time; bound ones and other accounts stay", async () => {
        const { store, x } = await setup();
        await store.syncRecords.put(A, [thread("old1", 1, ["o1"])], NOW - 40 * DAY);
        await store.syncRecords.put(A, [thread("old2", 1, ["o2"])], NOW - 31 * DAY);
        await store.syncRecords.put(A, [thread("bound", 1, ["b"], { threadId: x })], NOW - 50 * DAY);
        await store.syncRecords.put(A, [rec("setting", "s", 1)], NOW - 50 * DAY);
        for (let i = 0; i < 5; i++) await store.syncRecords.put(A, [thread(`w${i}`, 1, [`m${i}`])], NOW - (10 - i) * DAY);
        await store.syncRecords.put(B, [thread("old1", 1, ["o1"])], NOW - 40 * DAY);
        // two old, and two of the five newer past a cap of three: four, one at a time
        expect(await store.syncRecords.pruneWaiting(A, { now: NOW, max: 3, limit: 3 })).toEqual({ dropped: 3, more: true });
        expect(await store.syncRecords.pruneWaiting(A, { now: NOW, max: 3, limit: 3 })).toEqual({ dropped: 1, more: false });
        expect(await store.syncRecords.pruneWaiting(A, { now: NOW, max: 3, limit: 3 })).toEqual({ dropped: 0, more: false });
        expect(await keys(store.syncRecords.waiting(A, ["o1", "o2", "m0", "m1", "m2", "m3", "m4"]))).toEqual(["w2", "w3", "w4"]);
        expect(await store.syncRecords.get(A, "pin", "bound")).not.toBeNull();
        expect(await store.syncRecords.get(A, "setting", "s")).not.toBeNull();
        expect(await keys(store.syncRecords.waiting(B, ["o1"]))).toEqual(["old1"]);
        // the defaults: 30 days and 10,000
        expect(await store.syncRecords.pruneWaiting(A, { now: NOW + 25 * DAY, limit: 100 })).toEqual({ dropped: 3, more: false });
      });

      it("plan 420: a bind that names a clock binds only that clock (a newer record that came meanwhile still waits)", async () => {
        const { store, x } = await setup();
        await store.syncRecords.put(A, [thread("t1", 1, ["m1"], { kind: "act" })], NOW);
        await store.syncRecords.put(A, [thread("t1", 2, ["m1"], { kind: "act" })], NOW);
        expect(await store.syncRecords.bindThread(A, "act", "t1", x, { hlc: hlc(1) })).toBe(false);
        expect(await keys(store.syncRecords.waiting(A, ["m1"]))).toEqual(["t1"]);
        expect(await store.syncRecords.bindThread(A, "act", "t1", x, { hlc: hlc(2) })).toBe(true);
        expect(await store.syncRecords.waiting(A, ["m1"])).toEqual([]);
      });

      it("plan 420: acts keep their own bound, by clock: the shared prune never takes one; theirs drops the expired, then the oldest past the cap", async () => {
        const { store, x } = await setup();
        const act = (key: string, at: number, over: Partial<SyncMirrorWrite> = {}) => thread(key, at, [`a-${key}`], { kind: "act", ...over });
        // written 40 days ago, an act still waits through the shared prune, whatever the cap
        await store.syncRecords.put(A, [act("kept", 1_000)], NOW - 40 * DAY);
        for (let i = 0; i < 3; i++) await store.syncRecords.put(A, [thread(`w${i}`, 1, [`m${i}`])], NOW - DAY);
        expect(await store.syncRecords.pruneWaiting(A, { now: NOW, max: 1, limit: 100 })).toEqual({ dropped: 2, more: false });
        expect(await keys(store.syncRecords.waiting(A, ["a-kept", "m0", "m1", "m2"]))).toEqual(["kept", "w2"]);
        // theirs goes by the clock, never by when it was written: one made long ago and written just now is the first to go
        await store.syncRecords.put(A, [act("ancient", 10), act("b", 2_000), act("c", 3_000), act("d", 4_000), act("bound", 5, { threadId: x })], NOW);
        await store.syncRecords.put(B, [act("ancient", 10)], NOW);
        expect(await store.syncRecords.pruneWaitingActs(A, { before: hlc(500), max: 2, limit: 1 })).toEqual({ dropped: 1, more: true });
        expect(await store.syncRecords.get(A, "act", "ancient")).toBeNull();
        expect(await store.syncRecords.pruneWaitingActs(A, { before: hlc(500), max: 2, limit: 5 })).toEqual({ dropped: 2, more: false });
        expect(await keys(store.syncRecords.waiting(A, ["a-kept", "a-b", "a-c", "a-d"]))).toEqual(["c", "d"]);
        expect(await store.syncRecords.get(A, "act", "bound")).not.toBeNull();
        expect(await keys(store.syncRecords.waiting(B, ["a-ancient"]))).toEqual(["ancient"]);
        // a newer clock for a waiting act takes its new place
        await store.syncRecords.put(A, [act("c", 9_000)], NOW);
        expect(await store.syncRecords.pruneWaitingActs(A, { before: hlc(0), max: 1, limit: 5 })).toEqual({ dropped: 1, more: false });
        expect(await keys(store.syncRecords.waiting(A, ["a-c", "a-d"]))).toEqual(["c"]);
        // the default cap: 10,000
        expect(await store.syncRecords.pruneWaitingActs(A, { before: hlc(0), limit: 5 })).toEqual({ dropped: 0, more: false });
      });
    });

    it("signing out of one Terno account clears its rows a slice at a time, and never the other's", async () => {
      const store = await fresh();
      for (const acct of [A, B]) {
        await store.syncRecords.writeLocal({ acct, mirror: [rec("setting", "x", 1), rec("setting", "y", 1), thread("t", 1, ["m1"])], outbox: [{ kind: "setting", key: "x", hlc: hlc(1), payload: "{}" }, { kind: "setting", key: "y", hlc: hlc(1), payload: "{}" }], state: [{ k: "cursor:", v: '"c"' }, { k: "clock", v: '"t"' }], now: NOW });
      }
      expect(await store.syncRecords.clearAccount(A, 2)).toEqual({ more: true });
      // the state went first: a half-cleared account pulls from the start again
      expect((await store.syncRecords.state.all(A)).size).toBe(0);
      while ((await store.syncRecords.clearAccount(A, 2)).more);
      expect(await store.syncRecords.listByKind(A, "setting", null, 10)).toEqual([]);
      expect(await store.syncRecords.outbox.count(A)).toBe(0);
      expect(await store.syncRecords.waiting(A, ["m1"])).toEqual([]);
      const b = await reopen(store);
      expect(await keys(b.syncRecords.listByKind(B, "setting", null, 10))).toEqual(["x", "y"]);
      expect(await b.syncRecords.outbox.count(B)).toBe(2);
      expect([...(await b.syncRecords.state.all(B))]).toEqual([["clock", '"t"'], ["cursor:", '"c"']]);
      expect(await keys(b.syncRecords.waiting(B, ["m1"]))).toEqual(["t"]);
    });
  });
}
