import { describe, expect, it } from "vitest";
import { sqliteDriver } from "./index";
import { ingestMessages } from "./ingest";
import { enqueueOp } from "./repos";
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
