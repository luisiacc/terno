import { DRIVER_CASES, runDriverConformance } from "@terno/db/conformance";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync, type StatementSync } from "node:sqlite";
import { afterAll, expect, it } from "vitest";
import { jsiSqliteDriver, type NativeSqlite } from "./sqlite-driver";

/** The native module's handle contract over node:sqlite: the driver's JS is checked here, the C++ on a device. */
function fakeNative(): NativeSqlite {
  let next = 1;
  const dbs = new Map<number, DatabaseSync>();
  const stmts = new Map<number, StatementSync>();
  const stmt = (h: number) => {
    const s = stmts.get(h);
    if (!s) throw new Error("statement used after finalize()");
    return s;
  };
  const db = (h: number) => {
    const d = dbs.get(h);
    if (!d) throw new Error("database is not open");
    return d;
  };
  const owner = new Map<number, number>();
  return {
    open: (path, readOnly) => (dbs.set(next, new DatabaseSync(path, { readOnly, enableForeignKeyConstraints: true })), next++),
    close: (h) => {
      dbs.get(h)?.close();
      dbs.delete(h);
      for (const [s, d] of owner) if (d === h) stmts.delete(s);
    },
    exec: (h, sql) => db(h).exec(sql),
    inTransaction: (h) => db(h).isTransaction,
    isOpen: (h) => dbs.has(h),
    prepare: (h, sql) => (stmts.set(next, db(h).prepare(sql)), owner.set(next, h), next++),
    all: (h, params) => stmt(h).all(...(params as never[])) as never,
    get: (h, params) => {
      // the module checks reset after a first row; node:sqlite can't say, so a RETURNING statement runs to its end
      const s = stmt(h);
      const row = /\bRETURNING\b/i.test(s.sourceSQL) ? s.all(...(params as never[]))[0] : s.get(...(params as never[]));
      return (row === undefined ? [] : [row]) as never;
    },
    run: (h, params) => {
      const r = stmt(h).run(...(params as never[]));
      return { changes: Number(r.changes), lastInsertRowid: Number(r.lastInsertRowid) };
    },
    finalize: (h) => void stmts.delete(h),
    // the arity the driver passes is the one SQLite gets (node:sqlite reads it from the function's length)
    createFunction: (h, name, arity, deterministic, fn) => {
      const call = (...args: unknown[]) => (fn as unknown as (a: unknown[]) => never)(args);
      Object.defineProperty(call, "length", { value: arity });
      db(h).function(name, { deterministic }, call);
    },
    cacheStatus: () => [3, 1, 4096],
  };
}

const dir = mkdtempSync(join(tmpdir(), "terno-jsi-driver-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

it("plan 376: the driver over the module's handles passes the driver contract", () => {
  // node:sqlite is under the fake, so it's held to node:sqlite's cases; the module's own run on the device (dev/sqlite)
  const results = runDriverConformance({ ...jsiSqliteDriver(fakeNative()), id: "node-sqlite" }, (name) => join(dir, name));
  expect(results.filter((r) => !r.ok)).toEqual([]);
  expect(results).toHaveLength(DRIVER_CASES.length);
});

it("plan 376: a phone's pragmas: WAL in files with no mmap and a smaller cache; none of the file ones in memory", () => {
  const driver = jsiSqliteDriver(fakeNative());
  const file = driver.pragmas({ readonly: false, memory: false });
  expect(file.slice(0, 2)).toEqual(["auto_vacuum = INCREMENTAL", "journal_mode = WAL"]);
  expect(file).toContain("cache_size = -16384");
  expect(file.some((p) => p.startsWith("mmap_size"))).toBe(false);
  expect(driver.pragmas({ readonly: false, memory: true })).toEqual(["temp_store = MEMORY", "cache_size = -16384", "foreign_keys = ON"]);
  expect(driver.features).toMatchObject({ externalReaders: false, checkpointWorker: false, mmap: false, compactOnOpen: false, releaseIdleCache: true });
});

it("plan 376: a function is registered with its own arity, so a call with the wrong count of arguments fails to prepare", () => {
  const c = jsiSqliteDriver(fakeNative()).open(":memory:", { readonly: false });
  c.function("two", {}, (a, b) => `${String(a)}${String(b)}`);
  expect(c.prepare("SELECT two(1, 2) AS v").get()).toEqual({ v: "12" });
  expect(() => c.prepare("SELECT two(1)")).toThrow(/wrong number of arguments/);
  c.close();
});

it("plan 376: cache counters come from the module, and finalize twice is harmless", () => {
  const c = jsiSqliteDriver(fakeNative()).open(":memory:", { readonly: false });
  expect(c.cacheStatus?.()).toEqual({ hit: 3, miss: 1, usedBytes: 4096 });
  const s = c.prepare("SELECT 1");
  s.finalize();
  s.finalize();
  c.close();
});
