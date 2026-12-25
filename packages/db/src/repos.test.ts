import { AWAITING_AUTH, AWAITING_HOME, AWAITING_IDENTITY, AWAITING_NETWORK } from "@terno/store";
import { describe, expect, it, vi } from "vitest";
import { listFolders, replaceFolders } from "./folders";
import { openDatabase, sqliteDriver, SqlMailStore } from "./index";
import { ingestMessages } from "./ingest";
import { awaitAuthOp, awaitHomeOp, claimReadyOps, enqueueOp, failOp, getOp, recoverOps, resumeAuthOps, resumeHomeOps, resumeNetworkOps } from "./repos";
import { msg, testDb, withAccounts } from "./test/helpers";

describe("ops state machine", () => {
  it("a queued flag op undone before sync is superseded, never cancelled out: the newest goes (plan 229)", () => {
    const db = testDb();
    const [a] = withAccounts(db);
    expect(enqueueOp(db, { accountId: a!, kind: "markRead", target: { messageIds: [5, 6] } })).toBeTruthy();
    const unread = enqueueOp(db, { accountId: a!, kind: "markUnread", target: { messageIds: [5, 6] } });
    expect(unread).toBeTruthy();
    expect(db.all<{ id: string; kind: string }>("SELECT id, kind FROM ops")).toEqual([{ id: unread, kind: "markUnread" }]);
  });
});

// desktop only: the web engine has no WAL and no second connection
describe.runIf(sqliteDriver().features.checkpointWorker)("checkpoint worker", () => {
  it("keeps the WAL bounded without in-thread autocheckpoints, and falls back if it dies", async () => {
    const { startCheckpointWorker } = await import("./checkpoint");
    const { statSync } = await import("node:fs");
    const db = testDb();
    const [a] = withAccounts(db);
    const worker = startCheckpointWorker(db, 20)!;
    expect(db.get("PRAGMA wal_autocheckpoint")).toEqual({ wal_autocheckpoint: 0 });
    for (let i = 0; i < 20; i++) ingestMessages(db, Array.from({ length: 200 }, () => msg({ accountId: a!, bodyText: "x".repeat(2000) })));
    await new Promise((r) => setTimeout(r, 200));
    // a passive checkpoint ran: the main db file has grown well beyond the empty schema
    expect(statSync(db.path).size).toBeGreaterThan(4_000_000);
    await worker.stop();
    expect(statSync(`${db.path}-wal`).size).toBe(0); // TRUNCATE on stop
  });

  it("starts the WAL over during bulk work: slices that settle between commits never grow it past its limit", async () => {
    const { startCheckpointWorker } = await import("./checkpoint");
    const { statSync } = await import("node:fs");
    const db = testDb();
    db.exec("CREATE TABLE bulk (id INTEGER PRIMARY KEY, a INTEGER, b TEXT); CREATE INDEX bulk_a ON bulk(a); CREATE INDEX bulk_b ON bulk(b)");
    const random = () => Math.floor(Math.random() * 1e9);
    db.tx(() => {
      for (let i = 1; i <= 50_000; i++) db.run("INSERT INTO bulk (id, a, b) VALUES (?, ?, ?)", i, random(), random().toString(36));
    });
    db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    // the production interval: a passive checkpoint a second, which on its own never catches up with back-to-back slices
    const worker = startCheckpointWorker(db)!;
    let written = 0;
    let largest = 0;
    // small commits scattered over three indexes, a yield and a settle between them, until ~4× the limit went through the WAL
    while (written < 256 * 2 ** 20) {
      db.tx(() => {
        for (let i = 0; i < 20; i++) db.run("UPDATE bulk SET a = ?, b = ? WHERE id = ?", random(), random().toString(36), 1 + Math.floor(Math.random() * 50_000));
      });
      written += 60 * 4120; // a lower bound: each update dirties a leaf of the table and of both indexes
      await new Promise((r) => setImmediate(r));
      await worker.settle();
      largest = Math.max(largest, statSync(`${db.path}-wal`).size);
    }
    await worker.stop();
    // without settle() it ends at whatever went through it (hundreds of MB), and the restart truncates on this thread
    expect(largest).toBeLessThanOrEqual(80 * 2 ** 20);
  });
});

// plan 338: passes follow use, none at rest; what a reader held back or the last run left is still copied
describe.runIf(sqliteDriver().features.checkpointWorker)("checkpoint worker passes", () => {
  /** frames in the WAL and how many are copied, from the -shm's header (as the driver reads it) */
  const walState = async (path: string) => {
    const { readFileSync } = await import("node:fs");
    const b = readFileSync(`${path}-shm`).subarray(0, 136);
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
    return { frames: v.getUint32(16, true), copied: v.getUint32(96, true) };
  };
  const until = async (check: () => Promise<boolean>, ms = 3000) => {
    const end = Date.now() + ms;
    while (!(await check())) {
      if (Date.now() > end) throw new Error("timed out");
      await new Promise((r) => setTimeout(r, 10));
    }
  };

  it("copies what the WAL held before it started, with no write after", async () => {
    const { startCheckpointWorker } = await import("./checkpoint");
    const db = testDb();
    db.exec("PRAGMA wal_autocheckpoint = 0");
    db.exec("CREATE TABLE left_over (v TEXT)");
    db.tx(() => { for (let i = 0; i < 500; i++) db.run("INSERT INTO left_over VALUES (?)", "x".repeat(500)); });
    const before = await walState(db.path);
    expect(before.frames).toBeGreaterThan(before.copied);
    const worker = startCheckpointWorker(db, 20)!;
    await until(async () => { const s = await walState(db.path); return s.frames > 0 && s.copied === s.frames; });
    await worker.stop();
  });

  it("a reader that held frames back: copied once it lets go, though nothing is written after", async () => {
    const { startCheckpointWorker } = await import("./checkpoint");
    const { DatabaseSync } = await import("node:sqlite");
    const db = testDb();
    db.exec("CREATE TABLE held (v TEXT)");
    const worker = startCheckpointWorker(db, 20)!;
    await until(async () => { const s = await walState(db.path); return s.copied === s.frames; });
    const reader = new DatabaseSync(db.path);
    reader.exec("BEGIN");
    reader.prepare("SELECT count(*) FROM held").get();
    db.tx(() => { for (let i = 0; i < 200; i++) db.run("INSERT INTO held VALUES (?)", "y".repeat(500)); });
    // passes run, but can't copy past the reader's snapshot
    await new Promise((r) => setTimeout(r, 150));
    const held = await walState(db.path);
    expect(held.copied).toBeLessThan(held.frames);
    reader.exec("COMMIT");
    reader.close();
    await until(async () => { const s = await walState(db.path); return s.copied === s.frames; });
    await worker.stop();
  });

  it("at rest: the worker runs no pass, however long; a write wakes it (Codex review #10: its own count)", async () => {
    const { startCheckpointWorker } = await import("./checkpoint");
    const db = testDb();
    db.exec("CREATE TABLE rest (v TEXT)");
    const worker = startCheckpointWorker(db, 20)!;
    db.run("INSERT INTO rest VALUES ('a')");
    await until(async () => { const s = await walState(db.path); return s.copied === s.frames; });
    await new Promise((r) => setTimeout(r, 100));
    const resting = await worker.passes!();
    // ten periods of rest
    await new Promise((r) => setTimeout(r, 200));
    expect(await worker.passes!()).toBe(resting);
    db.run("INSERT INTO rest VALUES ('b')");
    await until(async () => (await worker.passes!()) > resting);
    await until(async () => { const s = await walState(db.path); return s.copied === s.frames; });
    await worker.stop();
  });

  it("a writer's thread that stays busy doesn't hold the copy back: the worker times its own passes (Codex review #1)", async () => {
    const { startCheckpointWorker } = await import("./checkpoint");
    const { readFileSync } = await import("node:fs");
    const db = testDb();
    db.exec("CREATE TABLE busy (v TEXT)");
    const worker = startCheckpointWorker(db, 20)!;
    await until(async () => { const s = await walState(db.path); return s.copied === s.frames; });
    await new Promise((r) => setTimeout(r, 60));
    db.tx(() => { for (let i = 0; i < 200; i++) db.run("INSERT INTO busy VALUES (?)", "z".repeat(500)); });
    // the writer's thread blocks: no timer of its own could fire now
    const until300 = Date.now() + 300;
    while (Date.now() < until300) { /* busy */ }
    const b = readFileSync(`${db.path}-shm`).subarray(0, 136);
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
    expect(v.getUint32(96, true)).toBe(v.getUint32(16, true));
    await worker.stop();
  });

  it("a transaction held open past a pass, then committed with nothing after it, is copied (second review #1)", async () => {
    const { startCheckpointWorker } = await import("./checkpoint");
    const db = testDb();
    db.exec("CREATE TABLE late (v TEXT)");
    const worker = startCheckpointWorker(db, 20)!;
    await until(async () => { const s = await walState(db.path); return s.copied === s.frames; });
    await new Promise((r) => setTimeout(r, 60));
    db.exec("BEGIN IMMEDIATE");
    db.run("INSERT INTO late VALUES (?)", "w".repeat(500));
    // the worker passes (and rests) while it's open
    await new Promise((r) => setTimeout(r, 120));
    db.exec("COMMIT");
    // no use after the commit
    await until(async () => { const s = await walState(db.path); return s.frames > 0 && s.copied === s.frames; });
    await worker.stop();
  });

  it("two commits in one blocked stretch, a pass between them: both copied while the writer's thread is still blocked (second review #2)", async () => {
    const { startCheckpointWorker } = await import("./checkpoint");
    const { readFileSync } = await import("node:fs");
    const db = testDb();
    db.exec("CREATE TABLE twice (v TEXT)");
    const worker = startCheckpointWorker(db, 20)!;
    await until(async () => { const s = await walState(db.path); return s.copied === s.frames; });
    await new Promise((r) => setTimeout(r, 60));
    const block = (ms: number) => { const end = Date.now() + ms; while (Date.now() < end) { /* busy */ } };
    const shm = () => { const b = readFileSync(`${db.path}-shm`).subarray(0, 136); const v = new DataView(b.buffer, b.byteOffset, b.byteLength); return { frames: v.getUint32(16, true), copied: v.getUint32(96, true) }; };
    db.run("INSERT INTO twice VALUES ('a')");
    block(150);
    const first = shm();
    expect(first.copied).toBe(first.frames);
    db.run("INSERT INTO twice VALUES ('b')");
    block(150);
    // (the WAL starts over after a full copy: frames count from 1 again)
    const second = shm();
    expect(second.frames).toBeGreaterThan(0);
    expect(second.copied).toBe(second.frames);
    await worker.stop();
  });

  it("stop twice is one stop; stop after the worker is gone resolves (second review #3)", async () => {
    const { startCheckpointWorker } = await import("./checkpoint");
    const db = testDb();
    const worker = startCheckpointWorker(db, 20)!;
    const [a, b] = [worker.stop(), worker.stop()];
    expect(a).toBe(b);
    await a;
    await expect(worker.stop()).resolves.toBeUndefined();
  });

  it("a temporary database has no WAL to copy: no worker (Codex review #9)", async () => {
    const { startCheckpointWorker } = await import("./checkpoint");
    const { Db } = await import("./sqlite");
    const { nodeSqliteDriver } = await import("./node-driver");
    const db = new Db(nodeSqliteDriver, "");
    expect(startCheckpointWorker(db, 20)).toBeNull();
    db.close();
  });
});

describe("migrations", () => {
  it("upgrades a v1 database and backfills the op target index for unsettled ops", async () => {
    const { MIGRATIONS, migrate } = await import("./migrations");
    const { Db } = await import("./sqlite");
    const { nodeSqliteDriver } = await import("./node-driver");
    const { mkdtempSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { tmpdir } = await import("node:os");
    const db = new Db(nodeSqliteDriver, join(mkdtempSync(join(tmpdir(), "terno-mig-")), "v1.db"));
    db.exec(MIGRATIONS[0]!.sql);
    db.exec("PRAGMA user_version = 1");
    db.run("INSERT INTO accounts (id, kind, email, created_at) VALUES (1, 'imap', 'a@b.c', 0)");
    db.run("INSERT INTO ops (id, seq, account_id, kind, target_json, state, created_at, updated_at) VALUES ('q', 1, 1, 'markRead', '{\"messageIds\":[7,8]}', 'queued', 0, 0)");
    db.run("INSERT INTO ops (id, seq, account_id, kind, target_json, state, created_at, updated_at) VALUES ('s', 2, 1, 'archive', '{\"messageIds\":[9]}', 'succeeded', 0, 0)");
    expect(migrate(db)).toMatchObject({ from: 1 });
    expect(db.all("SELECT op_id, message_id, grp FROM op_targets ORDER BY message_id")).toEqual([
      { op_id: "q", message_id: 7, grp: "read" },
      { op_id: "q", message_id: 8, grp: "read" },
    ]);
    db.close();
  });

  it("refuses to open a database from a newer app version", async () => {
    const { migrate, SCHEMA_VERSION } = await import("./migrations");
    const db = testDb();
    // one past this build's (a fixed number turns current as migrations are added)
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION + 1}`);
    expect(() => migrate(db)).toThrow(/newer/);
  });
});

describe("account ids", () => {
  it("are never reused, even after removing the newest account (secrets and the owner refer to them)", async () => {
    const { createAccount, removeAccount, accountStamp } = await import("./repos");
    const db = testDb();
    const a = createAccount(db, { kind: "imap", email: "a@x.dev", displayName: "A", color: "brown" }, 1);
    const b = createAccount(db, { kind: "imap", email: "b@x.dev", displayName: "B", color: "brown" }, 2);
    removeAccount(db, b.id);
    const c = createAccount(db, { kind: "imap", email: "c@x.dev", displayName: "C", color: "brown" }, 3);
    expect(c.id).toBeGreaterThan(b.id);
    expect(accountStamp(db, b.id)).toBeNull();
    expect(accountStamp(db, a.id)).toEqual({ id: a.id, email: "a@x.dev", createdAt: 1 });
  });
});

describe("plan 562: listDraftsForThread query plan", () => {
  it("searches drafts using the drafts_thread index (with and without unscheduled filter)", async () => {
    const { listDraftsForThread } = await import("./repos");
    const db = testDb();
    const sqls: { sql: string; params: unknown[] }[] = [];
    const origAll = db.all.bind(db);
    db.all = ((sql: string, ...params: unknown[]) => {
      sqls.push({ sql, params });
      return origAll(sql, ...(params as []));
    }) as typeof db.all;
    expect(listDraftsForThread(db, 42)).toEqual([]);
    expect(listDraftsForThread(db, 42, { unscheduled: true })).toEqual([]);
    db.all = origAll;
    const draftQueries = sqls.filter((q) => q.sql.includes("FROM drafts d"));
    expect(draftQueries).toHaveLength(2);
    for (const q of draftQueries) {
      const plan = db.all<{ detail: string }>(`EXPLAIN QUERY PLAN ${q.sql}`, ...(q.params as []));
      expect(plan.map((r) => r.detail)).toContain("SEARCH d USING INDEX drafts_thread (thread_id=?)");
    }
  });
});

describe("plan 570: idle ops pre-checks and ops_ready partial index", () => {
  function seedSucceededOps(db: ReturnType<typeof openDatabase>, accountId: number, count: number): void {
    db.tx(() => {
      for (let i = 1; i <= count; i++) {
        db.run(
          "INSERT INTO ops (id, seq, account_id, kind, target_json, payload_json, state, attempts, next_attempt_at, created_at, updated_at) VALUES (?, ?, ?, 'markRead', '{}', 'null', 'succeeded', 1, 0, ?, ?)",
          `done-${accountId}-${i}`,
          i,
          accountId,
          i,
          i,
        );
      }
    });
    db.exec("ANALYZE");
  }

  it("opens 0 BEGIN IMMEDIATE write transactions and 0 InstantSearch.notify() wakeups when idle across 500 succeeded ops", async () => {
    const db = openDatabase(":memory:");
    const store = new SqlMailStore(db, { instantSearch: true });
    try {
      const [a, b] = withAccounts(db, 2);
      seedSucceededOps(db, a!, 500);

      let beginImmediate = 0;
      let searchDirtyChecks = 0;
      let bodyCaptureChecks = 0;
      let instantNotifies = 0;

      const conn = (db as unknown as { conn: { exec(sql: string): void } }).conn;
      const origExec = conn.exec.bind(conn);
      conn.exec = (sql: string) => {
        if (sql === "BEGIN IMMEDIATE") beginImmediate++;
        return origExec(sql);
      };
      const origGet = db.get.bind(db);
      db.get = ((sql: string, ...params: unknown[]) => {
        if (sql.includes("search_dirty")) searchDirtyChecks++;
        if (sql.includes("body_captures")) bodyCaptureChecks++;
        return origGet(sql, ...(params as []));
      }) as typeof db.get;
      const notifySpy = vi.spyOn(store.instant!, "notify").mockImplementation(() => {
        instantNotifies++;
      });

      const reset = () => {
        beginImmediate = 0;
        searchDirtyChecks = 0;
        bodyCaptureChecks = 0;
        instantNotifies = 0;
      };
      const counts = () => ({ beginImmediate, searchDirtyChecks, bodyCaptureChecks, instantNotifies });
      const zero = { beginImmediate: 0, searchDirtyChecks: 0, bodyCaptureChecks: 0, instantNotifies: 0 };

      // Idle sync tail: resumeAuth + resumeNetwork
      reset();
      expect(await store.ops.resumeAuth(a!, 2000)).toEqual([]);
      expect(await store.ops.resumeNetwork(a!, 2000)).toEqual([]);
      expect(counts()).toEqual(zero);

      // Worker tail: claimReady
      reset();
      expect(await store.ops.claimReady(2000, 25)).toEqual([]);
      expect(counts()).toEqual(zero);

      // Boot sequence: recover + resumeNetwork(null) + claimReady
      reset();
      expect(await store.ops.recover(2000)).toEqual({ requeued: 0, unknown: 0 });
      expect(await store.ops.resumeNetwork(null, 2000)).toEqual([]);
      expect(await store.ops.claimReady(2000, 25)).toEqual([]);
      expect(counts()).toEqual(zero);

      // All 5 idle ops calls together (including resumeHome)
      reset();
      expect(await store.ops.resumeAuth(a!, 2000)).toEqual([]);
      expect(await store.ops.resumeNetwork(a!, 2000)).toEqual([]);
      expect(await store.ops.resumeHome(a!, 2000)).toEqual([]);
      expect(await store.ops.claimReady(2000, 25)).toEqual([]);
      expect(await store.ops.recover(2000)).toEqual({ requeued: 0, unknown: 0 });
      expect(counts()).toEqual(zero);

      // Non-matching active ops (future backoff + parked on another account) still open 0 write txns
      const futureId = enqueueOp(db, { accountId: a!, kind: "markRead", target: { messageIds: [1] } }, 1000)!;
      db.run("UPDATE ops SET next_attempt_at = ? WHERE id = ?", 99_999, futureId);
      const otherAuthId = enqueueOp(db, { accountId: b!, kind: "markRead", target: { messageIds: [2] } }, 1001)!;
      db.run("UPDATE ops SET next_attempt_at = ? WHERE id = ?", AWAITING_AUTH, otherAuthId);

      reset();
      expect(await store.ops.resumeAuth(a!, 2000)).toEqual([]);
      expect(await store.ops.resumeNetwork(a!, 2000)).toEqual([]);
      expect(await store.ops.resumeHome(a!, 2000)).toEqual([]);
      expect(await store.ops.claimReady(2000, 25)).toEqual([]);
      expect(await store.ops.recover(2000)).toEqual({ requeued: 0, unknown: 0 });
      expect(counts()).toEqual(zero);

      // limit <= 0 returns [] immediately without opening a write tx even when a due op exists
      enqueueOp(db, { accountId: a!, kind: "markRead", target: { messageIds: [3] } }, 1002);
      reset();
      expect(await store.ops.claimReady(2000, 0)).toEqual([]);
      expect(claimReadyOps(db, 2000, -1)).toEqual([]);
      expect(counts()).toEqual(zero);

      notifySpy.mockRestore();
      conn.exec = origExec;
      db.get = origGet;
    } finally {
      await store.close();
    }
  });

  it("uses ops_ready partial index (never SCAN ops or ops_account) for all 5 pre-checks and tx queries after 1,000 succeeded ops + ANALYZE", () => {
    const db = openDatabase(":memory:");
    try {
      const [a] = withAccounts(db, 1);
      seedSucceededOps(db, a!, 1000);

      let recording = true;
      const captured: { sql: string; params: unknown[] }[] = [];
      const activeClaimQueries: { sql: string; params: unknown[] }[] = [];
      const origGet = db.get.bind(db);
      const origAll = db.all.bind(db);
      const origRun = db.run.bind(db);
      const record = (sql: string, params: unknown[]) => {
        // Ignore helper seeding, single-row PK lookups/updates (WHERE id = ?), and non-ops queries
        if (!recording || !/\b(?:FROM|UPDATE)\s+ops\b/.test(sql) || /\bWHERE\s+id\s*=\s*\?/.test(sql)) return;
        if (sql.includes("ORDER BY seq LIMIT ?")) activeClaimQueries.push({ sql, params });
        else captured.push({ sql, params });
      };
      db.get = ((sql: string, ...params: unknown[]) => { record(sql, params); return origGet(sql, ...(params as [])); }) as typeof db.get;
      db.all = ((sql: string, ...params: unknown[]) => { record(sql, params); return origAll(sql, ...(params as [])); }) as typeof db.all;
      db.run = ((sql: string, ...params: unknown[]) => { record(sql, params); return origRun(sql, ...(params as [])); }) as typeof db.run;

      // Idle pass: captures all 5 pre-check queries (both scoped and unscoped variants)
      resumeAuthOps(db, a!, 2000);
      resumeHomeOps(db, a!, 2000);
      resumeHomeOps(db, null, 2000);
      resumeNetworkOps(db, a!, 2000);
      resumeNetworkOps(db, null, 2000);
      claimReadyOps(db, 2000, 25);
      claimReadyOps(db, 2000, 25, a!);
      recoverOps(db, 2000);

      // Active pass: captures the UPDATE/SELECT statements inside db.tx as well
      const park = (nextAt: number, state: "queued" | "running" = "queued", kind = "markRead") => {
        recording = false;
        try {
          const id = enqueueOp(db, { accountId: a!, kind, target: { messageIds: [] } }, 2000)!;
          origRun("UPDATE ops SET state = ?, next_attempt_at = ? WHERE id = ?", state, nextAt, id);
          return id;
        } finally {
          recording = true;
        }
      };
      park(AWAITING_AUTH);
      resumeAuthOps(db, a!, 2001);
      park(AWAITING_HOME);
      resumeHomeOps(db, a!, 2002);
      park(AWAITING_HOME);
      resumeHomeOps(db, null, 2003);
      park(AWAITING_NETWORK);
      resumeNetworkOps(db, a!, 2004);
      park(AWAITING_NETWORK);
      resumeNetworkOps(db, null, 2005);
      claimReadyOps(db, 2006, 25, undefined, { blockedAccountIds: [], verifiedAccountIds: [], kinds: {} });
      park(0);
      claimReadyOps(db, 2007, 25, a!);
      park(0, "running", "send");
      park(0, "running", "markRead");
      recoverOps(db, 2008);

      db.get = origGet;
      db.all = origAll;
      db.run = origRun;

      expect(captured.length).toBeGreaterThanOrEqual(22);
      for (const { sql, params } of captured) {
        const plan = db.all<{ detail: string }>(`EXPLAIN QUERY PLAN ${sql}`, ...(params as [])).map((r) => r.detail).join(" | ");
        expect(plan, `Query plan for: ${sql}`).toMatch(/SEARCH ops USING (?:COVERING )?INDEX ops_ready\b/);
        expect(plan, `Query plan for: ${sql}`).not.toContain("SCAN ops");
        expect(plan, `Query plan for: ${sql}`).not.toContain("ops_account");
      }
      // Codex review #1: active claimReadyOps keeps a sequence-ordered plan (no TEMP B-TREE sort)
      expect(activeClaimQueries).toHaveLength(2);
      for (const { sql, params } of activeClaimQueries) {
        const plan = db.all<{ detail: string }>(`EXPLAIN QUERY PLAN ${sql}`, ...(params as [])).map((r) => r.detail).join(" | ");
        expect(plan, `Active claim plan for: ${sql}`).not.toContain("TEMP B-TREE");
      }
    } finally {
      db.close();
    }
  });

  it("preserves sequence-ordered active claiming without a temp B-tree on a dense 5,000-op backlog (Codex review #1)", () => {
    const db = openDatabase(":memory:");
    try {
      const [a] = withAccounts(db, 1);
      db.tx(() => {
        for (let i = 1; i <= 5000; i++) {
          db.run(
            "INSERT INTO ops (id, seq, account_id, kind, target_json, payload_json, state, attempts, next_attempt_at, created_at, updated_at) VALUES (?, ?, ?, 'archive', '{}', 'null', 'queued', 0, 0, ?, ?)",
            `due-${i}`,
            i,
            a!,
            i,
            i,
          );
        }
      });
      db.exec("ANALYZE");

      const activeSqls: { sql: string; params: unknown[] }[] = [];
      const origAll = db.all.bind(db);
      db.all = ((sql: string, ...params: unknown[]) => {
        if (sql.includes("ORDER BY seq LIMIT ?")) activeSqls.push({ sql, params });
        return origAll(sql, ...(params as []));
      }) as typeof db.all;

      const batch1 = claimReadyOps(db, 2000, 25);
      const batch2 = claimReadyOps(db, 2000, 25, a!);
      db.all = origAll;

      expect(batch1.map((o) => o.seq)).toEqual(Array.from({ length: 25 }, (_, i) => i + 1));
      expect(batch2.map((o) => o.seq)).toEqual(Array.from({ length: 25 }, (_, i) => i + 26));
      expect(activeSqls).toHaveLength(2);
      const [unscoped, scoped] = activeSqls;
      const unscopedPlan = db.all<{ detail: string }>(`EXPLAIN QUERY PLAN ${unscoped!.sql}`, ...(unscoped!.params as [])).map((r) => r.detail).join(" | ");
      const scopedPlan = db.all<{ detail: string }>(`EXPLAIN QUERY PLAN ${scoped!.sql}`, ...(scoped!.params as [])).map((r) => r.detail).join(" | ");
      expect(unscopedPlan).toContain("USING INDEX ops_seq");
      expect(unscopedPlan).not.toContain("TEMP B-TREE");
      expect(scopedPlan).toContain("USING INDEX ops_account");
      expect(scopedPlan).not.toContain("TEMP B-TREE");
    } finally {
      db.close();
    }
  });

  it("re-evaluates under the write lock when a matching op changes between pre-check and db.tx (Codex review #3)", () => {
    const db = openDatabase(":memory:");
    try {
      const [a] = withAccounts(db, 1);
      const seed = (nextAt: number, state: "queued" | "running" = "queued") => {
        const id = enqueueOp(db, { accountId: a!, kind: "markRead", target: { messageIds: [] } }, 100)!;
        db.run("UPDATE ops SET state = ?, next_attempt_at = ? WHERE id = ?", state, nextAt, id);
        return id;
      };

      const mutateBeforeTx = <T>(id: string, nextState: "succeeded" | "queued", nextAt: number, run: () => T): T => {
        const origTx = db.tx.bind(db);
        let injected = false;
        db.tx = (<R>(fn: () => R): R => {
          if (!injected) {
            injected = true;
            db.run("UPDATE ops SET state = ?, next_attempt_at = ? WHERE id = ?", nextState, nextAt, id);
          }
          return origTx(fn);
        }) as typeof db.tx;
        try {
          return run();
        } finally {
          db.tx = origTx;
        }
      };

      const authId = seed(AWAITING_AUTH);
      expect(mutateBeforeTx(authId, "succeeded", 0, () => resumeAuthOps(db, a!, 500))).toEqual([]);
      expect(getOp(db, authId)?.state).toBe("succeeded");

      const homeId = seed(AWAITING_HOME);
      expect(mutateBeforeTx(homeId, "succeeded", 0, () => resumeHomeOps(db, a!, 501))).toEqual([]);
      expect(getOp(db, homeId)?.state).toBe("succeeded");

      const netId = seed(AWAITING_NETWORK);
      expect(mutateBeforeTx(netId, "succeeded", 0, () => resumeNetworkOps(db, a!, 502))).toEqual([]);
      expect(getOp(db, netId)?.state).toBe("succeeded");

      const dueId = seed(0);
      expect(mutateBeforeTx(dueId, "succeeded", 0, () => claimReadyOps(db, 503, 25))).toEqual([]);
      expect(getOp(db, dueId)?.state).toBe("succeeded");

      const runId = seed(0, "running");
      expect(mutateBeforeTx(runId, "succeeded", 0, () => recoverOps(db, 504))).toEqual({ requeued: 0, unknown: 0 });
      expect(getOp(db, runId)?.state).toBe("succeeded");
    } finally {
      db.close();
    }
  });

  it("resumes parked auth/home/network ops, claims due ops, and recovers running ops accurately", async () => {
    const db = openDatabase(":memory:");
    const store = new SqlMailStore(db);
    try {
      const [a, b] = withAccounts(db, 2);
      seedSucceededOps(db, a!, 50);

      const idAuthA = enqueueOp(db, { accountId: a!, kind: "markRead", target: { messageIds: [1] } }, 100)!;
      const idAuthB = enqueueOp(db, { accountId: b!, kind: "markRead", target: { messageIds: [2] } }, 101)!;
      const idHomeA = enqueueOp(db, { accountId: a!, kind: "send", target: { messageIds: [3] } }, 102)!;
      const idHomeB = enqueueOp(db, { accountId: b!, kind: "send", target: { messageIds: [4] } }, 103)!;
      const idNetA = enqueueOp(db, { accountId: a!, kind: "markStarred", target: { messageIds: [5] } }, 104)!;
      const idNetB = enqueueOp(db, { accountId: b!, kind: "markStarred", target: { messageIds: [6] } }, 105)!;
      const idRunSend = enqueueOp(db, { accountId: a!, kind: "send", target: { messageIds: [7] } }, 106)!;
      const idRunRead = enqueueOp(db, { accountId: a!, kind: "markUnread", target: { messageIds: [8] } }, 107)!;

      // Claim all 8 so we can park 6 via the real state transitions and leave 2 running
      expect(await store.ops.claimReady(200, 20)).toHaveLength(8);
      awaitAuthOp(db, idAuthA, "401", 201);
      awaitAuthOp(db, idAuthB, "401", 201);
      awaitHomeOp(db, idHomeA, "wait home", 201);
      awaitHomeOp(db, idHomeB, "wait home", 201);
      failOp(db, idNetA, "offline", true, 201, { network: true, keepAttempt: true });
      failOp(db, idNetB, "offline", true, 201, { network: true, keepAttempt: true });

      // Recover crashed running ops: send -> unknown, markUnread -> queued
      expect(await store.ops.recover(300)).toEqual({ requeued: 1, unknown: 1 });
      expect(getOp(db, idRunSend)?.state).toBe("unknown");
      expect(getOp(db, idRunSend)?.last_error).toBe("Interrupted while sending");
      expect(getOp(db, idRunRead)?.state).toBe("queued");

      // Only the recovered running op is claimable now
      expect((await store.ops.claimReady(301, 20)).map((o) => o.id)).toEqual([idRunRead]);

      // Resume auth for account a only
      expect(await store.ops.resumeAuth(a!, 400)).toEqual([idAuthA]);
      expect(getOp(db, idAuthA)?.next_attempt_at).toBe(0);
      expect(getOp(db, idAuthB)?.next_attempt_at).toBe(AWAITING_AUTH);

      // Resume home for account a only (clears last_error), then for all (resumes b)
      expect(await store.ops.resumeHome(a!, 401)).toEqual([idHomeA]);
      expect(getOp(db, idHomeA)?.next_attempt_at).toBe(0);
      expect(getOp(db, idHomeA)?.last_error).toBeNull();
      expect(getOp(db, idHomeB)?.next_attempt_at).toBe(AWAITING_HOME);
      expect(await store.ops.resumeHome(null, 402)).toEqual([idHomeB]);
      expect(getOp(db, idHomeB)?.next_attempt_at).toBe(0);
      expect(getOp(db, idHomeB)?.last_error).toBeNull();

      // Resume network for account a, then null (resumes b)
      expect(await store.ops.resumeNetwork(a!, 403)).toEqual([idNetA]);
      expect(getOp(db, idNetA)?.next_attempt_at).toBe(0);
      expect(getOp(db, idNetB)?.next_attempt_at).toBe(AWAITING_NETWORK);
      expect(await store.ops.resumeNetwork(null, 404)).toEqual([idNetB]);
      expect(getOp(db, idNetB)?.next_attempt_at).toBe(0);

      // All 5 resumed ops are now claimed in seq order (idAuthB stays parked)
      expect((await store.ops.claimReady(500, 20)).map((o) => o.id)).toEqual([idAuthA, idHomeA, idHomeB, idNetA, idNetB]);
    } finally {
      await store.close();
    }
  });
});

describe("plan 572: idle replaceFolders and resumeResolved", () => {
  function seedSucceededOps(db: ReturnType<typeof openDatabase>, accountId: number, count: number): void {
    db.tx(() => {
      for (let i = 1; i <= count; i++) {
        db.run(
          "INSERT INTO ops (id, seq, account_id, kind, target_json, payload_json, state, attempts, next_attempt_at, created_at, updated_at) VALUES (?, ?, ?, 'markRead', '{}', 'null', 'succeeded', 1, 0, ?, ?)",
          `p572-done-${accountId}-${i}`,
          i,
          accountId,
          i,
          i,
        );
      }
    });
    db.exec("ANALYZE");
  }

  it("replaceFolders with 50 unchanged folders and empty rebuild executes 0 BEGIN IMMEDIATE, 0 search_dirty, 0 InstantSearch.notify(), 0 onCommitted, and 10 BEGIN DEFERRED across 10 idle passes", async () => {
    const db = openDatabase(":memory:");
    const store = new SqlMailStore(db, { instantSearch: true });
    try {
      const [, imapId] = withAccounts(db, 2);
      const folders = Array.from({ length: 50 }, (_, i) => ({
        key: `Folder${i}`,
        path: i % 5 === 0 ? ["Parent", `Folder ${i}`] : [`Folder ${i}`],
        selectable: i % 7 !== 0,
        ...(i === 1 ? { except: [3, 1] } : {}),
        ...(i === 2 ? { aliases: [{ mailbox: "OldFolder2", uidvalidity: 9 }] } : {}),
      }));
      expect(replaceFolders(db, imapId!, folders)).toEqual({ changed: true, touched: [] });

      let beginImmediate = 0;
      let beginDeferred = 0;
      let searchDirtyChecks = 0;
      let bodyCaptureChecks = 0;
      let instantNotifies = 0;
      let committedFires = 0;

      const conn = (db as unknown as { conn: { exec(sql: string): void } }).conn;
      const origExec = conn.exec.bind(conn);
      conn.exec = (sql: string) => {
        if (sql === "BEGIN IMMEDIATE") beginImmediate++;
        if (sql === "BEGIN DEFERRED") beginDeferred++;
        return origExec(sql);
      };
      const origGet = db.get.bind(db);
      db.get = ((sql: string, ...params: unknown[]) => {
        if (sql.includes("search_dirty")) searchDirtyChecks++;
        if (sql.includes("body_captures")) bodyCaptureChecks++;
        return origGet(sql, ...(params as []));
      }) as typeof db.get;
      const notifySpy = vi.spyOn(store.instant!, "notify").mockImplementation(() => {
        instantNotifies++;
      });
      db.onCommitted(() => {
        committedFires++;
      });

      for (let i = 0; i < 10; i++) {
        expect(replaceFolders(db, imapId!, folders)).toEqual({ changed: false, touched: [] });
      }
      expect({ beginImmediate, beginDeferred, searchDirtyChecks, bodyCaptureChecks, instantNotifies, committedFires }).toEqual({
        beginImmediate: 0,
        beginDeferred: 10,
        searchDirtyChecks: 0,
        bodyCaptureChecks: 0,
        instantNotifies: 0,
        committedFires: 0,
      });

      // Duplicate keys follow first-wins parity: a trailing duplicate with different fields still yields 0 writes
      beginImmediate = 0;
      beginDeferred = 0;
      const withDup = [...folders, { key: "Folder0", path: ["Shadowed"], selectable: false }];
      expect(replaceFolders(db, imapId!, withDup)).toEqual({ changed: false, touched: [] });
      expect({ beginImmediate, beginDeferred }).toEqual({ beginImmediate: 0, beginDeferred: 1 });

      notifySpy.mockRestore();
      conn.exec = origExec;
      db.get = origGet;
    } finally {
      await store.close();
    }
  });

  it("replaceFolders on a rename reads folders table once when dataVersion is unchanged, and re-reads cleanly when another WAL connection commits between readTx and tx", () => {
    const db = testDb();
    try {
      const [, imapId] = withAccounts(db, 2);
      const folders = Array.from({ length: 50 }, (_, i) => ({ key: `F${i}`, path: [`Folder ${i}`], selectable: true }));
      replaceFolders(db, imapId!, folders);

      let folderSelects = 0;
      let aliasSelects = 0;
      let beginDeferred = 0;
      let beginImmediate = 0;
      const conn = (db as unknown as { conn: { exec(sql: string): void } }).conn;
      const origExec = conn.exec.bind(conn);
      conn.exec = (sql: string) => {
        if (sql === "BEGIN DEFERRED") beginDeferred++;
        if (sql === "BEGIN IMMEDIATE") beginImmediate++;
        return origExec(sql);
      };
      const origAll = db.all.bind(db);
      db.all = ((sql: string, ...params: unknown[]) => {
        if (sql.includes("FROM folders WHERE account_id")) folderSelects++;
        if (sql.includes("FROM folder_aliases WHERE account_id")) aliasSelects++;
        return origAll(sql, ...(params as []));
      }) as typeof db.all;

      // Rename one folder without external contention: readTx snapshot is reused (1 table read, not 2)
      const renamed1 = folders.map((f, i) => (i === 0 ? { ...f, path: ["Renamed 0"] } : f));
      expect(replaceFolders(db, imapId!, renamed1)).toEqual({ changed: true, touched: [] });
      expect({ folderSelects, aliasSelects, beginDeferred, beginImmediate }).toEqual({
        folderSelects: 1,
        aliasSelects: 1,
        beginDeferred: 1,
        beginImmediate: 1,
      });
      expect(listFolders(db).find((f) => f.key === "F0")?.path).toEqual(["Renamed 0"]);

      // External WAL commit between readTx and db.tx changes dataVersion: must re-read under write lock
      if (sqliteDriver().id === "node-sqlite") {
        const other = openDatabase(db.path);
        try {
          folderSelects = 0;
          aliasSelects = 0;
          const origTx = db.tx.bind(db);
          let injected = false;
          db.tx = (<R>(fn: () => R): R => {
            if (!injected) {
              injected = true;
              // External writer adds an extra folder and alters F1 between our readTx and BEGIN IMMEDIATE
              other.tx(() => {
                other.run("INSERT INTO folders (account_id, key, path_json, selectable, position) VALUES (?, ?, ?, 1, 999)", imapId!, "External", JSON.stringify(["External"]));
                other.run("UPDATE folders SET path_json = ? WHERE account_id = ? AND key = ?", JSON.stringify(["External F1"]), imapId!, "F1");
              });
            }
            return origTx(fn);
          }) as typeof db.tx;

          const renamed2 = renamed1.map((f, i) => (i === 0 ? { ...f, path: ["Renamed 0 v2"] } : f));
          try {
            expect(replaceFolders(db, imapId!, renamed2)).toEqual({ changed: true, touched: [] });
          } finally {
            db.tx = origTx;
          }
          expect(injected).toBe(true);
          // Re-read under write lock because dataVersion bumped
          expect({ folderSelects, aliasSelects }).toEqual({ folderSelects: 2, aliasSelects: 2 });
          const after = listFolders(db);
          expect(after.find((f) => f.key === "External")).toBeUndefined();
          expect(after.find((f) => f.key === "F1")?.path).toEqual(["Folder 1"]);
          expect(after.find((f) => f.key === "F0")?.path).toEqual(["Renamed 0 v2"]);

          // If external writer already applied the exact target list between readTx and db.tx, re-read sees no diff
          folderSelects = 0;
          injected = false;
          const renamed3 = renamed2.map((f, i) => (i === 0 ? { ...f, path: ["Renamed 0 v3"] } : f));
          db.tx = (<R>(fn: () => R): R => {
            if (!injected) {
              injected = true;
              other.tx(() => {
                other.run("UPDATE folders SET path_json = ? WHERE account_id = ? AND key = ?", JSON.stringify(["Renamed 0 v3"]), imapId!, "F0");
              });
            }
            return origTx(fn);
          }) as typeof db.tx;
          try {
            expect(replaceFolders(db, imapId!, renamed3)).toEqual({ changed: false, touched: [] });
          } finally {
            db.tx = origTx;
          }
          expect(folderSelects).toBe(2);
          expect(listFolders(db).find((f) => f.key === "F0")?.path).toEqual(["Renamed 0 v3"]);

          // External WAL commit *inside* readTx (after SELECT folders, before dataVersion()) pins the pre-commit
          // snapshot and triggers a locked re-read in db.tx() (Codex review #6).
          folderSelects = 0;
          aliasSelects = 0;
          let injectedMidRead = false;
          const origDataVersion = db.dataVersion.bind(db);
          db.dataVersion = () => {
            if (!injectedMidRead && db.inTransaction) {
              injectedMidRead = true;
              other.tx(() => {
                other.run("INSERT INTO folders (account_id, key, path_json, selectable, position) VALUES (?, ?, ?, 1, 1000)", imapId!, "MidRead", JSON.stringify(["MidRead"]));
              });
            }
            return origDataVersion();
          };
          const renamed4 = renamed3.map((f, i) => (i === 0 ? { ...f, path: ["Renamed 0 v4"] } : f));
          try {
            expect(replaceFolders(db, imapId!, renamed4)).toEqual({ changed: true, touched: [] });
          } finally {
            db.dataVersion = origDataVersion;
          }
          expect(injectedMidRead).toBe(true);
          expect({ folderSelects, aliasSelects }).toEqual({ folderSelects: 2, aliasSelects: 2 });
          const afterMidRead = listFolders(db);
          expect(afterMidRead.find((f) => f.key === "MidRead")).toBeUndefined();
          expect(afterMidRead.find((f) => f.key === "F0")?.path).toEqual(["Renamed 0 v4"]);
        } finally {
          other.close();
        }
      }

      conn.exec = origExec;
      db.all = origAll;
    } finally {
      // testDb cleans up in afterEach
    }
  });

  it("replaceFolders skips readTx when rebuild is non-empty or when nested inside an outer db.tx()", () => {
    const db = openDatabase(":memory:");
    try {
      const [, imapId] = withAccounts(db, 2);
      const folders = [{ key: "Work", path: ["Work"], selectable: true }];
      replaceFolders(db, imapId!, folders);
      const { inserted } = ingestMessages(db, [msg({ accountId: imapId!, locations: [{ mailbox: "Work", uidvalidity: 1, uid: 1, flags: [] }] })]);
      expect(inserted).toHaveLength(1);

      let beginDeferred = 0;
      let beginImmediate = 0;
      const readTxSpy = vi.spyOn(db, "readTx");
      const conn = (db as unknown as { conn: { exec(sql: string): void } }).conn;
      const origExec = conn.exec.bind(conn);
      conn.exec = (sql: string) => {
        if (sql === "BEGIN DEFERRED") beginDeferred++;
        if (sql === "BEGIN IMMEDIATE") beginImmediate++;
        return origExec(sql);
      };

      // Non-empty rebuild with unchanged folder list: skips readTx and queues folder_rebuilds
      expect(replaceFolders(db, imapId!, folders, [], ["Work"])).toEqual({ changed: false, touched: [] });
      expect({ beginDeferred, beginImmediate }).toEqual({ beginDeferred: 0, beginImmediate: 1 });
      expect(readTxSpy).toHaveBeenCalledTimes(0);
      expect(db.get("SELECT 1 FROM folder_rebuilds WHERE account_id = ? AND key = 'Work'", imapId!)).toBeTruthy();

      // Nested inside outer db.tx(): skips readTx directly (spy catches inline nested readTx too, Codex review #7)
      beginDeferred = 0;
      beginImmediate = 0;
      readTxSpy.mockClear();
      const nested = db.tx(() => {
        const unchanged = replaceFolders(db, imapId!, folders);
        const updated = replaceFolders(db, imapId!, [{ key: "Work", path: ["Work Renamed"], selectable: true }]);
        return { unchanged, updated };
      });
      expect(nested).toEqual({ unchanged: { changed: false, touched: [] }, updated: { changed: true, touched: [] } });
      expect({ beginDeferred, beginImmediate }).toEqual({ beginDeferred: 0, beginImmediate: 1 });
      expect(readTxSpy).toHaveBeenCalledTimes(0);
      expect(listFolders(db).find((f) => f.key === "Work")?.path).toEqual(["Work Renamed"]);

      // Shadowed duplicate with aliases does not queue a rebuild job that would clear carried rows (Codex review #3)
      db.run("DELETE FROM folder_rebuilds WHERE account_id = ?", imapId!);
      expect(
        replaceFolders(
          db,
          imapId!,
          [
            { key: "Carried", path: ["Carried"], selectable: true },
            { key: "Carried", path: ["Carried"], selectable: true, aliases: [{ mailbox: "Old", uidvalidity: 1 }] },
          ],
          ["Carried"],
          ["Carried"],
        ),
      ).toEqual({ changed: true, touched: [] });
      expect(db.get("SELECT 1 FROM folder_rebuilds WHERE account_id = ? AND key = 'Carried'", imapId!)).toBeUndefined();

      readTxSpy.mockRestore();
      conn.exec = origExec;
    } finally {
      db.close();
    }
  });

  it("replaceFolders preserves an existing PRAGMA query_only = ON and still refuses writes (Codex review #1)", () => {
    const db = openDatabase(":memory:");
    try {
      const [, imapId] = withAccounts(db, 2);
      const folders = [{ key: "Work", path: ["Work"], selectable: true }];
      replaceFolders(db, imapId!, folders);

      db.exec("PRAGMA query_only = ON");
      // Unchanged list returns cleanly and preserves query_only = ON
      expect(replaceFolders(db, imapId!, folders)).toEqual({ changed: false, touched: [] });
      expect(db.get<{ query_only: number }>("PRAGMA query_only")?.query_only).toBe(1);

      // Changed list must still reject the write and keep query_only = ON
      expect(() => replaceFolders(db, imapId!, [...folders, { key: "Added", path: ["Added"], selectable: true }])).toThrow();
      expect(db.get<{ query_only: number }>("PRAGMA query_only")?.query_only).toBe(1);
      expect(listFolders(db).map((f) => f.key)).toEqual(["Work"]);
    } finally {
      db.close();
    }
  });

  it("SqlImapLocations.resumeResolved opens 0 BEGIN IMMEDIATE when idle or still held, uses ops_ready index, and resumes once resolved", async () => {
    const db = openDatabase(":memory:");
    const store = new SqlMailStore(db, { instantSearch: true });
    try {
      const [acctA, acctB] = withAccounts(db, 2);
      seedSucceededOps(db, acctB!, 500);
      const { inserted: [mHeld, mUnlocated, mOtherAcct] } = ingestMessages(db, [
        msg({ accountId: acctB!, locations: [{ mailbox: "INBOX", uidvalidity: 1, uid: 10, flags: [] }] }),
        msg({ accountId: acctB!, locations: [] }),
        msg({ accountId: acctA!, locations: [{ mailbox: "INBOX", uidvalidity: 1, uid: 20, flags: [] }] }),
      ]);

      let beginImmediate = 0;
      let searchDirtyChecks = 0;
      let bodyCaptureChecks = 0;
      let instantNotifies = 0;
      const captured: { sql: string; params: unknown[] }[] = [];

      const conn = (db as unknown as { conn: { exec(sql: string): void } }).conn;
      const origExec = conn.exec.bind(conn);
      conn.exec = (sql: string) => {
        if (sql === "BEGIN IMMEDIATE") beginImmediate++;
        return origExec(sql);
      };
      let recording = false;
      const origGet = db.get.bind(db);
      db.get = ((sql: string, ...params: unknown[]) => {
        if (sql.includes("search_dirty")) searchDirtyChecks++;
        if (sql.includes("body_captures")) bodyCaptureChecks++;
        if (recording && sql.includes("FROM ops")) captured.push({ sql, params });
        return origGet(sql, ...(params as []));
      }) as typeof db.get;
      const origRun = db.run.bind(db);
      db.run = ((sql: string, ...params: unknown[]) => {
        if (recording && sql.includes("UPDATE ops")) captured.push({ sql, params });
        return origRun(sql, ...(params as []));
      }) as typeof db.run;
      const runResume = async () => {
        recording = true;
        try {
          await locationsB.resumeResolved();
        } finally {
          recording = false;
        }
      };
      const notifySpy = vi.spyOn(store.instant!, "notify").mockImplementation(() => {
        instantNotifies++;
      });

      const reset = () => {
        beginImmediate = 0;
        searchDirtyChecks = 0;
        bodyCaptureChecks = 0;
        instantNotifies = 0;
      };
      const counts = () => ({ beginImmediate, searchDirtyChecks, bodyCaptureChecks, instantNotifies });
      const zero = { beginImmediate: 0, searchDirtyChecks: 0, bodyCaptureChecks: 0, instantNotifies: 0 };

      const locationsB = store.providerStore(acctB!).locations;

      // 1. Idle with 500 succeeded ops: 0 write txns, 0 commit hooks, 0 InstantSearch.notify()
      reset();
      await runResume();
      expect(counts()).toEqual(zero);

      // 2. Unresolvable parked ops (held message, unlocated message, targetless op, other-account resolvable op): still 0 write txns
      const opHeld = enqueueOp(db, { accountId: acctB!, kind: "markRead", target: { messageIds: [mHeld!] } }, 1000)!;
      const opUnlocated = enqueueOp(db, { accountId: acctB!, kind: "markRead", target: { messageIds: [mUnlocated!] } }, 1001)!;
      const opEmpty = enqueueOp(db, { accountId: acctB!, kind: "markRead", target: { messageIds: [] } }, 1002)!;
      const opOtherAcct = enqueueOp(db, { accountId: acctA!, kind: "markRead", target: { messageIds: [mOtherAcct!] } }, 1003)!;
      origRun("UPDATE ops SET next_attempt_at = ? WHERE id IN (?, ?, ?, ?)", AWAITING_IDENTITY, opHeld, opUnlocated, opEmpty, opOtherAcct);
      origRun("INSERT INTO imap_identity_holds (message_id, account_id, owner) VALUES (?, ?, NULL)", mHeld!, acctB!);

      reset();
      await runResume();
      expect(counts()).toEqual(zero);
      expect(getOp(db, opHeld)?.next_attempt_at).toBe(AWAITING_IDENTITY);
      expect(getOp(db, opUnlocated)?.next_attempt_at).toBe(AWAITING_IDENTITY);
      expect(getOp(db, opEmpty)?.next_attempt_at).toBe(AWAITING_IDENTITY);
      expect(getOp(db, opOtherAcct)?.next_attempt_at).toBe(AWAITING_IDENTITY);

      // 3. Re-evaluating under the write lock: if a hold is re-inserted between pre-check and db.tx(), do not resume
      origRun("DELETE FROM imap_identity_holds WHERE message_id = ?", mHeld!);
      const origTx = db.tx.bind(db);
      let injectedHold = false;
      db.tx = (<R>(fn: () => R): R => {
        if (!injectedHold) {
          injectedHold = true;
          origRun("INSERT INTO imap_identity_holds (message_id, account_id, owner) VALUES (?, ?, NULL)", mHeld!, acctB!);
        }
        return origTx(fn);
      }) as typeof db.tx;
      try {
        await runResume();
      } finally {
        db.tx = origTx;
      }
      expect(injectedHold).toBe(true);
      expect(getOp(db, opHeld)?.next_attempt_at).toBe(AWAITING_IDENTITY);

      // 4. Hold cleared + location exists: resumes opHeld only, leaving opUnlocated, opEmpty, and opOtherAcct parked
      origRun("DELETE FROM imap_identity_holds WHERE message_id = ?", mHeld!);
      reset();
      await runResume();
      expect(beginImmediate).toBe(1);
      expect(getOp(db, opHeld)?.next_attempt_at).toBe(0);
      expect(getOp(db, opUnlocated)?.next_attempt_at).toBe(AWAITING_IDENTITY);
      expect(getOp(db, opEmpty)?.next_attempt_at).toBe(AWAITING_IDENTITY);
      expect(getOp(db, opOtherAcct)?.next_attempt_at).toBe(AWAITING_IDENTITY);

      // 5. EXPLAIN QUERY PLAN for both pre-check SELECT and active UPDATE confirms ops_ready (never SCAN ops)
      db.get = origGet;
      db.run = origRun;
      conn.exec = origExec;
      notifySpy.mockRestore();

      expect(captured.some((q) => q.sql.includes("SELECT 1 FROM ops"))).toBe(true);
      expect(captured.some((q) => q.sql.includes("UPDATE ops"))).toBe(true);
      for (const { sql, params } of captured) {
        const plan = db.all<{ detail: string }>(`EXPLAIN QUERY PLAN ${sql}`, ...(params as [])).map((r) => r.detail).join(" | ");
        expect(plan, `Query plan for: ${sql}`).toMatch(/SEARCH ops USING (?:COVERING )?INDEX ops_ready\b/);
        expect(plan, `Query plan for: ${sql}`).not.toContain("SCAN ops");
        expect(plan, `Query plan for: ${sql}`).not.toContain("ops_account");
      }
    } finally {
      await store.close();
    }
  });
});
