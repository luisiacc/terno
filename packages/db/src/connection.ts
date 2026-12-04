/**
 * The subset of SQLite that Db uses. Drivers (node:sqlite on desktop,
 * SQLite-WASM on the web) implement it synchronously, so the SQL layer and
 * its transactions stay synchronous on every platform.
 */
export type SqlValue = null | number | bigint | string | Uint8Array;
export type Row = Record<string, unknown>;

export interface SqliteStatement {
  all(...params: SqlValue[]): Row[];
  get(...params: SqlValue[]): Row | undefined;
  run(...params: SqlValue[]): { changes: number; lastInsertRowid: number };
  /** Releases the prepared statement. Using it afterwards throws. */
  finalize(): void;
}

/** Page cache counters (sqlite3_db_status), for the web perf gate's miss ratio. */
export interface CacheStatus {
  hit: number;
  miss: number;
  usedBytes: number;
}

export interface SqliteConnection {
  exec(sql: string): void;
  prepare(sql: string): SqliteStatement;
  function(name: string, options: { deterministic?: boolean }, fn: (...args: SqlValue[]) => SqlValue): void;
  readonly isOpen: boolean;
  /** Actual engine state, including raw SQL BEGIN/SAVEPOINT; absent drivers cannot cache reads. */
  readonly inTransaction?: boolean;
  close(): void;
  /** drivers that can read their page cache counters */
  cacheStatus?(): CacheStatus;
}

export interface CheckpointWorker {
  /**
   * Bulk writers await this between slices. The WAL only starts over when a
   * write begins with every frame already checkpointed, which never happens
   * while slices keep committing faster than a passive checkpoint finishes:
   * left alone, it grows by gigabytes and the commit that finally restarts
   * it truncates the file on the writer's thread. Past a budget, once the
   * worker's periodic pass left little to copy (or the WAL reached its
   * limit), this holds the caller (asynchronously) until one more pass
   * caught up, so its next write starts the WAL over. Resolves at once
   * otherwise.
   */
  settle(): Promise<void>;
  /** Plan 338: the connection was used; a pass follows within the interval if the WAL has frames to copy. */
  wake(): void;
  /** how many passes the worker has run (tests: none at rest) */
  passes?(): Promise<number>;
  stop(): Promise<void>;
}

export interface SqliteDriver {
  bodyPreparation?: import("@terno/store").BodyPreparationFactory;
  readonly id: "node-sqlite" | "wasm-opfs" | "wasm-memory" | (string & {});
  open(path: string, options: { readonly: boolean }): SqliteConnection;
  /** applied by Db right after open */
  pragmas(options: { readonly: boolean; memory: boolean }): string[];
  readonly features: {
    /** other connections may read or write the file (MCP, checkpoint worker) */
    externalReaders: boolean;
    checkpointWorker: boolean;
    mmap: boolean;
    /** plan 69: a VACUUM the store asked for may run when the file is next opened (a host with disk to check) */
    compactOnOpen: boolean;
    /**
     * Plan 338: the page cache goes back to the allocator once the connection rests (`Db`'s idle release). Where reads
     * come through mmap and the OS's file cache (desktop); never on OPFS, where the cache is what keeps search fast.
     */
    releaseIdleCache?: boolean;
  };
  /** runs WAL checkpoints off the writer's thread (desktop) */
  startCheckpointWorker?(path: string, onExit: () => void, intervalMs: number): CheckpointWorker;
}
