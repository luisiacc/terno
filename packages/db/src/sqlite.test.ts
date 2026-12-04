import { expect, it, vi } from "vitest";
import type { SqliteDriver } from "./connection";
import { nodeSqliteDriver } from "./node-driver";
import { Db, IDLE_CACHE_RELEASE_MS } from "./sqlite";

it("finalizes statements evicted from the LRU and every cached one on close", () => {
  const db = new Db(nodeSqliteDriver, ":memory:", { statementCacheSize: 2 });
  const first = db.prepare("SELECT 1 AS v");
  db.prepare("SELECT 2 AS v");
  expect(first.get()).toEqual({ v: 1 });
  db.prepare("SELECT 3 AS v");
  expect(() => first.get()).toThrow(/finalize/);
  // a fresh prepare of the evicted SQL gets a live statement
  expect(db.get("SELECT 1 AS v")).toEqual({ v: 1 });
  const cached = db.prepare("SELECT 3 AS v");
  db.close();
  expect(() => cached.get()).toThrow(/finalize/);
});

it("applies the driver's pragmas: WAL and fsync settings for files, none of them in memory", () => {
  const opened: { readonly: boolean; memory: boolean }[] = [];
  const spy: SqliteDriver = { ...nodeSqliteDriver, pragmas: (o) => (opened.push(o), nodeSqliteDriver.pragmas(o)) };
  new Db(spy, ":memory:").close();
  expect(opened).toEqual([{ readonly: false, memory: true }]);
  expect(nodeSqliteDriver.pragmas({ readonly: false, memory: false })).toEqual([
    // a file another process just left waits for it rather than failing, whatever comes next
    "busy_timeout = 2000",
    // plan 69: before WAL writes the header, or a new file never gives pages back
    "auto_vacuum = INCREMENTAL",
    "journal_mode = WAL",
    "temp_store = MEMORY",
    "cache_size = -65536",
    "mmap_size = 268435456",
    "foreign_keys = ON",
    "synchronous = NORMAL",
    "checkpoint_fullfsync = ON",
    "journal_size_limit = 67108864",
  ]);
  expect(nodeSqliteDriver.pragmas({ readonly: true, memory: false })).not.toContain("journal_mode = WAL");
});

it("plan 338: the page cache goes back once the connection rests a period; never while used, never on a driver without it, never after close", () => {
  vi.useFakeTimers();
  try {
    const run: string[] = [];
    const counting = (driver: SqliteDriver): SqliteDriver => ({
      ...driver,
      open(path, options) {
        const conn = driver.open(path, options);
        return new Proxy(conn, { get: (target, key) => key === "exec" ? (sql: string) => (run.push(sql), target.exec(sql)) : Reflect.get(target, key, target) });
      },
    });
    const shrinks = () => run.filter((sql) => sql === "PRAGMA shrink_memory").length;
    const db = new Db(counting(nodeSqliteDriver), ":memory:");
    db.exec("CREATE TABLE t (v)");
    db.run("INSERT INTO t VALUES (1)");
    // used through every period: no release
    for (let i = 0; i < 4; i++) { vi.advanceTimersByTime(IDLE_CACHE_RELEASE_MS - 1); db.get("SELECT v FROM t"); }
    expect(shrinks()).toBe(0);
    // a period of rest after the last use: one release, then nothing armed
    vi.advanceTimersByTime(IDLE_CACHE_RELEASE_MS - 1);
    expect(shrinks()).toBe(0);
    vi.advanceTimersByTime(1);
    expect(shrinks()).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
    // a use every 40 s (the sync's tick) still leaves 30 s of rest between: released in each gap (Codex review)
    for (let i = 0; i < 3; i++) { db.get("SELECT v FROM t"); vi.advanceTimersByTime(40_000); }
    expect(shrinks()).toBe(4);
    // an in-memory database keeps every row (its pages are never purgeable)
    expect(db.all("SELECT v FROM t")).toEqual([{ v: 1 }]);
    vi.advanceTimersByTime(IDLE_CACHE_RELEASE_MS * 2);
    expect(shrinks()).toBe(5);
    db.get("SELECT 1");
    db.close();
    expect(vi.getTimerCount()).toBe(0);
    // a transaction held open across the period (BEGIN … COMMIT by hand): not released inside it, released after
    const held = new Db(counting(nodeSqliteDriver), ":memory:");
    held.exec("CREATE TABLE u (v)");
    held.exec("BEGIN");
    held.run("INSERT INTO u VALUES (1)");
    vi.advanceTimersByTime(IDLE_CACHE_RELEASE_MS * 3);
    expect(shrinks()).toBe(5);
    held.exec("COMMIT");
    vi.advanceTimersByTime(IDLE_CACHE_RELEASE_MS * 2);
    expect(shrinks()).toBe(6);
    expect(held.all("SELECT v FROM u")).toEqual([{ v: 1 }]);
    held.close();
    // a driver without the feature (wasm on OPFS) never arms it
    const web = new Db(counting({ ...nodeSqliteDriver, features: { ...nodeSqliteDriver.features, releaseIdleCache: false } }), ":memory:");
    web.get("SELECT 1");
    expect(vi.getTimerCount()).toBe(0);
    web.close();
    expect(shrinks()).toBe(6);
  } finally {
    vi.useRealTimers();
  }
});
