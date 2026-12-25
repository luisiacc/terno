import type { CacheStatus, Row, SqlValue, SqliteConnection, SqliteDriver, SqliteStatement } from "./connection";

export type Param = SqlValue;
export type { Row } from "./connection";

export interface OpenOptions {
  readonly?: boolean;
  /** The dedicated upgrade owner keeps SQLite writer ownership across its per-row commits. */
  exclusive?: boolean;
  /** statement cache capacity (LRU) */
  statementCacheSize?: number;
  /** ids that must be globally unique (ops, the owner's user id) */
  uuid?: () => string;
  /** how much search log engines may catch up on before it is pruned */
  searchLogBytes?: number;
}

/**
 * Plan 338: how long a connection rests (no statement prepared or run) before its page cache goes back to the
 * allocator, on drivers with `releaseIdleCache`. A sync's writes fill the 64 MB cache, and it would stay filled while
 * the app sits idle.
 */
export const IDLE_CACHE_RELEASE_MS = 30_000;

/**
 * Thin synchronous wrapper over a SqliteConnection with an LRU prepared-statement
 * cache (evicted statements are finalized), the driver's pragmas, and nested
 * transactions via savepoints.
 */
export class Db {
  readonly path: string;
  readonly driver: SqliteDriver;
  readonly uuid: () => string;
  private readonly conn: SqliteConnection;
  private readonly cache = new Map<string, SqliteStatement>();
  private readonly cacheSize: number;
  private txDepth = 0;
  private txMode: "none" | "write" | "read" = "none";
  private readonly closeListeners: (() => void)[] = [];
  private readonly beforeCommit: (() => void)[] = [];
  private readonly afterCommit: (() => void)[] = [];
  /** when the connection was last used (plan 338): one timer while used, none at rest */
  private lastUse = 0;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly committed: (() => void)[] = [];

  constructor(driver: SqliteDriver, path: string, options: OpenOptions = {}) {
    this.path = path;
    this.driver = driver;
    this.cacheSize = options.statementCacheSize ?? 400;
    this.uuid = options.uuid ?? (() => globalThis.crypto.randomUUID());
    const readonly = options.readonly ?? false;
    this.conn = driver.open(path, { readonly });
    try {
      if (options.exclusive) this.conn.exec("PRAGMA locking_mode=EXCLUSIVE");
      for (const p of driver.pragmas({ readonly, memory: path === ":memory:" })) this.conn.exec(`PRAGMA ${p}`);
    } catch (error) {
      // plan 95: a file that can't take its pragmas (full, damaged, read-only) isn't left open
      try { this.conn.close(); } catch { /* the pragma's error is the one that explains it */ }
      throw error;
    }
  }

  prepare(sql: string): SqliteStatement {
    this.used();
    const hit = this.cache.get(sql);
    if (hit) {
      // refresh LRU position
      this.cache.delete(sql);
      this.cache.set(sql, hit);
      return hit;
    }
    const stmt = this.conn.prepare(sql);
    this.cache.set(sql, stmt);
    if (this.cache.size > this.cacheSize) {
      const oldest = this.cache.keys().next().value as string;
      this.cache.get(oldest)!.finalize();
      this.cache.delete(oldest);
    }
    return stmt;
  }

  /**
   * Every cached statement finalized. After a schema change: a statement prepared before it can keep the columns its
   * `*` had then (seen with Node 24.3's SQLite 3.50.1), so what reads a changed table is prepared again.
   */
  resetStatements(): void {
    for (const stmt of this.cache.values()) stmt.finalize();
    this.cache.clear();
  }

  all<T = Row>(sql: string, ...params: Param[]): T[] {
    const rows = this.prepare(sql).all(...params) as T[];
    this.ran();
    return rows;
  }

  get<T = Row>(sql: string, ...params: Param[]): T | undefined {
    const row = this.prepare(sql).get(...params) as T | undefined;
    this.ran();
    return row;
  }

  run(sql: string, ...params: Param[]): { changes: number; lastInsertRowid: number } {
    if (this.txMode === "read") throw new Error("Db.run is not allowed inside Db.readTx");
    const result = this.prepare(sql).run(...params);
    this.ran();
    return result;
  }

  exec(sql: string): void {
    if (this.txMode === "read") throw new Error("Db.exec is not allowed inside Db.readTx");
    this.used();
    this.conn.exec(sql);
    this.ran();
  }

  /**
   * Plan 338: runs after anything that may have committed: a statement run outside a transaction (a write may hide in a
   * `RETURNING` read) and each top-level write COMMIT (`tx()`; skipped by `readTx()`). On every query's path: keep it to a flag.
   */
  onCommitted(fn: () => void): void {
    this.committed.push(fn);
  }

  private ran(): void {
    if (this.committed.length && this.conn.inTransaction === false) for (const listener of this.committed) listener();
  }

  private used(): void {
    if (!this.driver.features.releaseIdleCache) return;
    this.lastUse = performance.now();
    if (this.idleTimer === null) this.armIdleRelease(IDLE_CACHE_RELEASE_MS);
  }

  /**
   * Fires when the connection may have rested a whole period: used since, it waits out the rest of the period from that
   * last use (a sync every 40 s leaves 30 s of rest between, Codex review); at rest the cache goes and nothing is armed.
   */
  private armIdleRelease(ms: number): void {
    const timer = setTimeout(() => {
      this.idleTimer = null;
      if (!this.conn.isOpen) return;
      const rested = performance.now() - this.lastUse;
      if (rested < IDLE_CACHE_RELEASE_MS) return this.armIdleRelease(IDLE_CACHE_RELEASE_MS - rested);
      if (this.conn.inTransaction) return this.armIdleRelease(IDLE_CACHE_RELEASE_MS);
      // frees only pages nothing holds: never a dirty or pinned one, never an in-memory database's (not purgeable)
      try { this.conn.exec("PRAGMA shrink_memory"); } catch { /* the cache stays, as it did before plan 338 */ }
    }, ms);
    (timer as { unref?: () => void }).unref?.();
    this.idleTimer = timer;
  }

  /** Registers a scalar SQL function on this connection. */
  function(name: string, options: { deterministic?: boolean }, fn: (...args: SqlValue[]) => SqlValue): void {
    this.conn.function(name, options, fn);
  }

  /** Runs inside every top-level write transaction (`tx()`) right before COMMIT; throwing rolls the transaction back. */
  onBeforeCommit(fn: () => void): void {
    this.beforeCommit.push(fn);
  }

  /** Runs after every top-level write COMMIT (`tx()`, never after a rollback or `readTx()`); must not throw or write. */
  onCommit(fn: () => void): void {
    this.afterCommit.push(fn);
  }

  /** Runs fn in a transaction (IMMEDIATE at top level, savepoint when nested). */
  tx<T>(fn: () => T): T {
    if (this.txMode === "read") throw new Error("Db.tx cannot be nested inside Db.readTx");
    const depth = this.txDepth;
    const savepoint = `sp${depth}`;
    this.conn.exec(depth === 0 ? "BEGIN IMMEDIATE" : `SAVEPOINT ${savepoint}`);
    if (depth === 0) this.txMode = "write";
    this.txDepth++;
    let result: T;
    try {
      result = fn();
      if (result instanceof Promise) {
        result.catch(() => {});
        throw new Error("Db.tx callbacks must be synchronous");
      }
      if (depth === 0) for (const hook of this.beforeCommit) hook();
      this.conn.exec(depth === 0 ? "COMMIT" : `RELEASE ${savepoint}`);
    } catch (error) {
      // SQLite may have rolled back already (SQLITE_FULL, an I/O error): a ROLLBACK then fails, and must never
      // replace the error that explains what happened (plan 95)
      if (this.conn.isOpen && this.conn.inTransaction !== false) {
        try {
          this.conn.exec(depth === 0 ? "ROLLBACK" : `ROLLBACK TO ${savepoint}; RELEASE ${savepoint}`);
        } catch {
          /* the original error is thrown below */
        }
      }
      throw error;
    } finally {
      this.txDepth--;
      if (depth === 0) this.txMode = "none";
    }
    if (depth === 0) {
      for (const hook of this.afterCommit) hook();
      for (const listener of this.committed) listener();
    }
    return result;
  }

  /**
   * Runs fn in a read-only transaction (BEGIN DEFERRED at top level, inline when nested in an outer transaction).
   * Skips write-lock acquisition and commit hooks (beforeCommit, afterCommit, committed);
   * tx(), run(), and exec() throw while active, and PRAGMA query_only blocks statement-level writes (plan 569).
   */
  readTx<T>(fn: () => T): T {
    if (this.txDepth > 0) {
      const result = fn();
      if (result instanceof Promise) {
        result.catch(() => {});
        throw new Error("Db.readTx callbacks must be synchronous");
      }
      return result;
    }
    this.conn.exec("BEGIN DEFERRED");
    this.txMode = "read";
    this.txDepth++;
    let restoreQueryOnly = false;
    let result: T;
    try {
      // Preserve a caller's pre-existing PRAGMA query_only = ON instead of clearing it in finally (plan 572 Codex #1).
      const wasQueryOnly = Number((this.prepare("PRAGMA query_only").get() as { query_only?: number } | undefined)?.query_only ?? 0) !== 0;
      if (!wasQueryOnly) {
        this.conn.exec("PRAGMA query_only = ON");
        restoreQueryOnly = true;
      }
      result = fn();
      if (result instanceof Promise) {
        result.catch(() => {});
        throw new Error("Db.readTx callbacks must be synchronous");
      }
      this.conn.exec("COMMIT");
    } catch (error) {
      if (this.conn.isOpen && this.conn.inTransaction !== false) {
        try {
          this.conn.exec("ROLLBACK");
        } catch {
          /* the original error is thrown below */
        }
      }
      throw error;
    } finally {
      if (restoreQueryOnly && this.conn.isOpen) {
        try {
          this.conn.exec("PRAGMA query_only = OFF");
        } catch {
          /* connection may already be closed or broken */
        }
      }
      this.txDepth--;
      this.txMode = "none";
    }
    return result;
  }

  /** False also means the driver cannot establish autocommit. */
  get autocommit(): boolean {
    return this.isOpen && this.conn.inTransaction === false;
  }

  onClose(fn: () => void): void {
    this.closeListeners.push(fn);
  }

  get inTransaction(): boolean {
    return this.txDepth > 0;
  }

  get isOpen(): boolean {
    return this.conn.isOpen;
  }

  /** page cache hits and misses since open, where the driver can tell */
  cacheStatus(): CacheStatus | null {
    return this.conn.cacheStatus?.() ?? null;
  }

  /** Changes made by *other* connections since the last call (MCP / external writers). */
  dataVersion(): number {
    return Number(this.get<{ data_version: number }>("PRAGMA data_version")!.data_version);
  }

  close(): void {
    if (this.idleTimer !== null) clearTimeout(this.idleTimer);
    this.idleTimer = null;
    for (const listener of this.closeListeners.splice(0)) listener();
    for (const stmt of this.cache.values()) stmt.finalize();
    this.cache.clear();
    this.conn.close();
  }
}

/** Build "?,?,?" for IN clauses. */
export function placeholders(n: number): string {
  return n === 0 ? "NULL" : Array.from({ length: n }, () => "?").join(",");
}
