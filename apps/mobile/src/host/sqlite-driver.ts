import type { CacheStatus, Row, SqlValue, SqliteConnection, SqliteDriver, SqliteStatement } from "@terno/db/portable";
import { inThreadBodyPreparationFactory, type BodyPreparationFactory } from "@terno/store";
import type { TernoSqliteModule } from "terno-sqlite";

/** The module's calls this driver uses (a fake stands in for it under Node). */
export type NativeSqlite = Pick<TernoSqliteModule, "open" | "close" | "exec" | "inTransaction" | "isOpen" | "prepare" | "all" | "get" | "run" | "finalize" | "createFunction" | "cacheStatus">;

class JsiStatement implements SqliteStatement {
  private handle: number | null;

  constructor(
    private readonly native: NativeSqlite,
    handle: number,
  ) {
    this.handle = handle;
  }

  private live(): number {
    if (this.handle === null) throw new Error("statement used after finalize()");
    return this.handle;
  }

  all(...params: SqlValue[]): Row[] {
    return this.native.all(this.live(), params) as Row[];
  }

  get(...params: SqlValue[]): Row | undefined {
    return (this.native.get(this.live(), params) as Row[])[0];
  }

  run(...params: SqlValue[]): { changes: number; lastInsertRowid: number } {
    return this.native.run(this.live(), params) as { changes: number; lastInsertRowid: number };
  }

  finalize(): void {
    if (this.handle === null) return;
    this.native.finalize(this.handle);
    this.handle = null;
  }
}

class JsiConnection implements SqliteConnection {
  constructor(
    private readonly native: NativeSqlite,
    private readonly db: number,
  ) {}

  exec(sql: string): void {
    this.native.exec(this.db, sql);
  }

  prepare(sql: string): SqliteStatement {
    return new JsiStatement(this.native, this.native.prepare(this.db, sql));
  }

  function(name: string, options: { deterministic?: boolean }, fn: (...args: SqlValue[]) => SqlValue): void {
    // the module hands the arguments over as one array; the arity is the function's own, as on node:sqlite
    this.native.createFunction(this.db, name, fn.length, options.deterministic === true, (args) => fn(...(args as SqlValue[])));
  }

  cacheStatus(): CacheStatus {
    const [hit = 0, miss = 0, usedBytes = 0] = this.native.cacheStatus(this.db);
    return { hit, miss, usedBytes };
  }

  get inTransaction(): boolean {
    return this.native.inTransaction(this.db);
  }

  get isOpen(): boolean {
    return this.native.isOpen(this.db);
  }

  close(): void {
    this.native.close(this.db);
  }
}

/**
 * Plan 376 §2: the phone's SQLite (`terno-sqlite`, 3.53.4 as on the desktop) under the engine's driver contract. One
 * connection, WAL in the app's own files; no checkpoint worker (autocheckpoint, and a TRUNCATE when the app leaves the
 * screen), no mmap, a 16 MB page cache given back at rest. A long body's words are prepared by `bodyPreparation`: the app's
 * worker runtime (worker-port.ts), or this thread (the conformance runs).
 */
export function jsiSqliteDriver(native: NativeSqlite, bodyPreparation: BodyPreparationFactory = inThreadBodyPreparationFactory): SqliteDriver {
  return {
    id: "jsi-sqlite",
    bodyPreparation,
    open(path, { readonly }) {
      return new JsiConnection(native, native.open(path, readonly));
    },
    pragmas({ readonly, memory }) {
      const pragmas = ["temp_store = MEMORY", "cache_size = -16384", "foreign_keys = ON"];
      if (!readonly && !memory) {
        // plan 69: auto_vacuum before WAL writes the header, or a new file never gives freed pages back
        pragmas.unshift("auto_vacuum = INCREMENTAL", "journal_mode = WAL");
        pragmas.push("synchronous = NORMAL", "checkpoint_fullfsync = ON", "journal_size_limit = 16777216");
      }
      return pragmas;
    },
    features: { externalReaders: false, checkpointWorker: false, mmap: false, compactOnOpen: false, releaseIdleCache: true },
  };
}
