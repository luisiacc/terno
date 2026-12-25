import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { BODY_PART_UNITS } from "@terno/store";
import type { SqliteDriver } from "./connection";
import { nodePlatform, openDatabase, openDatabaseWith, sqliteDriver } from "./index";
import { Db } from "./sqlite";
import { SqlMailStore } from "./sql-store";
import { msg, withAccounts } from "./test/helpers";

const NOW = Date.UTC(2026, 9, 22, 15, 30);
const root = mkdtempSync(join(tmpdir(), "terno-read-tx-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
let seq = 0;
const freshPath = (label: string) => join(root, `${label}-${seq++}.db`);

function instrumentDriver(base: SqliteDriver) {
  const execs: string[] = [];
  const driver: SqliteDriver = {
    ...base,
    open(path, options) {
      const conn = base.open(path, options);
      return new Proxy(conn, {
        get(target, key) {
          if (key === "exec") return (sql: string) => { execs.push(sql); return target.exec(sql); };
          return Reflect.get(target, key, target);
        },
      });
    },
  };
  return { driver, execs };
}

function instrumentedStore(label: string, instantSearch: boolean) {
  const { driver, execs } = instrumentDriver(sqliteDriver());
  const db = openDatabaseWith(driver, freshPath(label), { uuid: nodePlatform.uuid });
  const gets: string[] = [];
  const origGet = db.get.bind(db);
  vi.spyOn(db, "get").mockImplementation((sql, ...params) => {
    gets.push(sql);
    return origGet(sql, ...params);
  });
  const store = new SqlMailStore(db, { instantSearch, platform: nodePlatform });
  const notifySpy = store.instant ? vi.spyOn(store.instant, "notify") : null;
  const reset = () => {
    execs.length = 0;
    gets.length = 0;
    notifySpy?.mockClear();
  };
  const counts = () => ({
    beginImmediate: execs.filter((s) => s === "BEGIN IMMEDIATE").length,
    beginDeferred: execs.filter((s) => s === "BEGIN DEFERRED").length,
    savepoints: execs.filter((s) => s.startsWith("SAVEPOINT ")).length,
    flushSearchOutbox: gets.filter((s) => s === "SELECT 1 FROM search_dirty LIMIT 1").length,
    bodyCapturesAfterCommit: gets.filter((s) => s.includes("body_captures WHERE owned=0 AND ready=1")).length,
    instantNotify: notifySpy?.mock.calls.length ?? 0,
  });
  return { db, store, execs, reset, counts };
}

describe("Db.readTx (plan 569)", () => {
  it("supports 0-query, read queries, nested readTx, outer write tx, readonly connections, and clean rollback", () => {
    const path = freshPath("mechanics");
    const { driver, execs } = instrumentDriver(sqliteDriver());
    const db = new Db(driver, path);
    try {
      db.exec("CREATE TABLE items (id INTEGER PRIMARY KEY, val TEXT)");
      db.run("INSERT INTO items (id, val) VALUES (1, 'one'), (2, 'two')");

      let before = 0, after = 0, committed = 0;
      db.onBeforeCommit(() => { before++; });
      db.onCommit(() => { after++; });
      db.onCommitted(() => { committed++; });
      execs.length = 0;

      // 1) 0-query readTx
      expect(db.readTx(() => {
        expect(db.inTransaction).toBe(true);
        expect(db.autocommit).toBe(false);
        return 42;
      })).toBe(42);
      expect(db.inTransaction).toBe(false);
      expect(db.autocommit).toBe(true);
      expect(execs).toEqual(["BEGIN DEFERRED", "PRAGMA query_only = ON", "COMMIT", "PRAGMA query_only = OFF"]);
      expect({ before, after, committed }).toEqual({ before: 0, after: 0, committed: 0 });

      // 2) Read queries + nested readTx (no savepoint, no second BEGIN, 0 commit hooks)
      execs.length = 0;
      const rows = db.readTx(() => {
        const first = db.get<{ val: string }>("SELECT val FROM items WHERE id = 1")!.val;
        const second = db.readTx(() => {
          expect(db.inTransaction).toBe(true);
          expect(db.autocommit).toBe(false);
          return db.get<{ val: string }>("SELECT val FROM items WHERE id = 2")!.val;
        });
        return [first, second];
      });
      expect(rows).toEqual(["one", "two"]);
      expect(execs).toEqual(["BEGIN DEFERRED", "PRAGMA query_only = ON", "COMMIT", "PRAGMA query_only = OFF"]);
      expect({ before, after, committed }).toEqual({ before: 0, after: 0, committed: 0 });

      // 3) Nested inside an outer write tx: runs inline, allows writes, outer tx still fires all hooks
      execs.length = 0;
      const inserted = db.tx(() => db.readTx(() => {
        db.run("INSERT INTO items (id, val) VALUES (3, 'three')");
        return db.tx(() => {
          db.run("INSERT INTO items (id, val) VALUES (4, 'four')");
          return db.get<{ n: number }>("SELECT count(*) AS n FROM items")!.n;
        });
      }));
      expect(inserted).toBe(4);
      expect(execs).toEqual(["BEGIN IMMEDIATE", "SAVEPOINT sp1", "RELEASE sp1", "COMMIT"]);
      expect({ before, after, committed }).toEqual({ before: 1, after: 1, committed: 1 });

      // 4) Throwing inside readTx (both 0-query and after SELECT) rolls back cleanly
      execs.length = 0;
      expect(() => db.readTx(() => { throw new Error("boom-empty"); })).toThrow("boom-empty");
      expect(db.inTransaction).toBe(false);
      expect(db.autocommit).toBe(true);
      expect(execs).toEqual(["BEGIN DEFERRED", "PRAGMA query_only = ON", "ROLLBACK", "PRAGMA query_only = OFF"]);

      execs.length = 0;
      expect(() => db.readTx(() => {
        db.get("SELECT val FROM items WHERE id = 1");
        throw new Error("boom-after-read");
      })).toThrow("boom-after-read");
      expect(db.inTransaction).toBe(false);
      expect(db.autocommit).toBe(true);
      expect(execs).toEqual(["BEGIN DEFERRED", "PRAGMA query_only = ON", "ROLLBACK", "PRAGMA query_only = OFF"]);

      // Subsequent write tx still works (PRAGMA query_only restored to OFF)
      expect(db.tx(() => db.run("INSERT INTO items (id, val) VALUES (5, 'five')").changes)).toBe(1);
    } finally {
      db.close();
    }

    // 5) Readonly connection supports readTx (0-query and SELECT) on both node:sqlite and wasm
    const ro = new Db(sqliteDriver(), path, { readonly: true });
    try {
      expect(ro.readTx(() => 7)).toBe(7);
      expect(ro.readTx(() => ro.get<{ n: number }>("SELECT count(*) AS n FROM items")!.n)).toBe(5);
      expect(ro.inTransaction).toBe(false);
      expect(ro.autocommit).toBe(true);
    } finally {
      ro.close();
    }
  });

  it("rejects tx(), run(), exec(), prepared-statement writes, and DML RETURNING inside readTx without leaking query_only (Codex #1)", () => {
    const { driver, execs } = instrumentDriver(sqliteDriver());
    const db = new Db(driver, ":memory:");
    try {
      db.exec("CREATE TABLE items (id INTEGER PRIMARY KEY, val TEXT)");
      db.run("INSERT INTO items (id, val) VALUES (1, 'initial')");
      // Pre-prepare statements BEFORE entering readTx to verify cached handles are also blocked
      const cachedInsert = db.prepare("INSERT INTO items (id, val) VALUES (?, ?)");
      const cachedReturning = db.prepare("UPDATE items SET val = ? WHERE id = 1 RETURNING val");

      let before = 0, after = 0, committed = 0;
      db.onBeforeCommit(() => { before++; });
      db.onCommit(() => { after++; });
      db.onCommitted(() => { committed++; });

      // 1) tx() inside readTx throws
      execs.length = 0;
      expect(() => db.readTx(() => db.tx(() => db.run("INSERT INTO items VALUES (2, 'bad')")))).toThrow(/readTx/i);
      expect(db.inTransaction).toBe(false);
      expect(db.autocommit).toBe(true);
      expect(execs).toEqual(["BEGIN DEFERRED", "PRAGMA query_only = ON", "ROLLBACK", "PRAGMA query_only = OFF"]);

      // 2) run() inside readTx throws
      execs.length = 0;
      expect(() => db.readTx(() => db.run("INSERT INTO items VALUES (3, 'bad')"))).toThrow(/readTx/i);
      expect(db.inTransaction).toBe(false);
      expect(execs).toEqual(["BEGIN DEFERRED", "PRAGMA query_only = ON", "ROLLBACK", "PRAGMA query_only = OFF"]);

      // 3) exec() inside readTx throws
      execs.length = 0;
      expect(() => db.readTx(() => db.exec("INSERT INTO items VALUES (4, 'bad')"))).toThrow(/readTx/i);
      expect(db.inTransaction).toBe(false);
      expect(execs).toEqual(["BEGIN DEFERRED", "PRAGMA query_only = ON", "ROLLBACK", "PRAGMA query_only = OFF"]);

      // 4) Nested readTx keeps write guards enforced
      execs.length = 0;
      expect(() => db.readTx(() => db.readTx(() => db.run("INSERT INTO items VALUES (5, 'bad')")))).toThrow(/readTx/i);
      expect(db.inTransaction).toBe(false);
      expect(execs).toEqual(["BEGIN DEFERRED", "PRAGMA query_only = ON", "ROLLBACK", "PRAGMA query_only = OFF"]);

      // 5) Statement-level bypasses: cached prepare().run(), fresh prepare().run(), get/all with DML RETURNING, and bare DML via get()
      expect(() => db.readTx(() => cachedInsert.run(6, "bad"))).toThrow(/readonly/i);
      expect(() => db.readTx(() => db.prepare("INSERT INTO items VALUES (7, 'bad')").run())).toThrow(/readonly/i);
      expect(() => db.readTx(() => cachedReturning.get("mutated"))).toThrow(/readonly/i);
      expect(() => db.readTx(() => db.get("UPDATE items SET val = 'mutated' WHERE id = 1 RETURNING val"))).toThrow(/readonly/i);
      expect(() => db.readTx(() => db.all("DELETE FROM items WHERE id = 1 RETURNING id"))).toThrow(/readonly/i);
      expect(() => db.readTx(() => db.get("UPDATE items SET val = 'mutated' WHERE id = 1"))).toThrow(/readonly/i);
      expect(db.inTransaction).toBe(false);
      expect(db.autocommit).toBe(true);

      // Zero hooks fired by rejected readTx attempts and zero rows mutated
      expect({ before, after, committed }).toEqual({ before: 0, after: 0, committed: 0 });
      expect(db.readTx(() => db.all("SELECT id, val FROM items"))).toEqual([{ id: 1, val: "initial" }]);
      expect({ before, after, committed }).toEqual({ before: 0, after: 0, committed: 0 });

      // Subsequent write tx and cached statement both work normally after query_only = OFF
      db.tx(() => {
        cachedInsert.run(8, "good");
        expect(cachedReturning.get("updated")).toEqual({ val: "updated" });
      });
      expect({ before, after, committed }).toEqual({ before: 1, after: 1, committed: 1 });
      expect(db.readTx(() => db.all("SELECT id, val FROM items ORDER BY id"))).toEqual([
        { id: 1, val: "updated" },
        { id: 8, val: "good" },
      ]);
    } finally {
      db.close();
    }
  });

  it("rejects async callbacks (including rejected Promises) in readTx and tx without emitting unhandledRejection (Codex #2)", async () => {
    const db = new Db(sqliteDriver(), ":memory:");
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => { unhandled.push(reason); };
    process.on("unhandledRejection", onUnhandled);
    try {
      expect(() => db.readTx((() => Promise.resolve(1)) as unknown as () => number)).toThrow(/synchronous/);
      expect(() => db.readTx(() => db.readTx((() => Promise.resolve(1)) as unknown as () => number))).toThrow(/synchronous/);
      expect(() => db.readTx((async () => { throw new Error("async-read-top"); }) as unknown as () => number)).toThrow(/synchronous/);
      expect(() => db.readTx(() => db.readTx((async () => { throw new Error("async-read-nested"); }) as unknown as () => number))).toThrow(/synchronous/);
      expect(() => db.tx((async () => { throw new Error("async-write"); }) as unknown as () => number)).toThrow(/synchronous/);
      expect(db.inTransaction).toBe(false);
      expect(db.autocommit).toBe(true);

      // Wait a turn so any unobserved rejection would surface on Node's unhandledRejection hook
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
      db.close();
    }
  });
});

describe("SqlMailStore pure reads skip write locks and transaction commit hooks (plan 569)", () => {
  it("10 threads.get and 10 threads.searchText (InstantSearch ready & FTS5 fallback) run 0 BEGIN IMMEDIATE and 0 tx commit hooks", async () => {
    // Note: standalone db.get/db.all outside readTx still invoke Db.ran() -> onCommitted (unchanged by plan 569);
    // these assertions verify transaction-level write locks and beforeCommit/afterCommit hooks.
    const a = instrumentedStore("instant", true);
    try {
      const [acct] = withAccounts(a.db, 1);
      await a.store.sync.ingest(
        Array.from({ length: 20 }, (_, i) =>
          msg({
            accountId: acct!,
            providerThreadId: `t-${i}`,
            rfcMessageId: `<m-${i}@test>`,
            subject: `Invoice report ${i}`,
            bodyText: `Invoice details number ${i}`,
            date: NOW - (20 - i) * 1000,
          }),
        ),
        { applyFilters: false, now: NOW, classifier: null },
      );
      expect(await a.store.instant!.settled()).toBe(true);
      const list = (await a.store.threads.list({ view: "all", limit: 10 })).items;

      // (a) 10 threads.get
      a.reset();
      for (let i = 0; i < 10; i++) {
        const got = await a.store.threads.get(list[i]!.id);
        expect(got).not.toBeNull();
      }
      expect(a.counts()).toEqual({
        beginImmediate: 0,
        beginDeferred: 10,
        savepoints: 0,
        flushSearchOutbox: 0,
        bodyCapturesAfterCommit: 0,
        instantNotify: 0,
      });

      // (b1) 10 threads.searchText with InstantSearch ready
      a.reset();
      for (let i = 0; i < 10; i++) {
        const page = await a.store.threads.searchText({ query: `invoice ${i}`, limit: 10, now: NOW });
        expect(page.strategy).toMatch(/^instant:/);
      }
      expect(a.counts()).toEqual({
        beginImmediate: 0,
        beginDeferred: 10,
        savepoints: 0,
        flushSearchOutbox: 0,
        bodyCapturesAfterCommit: 0,
        instantNotify: 0,
      });

      // (b2) 10 threads.searchText with FTS5 fallback while InstantSearch is enabled (uncovered query)
      a.reset();
      for (let i = 0; i < 10; i++) {
        const page = await a.store.threads.searchText({ query: `is:bulk invoice ${i}`, limit: 10, now: NOW });
        expect(page.strategy).not.toMatch(/^instant:/);
      }
      expect(a.counts()).toEqual({
        beginImmediate: 0,
        beginDeferred: 20,
        savepoints: 0,
        flushSearchOutbox: 0,
        bodyCapturesAfterCommit: 0,
        instantNotify: 0,
      });

      // Bonus: lastDatesByEmail with InstantSearch ready
      a.reset();
      const dates = await a.store.threads.lastDatesByEmail(["ana@example.com", "nobody@example.com"], { now: NOW });
      expect(dates["ana@example.com"]).toBeDefined();
      expect(a.counts()).toEqual({
        beginImmediate: 0,
        beginDeferred: 1,
        savepoints: 0,
        flushSearchOutbox: 0,
        bodyCapturesAfterCommit: 0,
        instantNotify: 0,
      });
    } finally {
      await a.store.close();
    }

    // (b3) 10 threads.searchText with InstantSearch disabled (FTS5 fallback)
    const b = instrumentedStore("fts", false);
    try {
      const [acct] = withAccounts(b.db, 1);
      await b.store.sync.ingest(
        Array.from({ length: 20 }, (_, i) =>
          msg({
            accountId: acct!,
            providerThreadId: `t-${i}`,
            rfcMessageId: `<m-${i}@test>`,
            subject: `Invoice report ${i}`,
            bodyText: `Invoice details number ${i}`,
            date: NOW - (20 - i) * 1000,
          }),
        ),
        { applyFilters: false, now: NOW, classifier: null },
      );
      b.reset();
      for (let i = 0; i < 10; i++) {
        const page = await b.store.threads.searchText({ query: `invoice ${i}`, limit: 10, now: NOW });
        expect(page.strategy).not.toMatch(/^instant:/);
      }
      expect(b.counts()).toEqual({
        beginImmediate: 0,
        beginDeferred: 20,
        savepoints: 0,
        flushSearchOutbox: 0,
        bodyCapturesAfterCommit: 0,
        instantNotify: 0,
      });
    } finally {
      await b.store.close();
    }
  });

  it("sync.ingest and sync.setBody isolate publication tx, flush search_dirty, notify InstantSearch, and roll back on failure (Codex #4)", async () => {
    const s = instrumentedStore("write-body-matches", true);
    try {
      const [acct] = withAccounts(s.db, 1);
      expect(await s.store.instant!.settled()).toBe(true);

      // 1) Inline body sync.ingest without filters: isolates the single publication tx (0 staging/cleanup txs, 0 savepoints)
      const seqBeforeInline = s.db.get<{ seq: number }>("SELECT seq FROM search_state WHERE id = 1")!.seq;
      s.reset();
      const inlineIngest = await s.store.sync.ingest(
        [
          msg({
            accountId: acct!,
            providerThreadId: "t-inline",
            rfcMessageId: "<inline@test>",
            subject: "Inline ingest check",
            bodyText: null,
            bodyState: "none",
            date: NOW,
          }),
        ],
        { applyFilters: false, now: NOW, classifier: null },
      );
      expect(inlineIngest.inserted).toHaveLength(1);
      // 1 savepoint from ingestMessages's own db.tx (0 extra savepoint from withBodyMatches)
      expect(s.counts()).toEqual({
        beginImmediate: 1,
        beginDeferred: 0,
        savepoints: 1,
        flushSearchOutbox: 1,
        bodyCapturesAfterCommit: 1,
        instantNotify: 1,
      });
      expect(s.db.get<{ c: number }>("SELECT count(*) AS c FROM search_dirty")!.c).toBe(0);
      expect(s.db.get<{ seq: number }>("SELECT seq FROM search_state WHERE id = 1")!.seq).toBe(seqBeforeInline + 1);
      expect(await s.store.instant!.settled()).toBe(true);

      // 2) Inline body sync.setBody without filters: exact 1 publication tx, and InstantSearch indexes the NEW body text
      const seqBeforeInlineBody = s.db.get<{ seq: number }>("SELECT seq FROM search_state WHERE id = 1")!.seq;
      s.reset();
      await s.store.sync.setBody(inlineIngest.inserted[0]!, "inlinebodytoken arrived", null, {
        now: NOW + 500,
        classifier: null,
      });
      expect(s.counts()).toEqual({
        beginImmediate: 1,
        beginDeferred: 0,
        savepoints: 0,
        flushSearchOutbox: 1,
        bodyCapturesAfterCommit: 1,
        instantNotify: 1,
      });
      expect(s.db.get<{ c: number }>("SELECT count(*) AS c FROM search_dirty")!.c).toBe(0);
      expect(s.db.get<{ seq: number }>("SELECT seq FROM search_state WHERE id = 1")!.seq).toBe(seqBeforeInlineBody + 1);
      expect(await s.store.instant!.settled()).toBe(true);
      const foundInlineBody = await s.store.threads.searchText({ query: "inlinebodytoken", limit: 10, now: NOW + 500 });
      expect(foundInlineBody.strategy).toMatch(/^instant:/);
      expect(foundInlineBody.items).toHaveLength(1);

      // 3) Segmented body + enabled body filter on both sync.ingest and sync.setBody
      await s.store.filters.save(
        {
          name: "Match star",
          enabled: true,
          source: "manual",
          rule: {
            match: "all",
            conditions: [{ field: "body", op: "contains", value: "magicneedle" }],
            actions: [{ type: "star" }],
          },
        },
        NOW + 1000,
      );
      expect(await s.store.instant!.settled()).toBe(true);

      const bigBody = `magicneedle segingesttoken ${"filler ".repeat(Math.ceil((BODY_PART_UNITS + 1024) / 7))}`;
      const seqBeforeSeg = s.db.get<{ seq: number }>("SELECT seq FROM search_state WHERE id = 1")!.seq;
      const segIngest = await s.store.sync.ingest(
        [
          msg({
            accountId: acct!,
            providerThreadId: "t-seg",
            rfcMessageId: "<seg@test>",
            subject: "Segmented ingest",
            bodyText: bigBody,
            date: NOW + 1500,
          }),
        ],
        { applyFilters: true, now: NOW + 1500, classifier: null },
      );
      expect(segIngest.inserted).toHaveLength(1);
      expect(s.db.get<{ c: number }>("SELECT count(*) AS c FROM search_dirty")!.c).toBe(0);
      expect(s.db.get<{ seq: number }>("SELECT seq FROM search_state WHERE id = 1")!.seq).toBe(seqBeforeSeg + 1);
      expect(s.db.get<{ is_starred: number }>("SELECT is_starred FROM messages WHERE id = ?", segIngest.inserted[0]!)!.is_starred).toBe(1);
      expect(await s.store.instant!.settled()).toBe(true);
      const foundSegIngest = await s.store.threads.searchText({ query: "segingesttoken", limit: 10, now: NOW + 1500 });
      expect(foundSegIngest.strategy).toMatch(/^instant:/);
      expect(foundSegIngest.items).toHaveLength(1);

      const stub = await s.store.sync.ingest(
        [
          msg({
            accountId: acct!,
            providerThreadId: "t-set",
            rfcMessageId: "<set@test>",
            subject: "SetBody test",
            bodyText: null,
            bodyState: "none",
            date: NOW + 2000,
          }),
        ],
        { applyFilters: false, now: NOW + 2000, classifier: null },
      );
      expect(await s.store.instant!.settled()).toBe(true);
      const seqBeforeSetBody = s.db.get<{ seq: number }>("SELECT seq FROM search_state WHERE id = 1")!.seq;
      await s.store.sync.setBody(stub.inserted[0]!, `magicneedle freshunique ${"word ".repeat(Math.ceil((BODY_PART_UNITS + 1024) / 5))}`, null, {
        now: NOW + 2500,
        classifier: null,
      });
      expect(s.db.get<{ c: number }>("SELECT count(*) AS c FROM search_dirty")!.c).toBe(0);
      expect(s.db.get<{ seq: number }>("SELECT seq FROM search_state WHERE id = 1")!.seq).toBe(seqBeforeSetBody + 1);
      expect(s.db.get<{ is_starred: number }>("SELECT is_starred FROM messages WHERE id = ?", stub.inserted[0]!)!.is_starred).toBe(1);
      expect(await s.store.instant!.settled()).toBe(true);
      const foundSetBody = await s.store.threads.searchText({ query: "freshunique", limit: 10, now: NOW + 2500 });
      expect(foundSetBody.strategy).toMatch(/^instant:/);
      expect(foundSetBody.items).toHaveLength(1);

      // 4) Publication failure inside inverted tx(() => withBodyMatches(...)) rolls back atomically
      let failPublish = true;
      s.db.onBeforeCommit(() => {
        if (failPublish) throw new Error("synthetic publish refusal");
      });
      const seqBeforeFail = s.db.get<{ seq: number }>("SELECT seq FROM search_state WHERE id = 1")!.seq;
      await expect(
        s.store.sync.ingest(
          [
            msg({
              accountId: acct!,
              providerThreadId: "t-fail",
              rfcMessageId: "<fail@test>",
              subject: "Should rollback",
              bodyText: "nevercommitted",
              date: NOW + 3000,
            }),
          ],
          { applyFilters: false, now: NOW + 3000, classifier: null },
        ),
      ).rejects.toThrow("synthetic publish refusal");
      failPublish = false;
      expect(s.db.get("SELECT 1 FROM messages WHERE rfc_message_id = '<fail@test>'")).toBeUndefined();
      expect(s.db.get<{ c: number }>("SELECT count(*) AS c FROM search_dirty")!.c).toBe(0);
      expect(s.db.get<{ seq: number }>("SELECT seq FROM search_state WHERE id = 1")!.seq).toBe(seqBeforeFail);
    } finally {
      await s.store.close();
    }
  });

  it("threads.get pins a consistent WAL deferred snapshot across an external connection commit (Codex #5)", async () => {
    if (sqliteDriver().id !== "node-sqlite") return;
    const path = freshPath("wal-snapshot");
    const db = openDatabase(path);
    const store = new SqlMailStore(db, { instantSearch: false, platform: nodePlatform });
    const other = openDatabase(path);
    try {
      const [acct] = withAccounts(db, 1);
      const v1 = `version-one ${"alpha ".repeat(Math.ceil((BODY_PART_UNITS + 512) / 6))}`;
      const ingested = await store.sync.ingest(
        [
          msg({
            accountId: acct!,
            providerThreadId: "t-wal",
            rfcMessageId: "<wal@test>",
            subject: "Original subject",
            bodyText: v1,
            date: NOW,
          }),
        ],
        { applyFilters: false, now: NOW, classifier: null },
      );
      const msgId = ingested.inserted[0]!;
      const threadId = (await store.threads.list({ view: "all", limit: 10 })).items[0]!.id;
      const oldCapture = db.get<{ capture_id: string }>("SELECT capture_id FROM body_heads WHERE message_id = ?", msgId)!.capture_id;

      // Intercept right after isCurrentStamp inside withBodySelection's readTx (before bodyReadReference runs)
      // and commit a write from an external connection replacing the message subject & removing its body_head.
      const origGet = db.get.bind(db);
      let injected = false;
      const spy = vi.spyOn(db, "get").mockImplementation((sql, ...params) => {
        const res = origGet(sql, ...params);
        if (!injected && db.inTransaction && sql.includes("pragma_data_version")) {
          injected = true;
          other.tx(() => {
            other.run("UPDATE messages SET subject = 'Updated externally' WHERE id = ?", msgId);
            other.run("UPDATE threads SET subject = 'Updated externally' WHERE id = ?", threadId);
            other.run("DELETE FROM body_heads WHERE message_id = ?", msgId);
            other.run("UPDATE message_bodies SET body_text = 'inline-v2' WHERE message_id = ?", msgId);
          });
        }
        return res;
      });
      try {
        // First read pinned the pre-external-write snapshot via pragma_data_version inside BEGIN DEFERRED:
        // it still sees the original subject AND its matching v1 body_head (never a torn mix).
        const first = await store.threads.get(threadId, { bodyFormat: "parts" });
        expect(injected).toBe(true);
        expect(first?.thread.subject).toBe("Original subject");
        expect(first?.messages[0]?.bodyReference?.version).toBe(oldCapture);
      } finally {
        spy.mockRestore();
      }

      // Next read opens a fresh snapshot and observes the external commit.
      const second = await store.threads.get(threadId, { bodyFormat: "parts" });
      expect(second?.thread.subject).toBe("Updated externally");
      expect(second?.messages[0]?.bodyReference).toBeUndefined();
      expect(second?.messages[0]?.bodyText).toBe("inline-v2");
    } finally {
      other.close();
      await store.close();
    }
  });
});
