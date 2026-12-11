import type { Row, SqliteConnection, SqliteDriver } from "./connection";
import { SCHEMA_VERSION } from "./migrations";
import { openDatabaseWith } from "./portable";

/**
 * Plan 376 §2: what every `SqliteDriver` must do, with no Node and no test framework, so the same cases run under
 * vitest (node:sqlite, SQLite-WASM) and inside the phone app on its native module. `path(name)` gives a fresh file
 * path the driver can create; each case cleans up after itself by closing what it opened.
 */
export interface DriverCase {
  name: string;
  /** why this driver is excused (behaviour the store doesn't rely on, which a shipped driver lacks); undefined runs it */
  skip?(driver: SqliteDriver): string | undefined;
  run(driver: SqliteDriver, path: (name: string) => string): void;
}

export interface DriverResult {
  name: string;
  ok: boolean;
  skipped?: string;
  error?: string;
}

const wasm = (driver: SqliteDriver) => driver.id === "wasm-memory" || driver.id === "wasm-opfs";

class Failed extends Error {}

function check(ok: boolean, what: string): asserts ok {
  if (!ok) throw new Failed(what);
}

function same(actual: unknown, expected: unknown, what: string): void {
  check(Object.is(actual, expected), `${what}: expected ${show(expected)}, got ${show(actual)}`);
}

function show(v: unknown): string {
  if (typeof v === "bigint") return `${v}n`;
  if (v instanceof Uint8Array) return `Uint8Array[${Array.from(v).join(",")}]`;
  return JSON.stringify(v) ?? String(v);
}

function throws(work: () => unknown, what: string): unknown {
  try {
    work();
  } catch (error) {
    return error;
  }
  throw new Failed(`${what}: expected an error`);
}

function bytes(v: unknown, expected: number[], what: string): void {
  check(v instanceof Uint8Array, `${what}: expected a Uint8Array, got ${show(v)}`);
  same(show(v), show(Uint8Array.from(expected)), what);
}

/** node:sqlite says errcode, SQLite-WASM resultCode (open-errors.ts reads both) */
function code(error: unknown): number | null {
  const o = error as { errcode?: unknown; resultCode?: unknown };
  return typeof o?.errcode === "number" ? o.errcode : typeof o?.resultCode === "number" ? o.resultCode : null;
}

function memory(driver: SqliteDriver, work: (c: SqliteConnection) => void): void {
  const c = driver.open(":memory:", { readonly: false });
  try {
    work(c);
  } finally {
    c.close();
  }
}

export const DRIVER_CASES: DriverCase[] = [
  {
    name: "binds and reads back every SqlValue",
    run(driver) {
      memory(driver, (c) => {
        c.exec("CREATE TABLE v (k TEXT, x)");
        const insert = c.prepare("INSERT INTO v VALUES (?, ?)");
        const big = 2n ** 60n + 7n;
        const view = Uint8Array.from([9, 1, 2, 3, 9]).subarray(1, 4);
        insert.run("null", null);
        insert.run("int", 42);
        insert.run("negative", -9007199254740991);
        insert.run("real", 1.5);
        insert.run("bigint", big);
        insert.run("small bigint", 5n);
        insert.run("text", "Grüße, 東京 👋");
        insert.run("empty", "");
        insert.run("blob", view);
        insert.finalize();
        // node:sqlite reads no integer past 2^53 (it throws) and binds numbers as REALs, so neither is in the contract
        const read = c.prepare("SELECT x, typeof(x) AS t FROM v WHERE k = ?");
        const at = (k: string): Row => read.get(k)!;
        same(at("null").x, null, "null");
        same(at("int").x, 42, "an integer");
        same(at("negative").x, -9007199254740991, "the smallest safe integer");
        same(at("real").x, 1.5, "a real");
        const stored = c.prepare("SELECT CAST(x AS TEXT) AS s, typeof(x) AS t FROM v WHERE k = 'bigint'").get()!;
        same(stored.s, String(big), "a BigInt past 2^53 is stored exactly");
        same(stored.t, "integer", "a BigInt is stored as an integer");
        same(at("small bigint").x, 5, "a small BigInt comes back as a number");
        same(at("text").x, "Grüße, 東京 👋", "unicode text");
        same(at("empty").x, "", "an empty string");
        bytes(at("blob").x, [1, 2, 3], "a blob from a view into a larger buffer");
        same(at("blob").t, "blob", "a blob's type");
        read.finalize();
      });
    },
  },
  {
    name: "rows are objects by column name, in order; get is undefined past the end",
    run(driver) {
      memory(driver, (c) => {
        const rows = c.prepare("SELECT 1 AS a, 'two' AS b UNION ALL SELECT 3, 'four'").all();
        same(rows.length, 2, "rows");
        same(Object.keys(rows[0]!).join(","), "a,b", "column order");
        same(rows[1]!.b, "four", "the second row");
        same(c.prepare("SELECT 1 WHERE 0").get(), undefined, "get with no row");
        same(c.prepare("SELECT 1 WHERE 0").all().length, 0, "all with no row");
      });
    },
  },
  {
    name: "a statement runs again with new parameters and none of the old ones",
    run(driver) {
      memory(driver, (c) => {
        const s = c.prepare("SELECT ?1 AS a, ?2 AS b");
        same(s.get(1, 2)!.b, 2, "first run");
        const again = s.get(3)!;
        same(again.a, 3, "second run");
        same(again.b, null, "an unbound parameter is null, not the last run's");
        s.finalize();
      });
    },
  },
  {
    name: "run says what changed",
    run(driver) {
      memory(driver, (c) => {
        c.exec("CREATE TABLE t (id INTEGER PRIMARY KEY, v)");
        const ins = c.prepare("INSERT INTO t (v) VALUES (?)");
        same(ins.run("a").lastInsertRowid, 1, "first rowid");
        const r = ins.run("b");
        same(r.changes, 1, "changes");
        same(r.lastInsertRowid, 2, "second rowid");
        same(c.prepare("UPDATE t SET v = 'c'").run().changes, 2, "an update's changes");
      });
    },
  },
  {
    name: "errors carry SQLite's result code and leave the statement usable",
    run(driver) {
      memory(driver, (c) => {
        c.exec("CREATE TABLE u (k TEXT UNIQUE)");
        const ins = c.prepare("INSERT INTO u VALUES (?)");
        ins.run("a");
        const e = throws(() => ins.run("a"), "a duplicate");
        same(code(e), 2067, "SQLITE_CONSTRAINT_UNIQUE");
        check(e instanceof Error && /UNIQUE/.test(e.message), "the message names the constraint");
        same(ins.run("b").changes, 1, "the statement after its error");
        same((code(throws(() => c.exec("SELECT * FROM missing"), "a missing table")) ?? 0) & 0xff, 1, "SQLITE_ERROR");
        throws(() => c.prepare("SELEC 1"), "a syntax error at prepare");
      });
    },
  },
  {
    name: "inTransaction follows BEGIN, SAVEPOINT and ROLLBACK TO",
    run(driver) {
      memory(driver, (c) => {
        c.exec("CREATE TABLE t (v)");
        same(c.inTransaction, false, "at rest");
        c.exec("BEGIN");
        same(c.inTransaction, true, "after BEGIN");
        c.exec("INSERT INTO t VALUES (1); SAVEPOINT a; INSERT INTO t VALUES (2)");
        c.exec("ROLLBACK TO a; RELEASE a");
        same(c.inTransaction, true, "after the savepoint");
        c.exec("COMMIT");
        same(c.inTransaction, false, "after COMMIT");
        same(c.prepare("SELECT group_concat(v) AS v FROM t").get()!.v, "1", "the savepoint's write rolled back");
        c.exec("SAVEPOINT outer_one");
        same(c.inTransaction, true, "a savepoint outside a transaction opens one");
        c.exec("ROLLBACK");
        same(c.inTransaction, false, "after ROLLBACK");
      });
    },
  },
  {
    name: "JS functions take and return every SqlValue, and a thrown error comes through",
    run(driver) {
      memory(driver, (c) => {
        c.function("join2", { deterministic: true }, (a, b) => `${String(a)}|${String(b)}`);
        same(c.prepare("SELECT join2('x', 2) AS v").get()!.v, "x|2", "two arguments");
        c.function("echo", {}, (v) => v);
        const echo = c.prepare("SELECT echo(?) AS v");
        same(echo.get(null)!.v, null, "null through a function");
        same(echo.get(7)!.v, 7, "an integer through a function");
        same(echo.get(2.25)!.v, 2.25, "a real through a function");
        same(echo.get(5n)!.v, 5, "a small BigInt through a function");
        same(echo.get("é")!.v, "é", "text through a function");
        bytes(echo.get(Uint8Array.from([4, 5]))!.v, [4, 5], "a blob through a function");
        c.function("boom", {}, (v) => {
          throw new Error(`boom ${String(v)}`);
        });
        const e = throws(() => c.prepare("SELECT boom(1)").get(), "a function that throws");
        check(e instanceof Error && e.message.includes("boom 1"), `the thrown message comes through (got ${String(e)})`);
        same(c.prepare("SELECT join2(1, 1) AS v").get()!.v, "1|1", "the connection after a throwing function");
        c.exec("CREATE TABLE t (v); INSERT INTO t VALUES (1), (2), (3)");
        same(c.prepare("SELECT group_concat(join2(v, v)) AS v FROM t").get()!.v, "1|1,2|2,3|3", "a function per row");
      });
    },
  },
  {
    name: "a zero-length blob stays a blob, through rows and functions",
    run(driver) {
      memory(driver, (c) => {
        c.function("echo_blob", {}, (v) => v);
        const r = c.prepare("SELECT ? AS v, typeof(?1) AS t, length(?1) AS n, typeof(echo_blob(?1)) AS ft").get(new Uint8Array(0))!;
        same(r.t, "blob", "an empty Uint8Array binds as a blob, not NULL");
        same(r.n, 0, "its length");
        // SQLite-WASM hands a function's empty blob back as NULL; the store returns none from its functions
        if (!wasm(driver)) same(r.ft, "blob", "a function returning one returns a blob");
        bytes(r.v, [], "read back");
      });
    },
  },
  {
    name: "a column named __proto__ is a column",
    skip: (driver) => (wasm(driver) ? "SQLite-WASM builds rows as plain objects" : undefined),
    run(driver) {
      memory(driver, (c) => {
        const row = c.prepare("SELECT 1 AS __proto__, 2 AS b").get()!;
        same(Object.getOwnPropertyDescriptor(row, "__proto__")?.value, 1, "the __proto__ column's value");
        same(row.b, 2, "the next column");
      });
    },
  },
  {
    name: "integers past 2^53 come back as BigInts, through rows and functions",
    skip: (driver) => (driver.id === "node-sqlite" ? "node:sqlite throws on reading one; the store never stores one" : undefined),
    run(driver) {
      memory(driver, (c) => {
        const big = 2n ** 60n + 7n;
        c.function("echo_big", {}, (v) => v);
        const r = c.prepare("SELECT ? AS v, echo_big(?1) AS f, ?1 + 1 AS plus").get(big)!;
        same(r.v, big, "read back");
        same(r.f, big, "through a function");
        same(r.plus, big + 1n, "arithmetic on it");
        same(c.prepare("SELECT 9007199254740991 AS v").get()!.v, 9007199254740991, "the largest safe integer stays a number");
      });
    },
  },
  {
    name: "a function's own error object comes through, from a statement and from exec",
    skip: (driver) => (wasm(driver) ? "SQLite-WASM wraps it in its own error, with its message" : undefined),
    run(driver) {
      memory(driver, (c) => {
        const mine = new Error("mine");
        c.function("throw_mine", {}, () => {
          throw mine;
        });
        same(throws(() => c.prepare("SELECT throw_mine()").get(), "through get"), mine, "the same error through get");
        same(throws(() => c.exec("SELECT throw_mine()"), "through exec"), mine, "the same error through exec");
        same(c.prepare("SELECT 1 AS v").get()!.v, 1, "the connection after");
      });
    },
  },
  {
    name: "a function may run statements, and catch one's failure, inside another statement",
    run(driver) {
      memory(driver, (c) => {
        c.exec("CREATE TABLE t (v); INSERT INTO t VALUES ('inner')");
        c.function("boom2", {}, () => {
          throw new Error("boom2");
        });
        const read = c.prepare("SELECT v FROM t");
        const failing = c.prepare("SELECT boom2() AS v");
        c.function("outer", {}, () => {
          let caught = "no";
          try {
            failing.get();
          } catch {
            caught = "yes";
          }
          return `${String(read.get()!.v)}:${caught}`;
        });
        same(c.prepare("SELECT outer() AS v").get()!.v, "inner:yes", "the outer call after a caught inner failure");
        same(c.prepare("SELECT outer() AS v").get()!.v, "inner:yes", "and again");
      });
    },
  },
  {
    name: "a statement can't be finalized, nor its connection closed, from inside its own step",
    skip: (driver) => (driver.id === "jsi-sqlite" ? undefined : "only the phone's module guards this; node:sqlite and WASM aren't asked to"),
    run(driver) {
      memory(driver, (c) => {
        let s: ReturnType<SqliteConnection["prepare"]> | null = null;
        c.function("selfish", {}, () => {
          s?.finalize();
          return 1;
        });
        s = c.prepare("SELECT selfish() AS v");
        throws(() => s!.get(), "finalizing itself");
        c.function("closer", {}, () => {
          c.close();
          return 1;
        });
        throws(() => c.prepare("SELECT closer()").get(), "closing its connection");
        same(c.isOpen, true, "still open");
        same(c.prepare("SELECT 2 AS v").get()!.v, 2, "and usable");
      });
    },
  },
  {
    name: "a row that comes back before its statement fails as it ends is an error",
    run(driver) {
      memory(driver, (c) => {
        c.exec("PRAGMA foreign_keys = ON; CREATE TABLE p (id INTEGER PRIMARY KEY); CREATE TABLE k (p INTEGER REFERENCES p(id) DEFERRABLE INITIALLY DEFERRED)");
        // the deferred key fails at commit, after RETURNING has handed back its row
        throws(() => c.prepare("INSERT INTO k VALUES (9) RETURNING p").get(), "an INSERT … RETURNING whose commit fails");
        same(c.prepare("SELECT count(*) AS n FROM k").get()!.n, 0, "nothing was kept");
        same(c.inTransaction, false, "no transaction left open");
      });
    },
  },
  {
    name: "FTS5 and JSON are compiled in",
    run(driver) {
      memory(driver, (c) => {
        c.exec("CREATE VIRTUAL TABLE f USING fts5(body, tokenize = 'unicode61 remove_diacritics 2')");
        c.prepare("INSERT INTO f VALUES (?)").run("Café receipt for March");
        same(c.prepare("SELECT count(*) AS n FROM f WHERE f MATCH 'cafe'").get()!.n, 1, "an FTS5 match without the accent");
        same(c.prepare("SELECT json_extract(?, '$.a[1]') AS v").get('{"a":[1,"two"]}')!.v, "two", "json_extract");
      });
    },
  },
  {
    name: "a finalized statement throws; a closed connection says so",
    run(driver) {
      const c = driver.open(":memory:", { readonly: false });
      const s = c.prepare("SELECT 1 AS v");
      s.finalize();
      throws(() => s.get(), "a finalized statement");
      const kept = c.prepare("SELECT 1 AS v");
      same(c.isOpen, true, "open");
      c.close();
      same(c.isOpen, false, "closed");
      throws(() => kept.get(), "a statement after its connection closed");
    },
  },
  {
    name: "a file keeps what was written, and opens read-only",
    run(driver, path) {
      const file = path("kept.db");
      const w = driver.open(file, { readonly: false });
      w.exec("CREATE TABLE t (v); INSERT INTO t VALUES ('kept')");
      w.close();
      const r = driver.open(file, { readonly: true });
      try {
        same(r.prepare("SELECT v FROM t").get()!.v, "kept", "read back after reopening");
        // the in-memory WASM engine loads a whole image; read-only there means it's never written back
        if (driver.id !== "wasm-memory") throws(() => r.exec("INSERT INTO t VALUES ('no')"), "a write on a read-only connection");
      } finally {
        r.close();
      }
    },
  },
  {
    name: "the Terno database opens and migrates to the latest schema",
    run(driver, path) {
      const db = openDatabaseWith(driver, path("terno.db"));
      try {
        same(db.get<{ user_version: number }>("PRAGMA user_version")!.user_version, SCHEMA_VERSION, "the schema version");
      } finally {
        db.close();
      }
    },
  },
];

/** Runs every case; never throws, so a device screen can show and report the whole result. */
export function runDriverConformance(driver: SqliteDriver, path: (name: string) => string, cases: DriverCase[] = DRIVER_CASES): DriverResult[] {
  return cases.map((c) => {
    const skipped = c.skip?.(driver);
    if (skipped) return { name: c.name, ok: true, skipped };
    try {
      c.run(driver, path);
      return { name: c.name, ok: true };
    } catch (error) {
      return { name: c.name, ok: false, error: error instanceof Error ? `${error.name}: ${error.message}` : String(error) };
    }
  });
}
