/**
 * The in-memory half of the IndexedDB adapter: every table but message
 * bodies, as rows keyed like their SQL counterparts, with secondary indexes,
 * foreign-key cascades and an undo log. A store command runs synchronously
 * against it (nothing can interleave, like a SQLite transaction), then the
 * rows it touched are written to IndexedDB in one readwrite transaction; if
 * that fails the undo log puts memory back.
 */

export type Key = number | string;
export type Row = Record<string, unknown>;

export interface TableSpec {
  name: string;
  /** primary key columns */
  key: readonly string[];
  /** secondary indexes: name → columns (rows with a null column are left out, like a partial index) */
  indexes?: Record<string, readonly string[] | { columns: readonly string[]; where: (row: Row) => boolean }>;
  /** integer primary key handed out by the table (max + 1, never reused) */
  autoId?: boolean;
  /** not loaded on open: rows enter memory when read for a command or written by one (message bodies) */
  lazy?: boolean;
  /**
   * plan 475: not loaded on open, but whole (indexes and all) the first time its feature is used: the calendar's, which
   * nothing reads while Calendar is off (Astra review #10)
   */
  onDemand?: boolean;
  /** columns whose highest value is kept (sequence numbers) */
  track?: readonly string[];
  /**
   * an integer primary key kept in order, so a walk from a key goes in key order without visiting the rest (where SQL
   * seeks the primary key: a page after a cursor, the highest key now)
   */
  ordered?: boolean;
}

export interface ForeignKey {
  table: string;
  column: string;
  parent: string;
  onDelete: "cascade" | "setNull";
}

const keyOf = (values: readonly unknown[]): Key => (values.length === 1 ? (values[0] as Key) : JSON.stringify(values));

/** the first index of a sorted array whose value is past `v` */
function upperBound(order: readonly number[], v: number): number {
  let lo = 0, hi = order.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (order[mid]! <= v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

interface UndoEntry {
  table: Table;
  key: Key;
  prev: Row | undefined;
  forceRebase?: boolean;
  /** a change to what a lazy table knows is absent (not a write): whether the key was known absent before */
  wasAbsent?: boolean;
}

export class Table<R extends Row = Row> {
  readonly rows = new Map<Key, R>();
  private readonly indexes = new Map<string, { cols: readonly string[]; where?: (row: Row) => boolean; map: Map<Key, Set<Key>> }>();
  private nextId = 1;
  /** lazy tables: keys known to have no row in IndexedDB */
  readonly absent = new Set<Key>();
  /** the highest integer key ever held (high-water marks without scanning the keys) */
  private highest = 0;
  /** the highest value seen per tracked column (spec.track) */
  private readonly peaks = new Map<string, number>();
  /**
   * ordered tables: the keys ascending; a deleted key stays until a compaction (a walk skips it, `stale` counts them),
   * so a delete costs nothing and a key added past the last (the usual case: new ids) is a push
   */
  private order: number[] | null = null;
  private stale = 0;

  constructor(
    readonly spec: TableSpec,
    private readonly db: MemDb,
  ) {
    for (const [name, definition] of Object.entries(spec.indexes ?? {})) {
      const { columns: cols, where } = "columns" in definition ? definition : { columns: definition, where: undefined };
      this.indexes.set(name, { cols, where, map: new Map() });
    }
    if (spec.ordered) this.order = [];
  }

  keyOfRow(row: Row): Key {
    return keyOf(this.spec.key.map((c) => row[c]));
  }

  key(...values: unknown[]): Key {
    return keyOf(values);
  }

  get(...values: unknown[]): R | undefined {
    return this.rows.get(keyOf(values));
  }

  has(...values: unknown[]): boolean {
    return this.rows.has(keyOf(values));
  }

  /** the keys an index holds for `values`, live (rows added later come after; deleted ones are skipped): a walk that spans slices */
  keysBy(index: string, ...values: unknown[]): IterableIterator<Key> {
    if (!this.indexes.has(index)) throw new Error(`${this.spec.name} has no index ${index}`);
    return (this.indexes.get(index)!.map.get(keyOf(values)) ?? new Set<Key>()).values();
  }

  /** the set of keys an index holds for `values` right now (its identity changes when the index lets it go empty) */
  bucket(index: string, ...values: unknown[]): ReadonlySet<Key> | undefined {
    if (!this.indexes.has(index)) throw new Error(`${this.spec.name} has no index ${index}`);
    return this.indexes.get(index)!.map.get(keyOf(values));
  }

  /** rows whose index columns equal `values` */
  by(index: string, ...values: unknown[]): R[] {
    const keys = this.indexes.get(index)?.map.get(keyOf(values));
    if (!this.indexes.has(index)) throw new Error(`${this.spec.name} has no index ${index}`);
    if (!keys) return [];
    const out: R[] = [];
    for (const k of keys) out.push(this.rows.get(k)!);
    return out;
  }

  /** the distinct values a one-column index holds (a prefix walk where SQL would seek a range) */
  indexValues(index: string): IterableIterator<Key> {
    const ix = this.indexes.get(index);
    if (!ix) throw new Error(`${this.spec.name} has no index ${index}`);
    return ix.map.keys();
  }

  /** how many rows an index holds for `values` */
  count(index: string, ...values: unknown[]): number {
    return this.indexes.get(index)?.map.get(keyOf(values))?.size ?? 0;
  }

  all(): IterableIterator<R> {
    return this.rows.values();
  }

  get size(): number {
    return this.rows.size;
  }

  /** ordered tables: the keys after `after`, ascending (live: rows added later past the walk come too) */
  *keysAfter(after: number): IterableIterator<number> {
    const order = this.order;
    if (!order) throw new Error(`${this.spec.name} isn't ordered`);
    for (let i = upperBound(order, after); i < order.length; i++) {
      const k = order[i]!;
      if (this.rows.has(k)) yield k;
    }
  }

  /** ordered tables: the highest key held now (0: none) */
  lastKey(): number {
    const order = this.order;
    if (!order) throw new Error(`${this.spec.name} isn't ordered`);
    for (let i = order.length - 1; i >= 0; i--) if (this.rows.has(order[i]!)) return order[i]!;
    return 0;
  }

  /** the highest integer key this table ever held (never lower after deletes) */
  highestKey(): number {
    return this.highest;
  }

  /** the highest value a tracked column (spec.track) ever held */
  peak(column: string): number {
    return this.peaks.get(column) ?? 0;
  }

  /** the next integer key (autoId tables) */
  allocateId(): number {
    return this.nextId++;
  }

  /** INSERT: false (and nothing written) if the key exists */
  insert(row: R): boolean {
    const k = this.withId(row);
    if (this.rows.has(k)) return false;
    this.write(k, row);
    return true;
  }

  /** INSERT OR REPLACE */
  put(row: R): R {
    this.write(this.withId(row), row, true);
    return row;
  }

  /** UPDATE of one row (rows are values: a new object replaces the old) */
  update(row: R, patch: Partial<R>): R {
    const next = { ...row, ...patch } as R;
    const oldKey = this.keyOfRow(row);
    const newKey = this.keyOfRow(next);
    if (newKey !== oldKey) {
      this.remove(oldKey);
      this.write(newKey, next, true);
    } else this.write(oldKey, next);
    return next;
  }

  /** DELETE by primary key, cascading to children; returns the deleted row */
  delete(...values: unknown[]): R | undefined {
    return this.remove(keyOf(values));
  }

  deleteRow(row: R): void {
    this.remove(this.keyOfRow(row));
  }

  private withId(row: R): Key {
    if (this.spec.autoId) {
      const col = this.spec.key[0]!;
      if (row[col] === undefined || row[col] === null) (row as Row)[col] = this.allocateId();
      else this.nextId = Math.max(this.nextId, Number(row[col]) + 1);
    }
    return this.keyOfRow(row);
  }

  private write(k: Key, row: R, forceRebase = false): void {
    this.db.checkParents(this.spec.name, row);
    const prev = this.rows.get(k);
    this.db.logUndo(this, k, prev, false, forceRebase);
    this.set(k, row, prev);
  }

  private remove(k: Key): R | undefined {
    const prev = this.rows.get(k);
    if (!prev) {
      // lazy rows may exist only in IndexedDB: record the delete anyway, and that the row is gone now
      if (this.spec.lazy && !this.absent.has(k)) {
        this.db.logUndo(this, k, undefined, true);
        this.markAbsent(k);
      }
      return undefined;
    }
    this.db.logUndo(this, k, prev);
    this.set(k, undefined, prev);
    if (this.spec.lazy) this.markAbsent(k);
    this.db.cascade(this.spec.name, prev);
    return prev;
  }

  /** lazy tables: the key has no row (a fact of this transaction: a rollback forgets it) */
  markAbsent(k: Key): void {
    if (this.absent.has(k)) return;
    this.db.logAbsent(this, k);
    this.absent.add(k);
  }

  /** raw: rows and indexes only (loading, undo) */
  set(k: Key, row: R | undefined, prev: R | undefined = this.rows.get(k)): void {
    if (prev) this.unindex(k, prev);
    const held = this.order !== null && this.rows.has(k);
    if (row) {
      this.rows.set(k, row);
      this.index(k, row);
      if (typeof k === "number" && k > this.highest) this.highest = k;
      for (const c of this.spec.track ?? []) {
        const v = row[c];
        if (typeof v === "number" && v > (this.peaks.get(c) ?? 0)) this.peaks.set(c, v);
      }
      this.absent.delete(k);
      if (this.spec.autoId) this.nextId = Math.max(this.nextId, Number(k) + 1);
    } else this.rows.delete(k);
    if (this.order && typeof k === "number" && !!row !== held) {
      if (row) this.place(k);
      else this.dropped();
    }
    this.db.onRowChange(this.spec.name, row, prev);
  }

  /** ordered tables: a key comes (a push past the last; else where it goes, unless it was left there when deleted) */
  private place(k: number): void {
    const order = this.order!;
    if (!order.length || k > order[order.length - 1]!) {
      order.push(k);
      return;
    }
    const i = upperBound(order, k - 1);
    if (order[i] === k) this.stale--;
    else order.splice(i, 0, k);
  }

  /** ordered tables: a key went (left in place; the order is rebuilt once most of it is gone) */
  private dropped(): void {
    const order = this.order!;
    if (++this.stale < 64 || this.stale * 2 < order.length) return;
    this.order = order.filter((k) => this.rows.has(k));
    this.stale = 0;
  }

  /** lazy tables: drops rows from memory (they stay in IndexedDB) */
  evict(keys: Iterable<Key>): void {
    for (const k of keys) this.rows.delete(k);
  }

  /** loading: a row read from IndexedDB, not a change */
  load(row: R): void {
    this.set(this.keyOfRow(row), row, undefined);
  }

  private index(k: Key, row: R): void {
    for (const { cols, where, map } of this.indexes.values()) {
      if (where && !where(row)) continue;
      const values = cols.map((c) => row[c]);
      if (values.some((v) => v === null || v === undefined)) continue;
      const ik = keyOf(values);
      let set = map.get(ik);
      if (!set) map.set(ik, (set = new Set()));
      set.add(k);
    }
  }

  private unindex(k: Key, row: R): void {
    for (const { cols, where, map } of this.indexes.values()) {
      if (where && !where(row)) continue;
      const values = cols.map((c) => row[c]);
      if (values.some((v) => v === null || v === undefined)) continue;
      const ik = keyOf(values);
      const set = map.get(ik);
      if (!set) continue;
      set.delete(k);
      if (set.size === 0) map.delete(ik);
    }
  }
}

export interface Committed {
  /** the final state of every row the transaction touched (null: deleted) */
  writes: Map<Table, Map<Key, Row | null>>;
  opPreimages?: Map<Key, { before: Row | undefined; forceRebase: boolean }>;
}

export class MemDb {
  readonly tables = new Map<string, Table>();
  private readonly children = new Map<string, ForeignKey[]>();
  private readonly parents = new Map<string, ForeignKey[]>();
  private undo: UndoEntry[] | null = null;
  private depth = 0;
  private readonly rowListeners: ((table: string, row: Row | undefined, prev: Row | undefined) => void)[] = [];

  constructor(specs: readonly TableSpec[], foreignKeys: readonly ForeignKey[]) {
    for (const s of specs) this.tables.set(s.name, new Table(s, this));
    for (const fk of foreignKeys) {
      const list = this.children.get(fk.parent) ?? [];
      list.push(fk);
      this.children.set(fk.parent, list);
      const up = this.parents.get(fk.table) ?? [];
      up.push(fk);
      this.parents.set(fk.table, up);
      const child = this.table(fk.table);
      if (!child.spec.indexes?.[`fk_${fk.column}`] && !(child.spec.key.length === 1 && child.spec.key[0] === fk.column)) {
        throw new Error(`${fk.table}.${fk.column} needs an index fk_${fk.column} for its foreign key`);
      }
    }
  }

  table<R extends Row = Row>(name: string): Table<R> {
    const t = this.tables.get(name);
    if (!t) throw new Error(`no table ${name}`);
    return t as unknown as Table<R>;
  }

  /** derived state (the recency order) follows every row change, undo included */
  onRow(fn: (table: string, row: Row | undefined, prev: Row | undefined) => void): void {
    this.rowListeners.push(fn);
  }

  onRowChange(table: string, row: Row | undefined, prev: Row | undefined): void {
    for (const fn of this.rowListeners) fn(table, row, prev);
  }

  get inTransaction(): boolean {
    return this.depth > 0;
  }

  logAbsent(table: Table, key: Key): void {
    if (!this.undo) throw new Error(`write to ${table.spec.name} outside a transaction`);
    this.undo.push({ table, key, prev: undefined, wasAbsent: table.absent.has(key) });
  }

  logUndo(table: Table, key: Key, prev: Row | undefined, blind = false, forceRebase = false): void {
    if (!this.undo) throw new Error(`write to ${table.spec.name} outside a transaction`);
    this.undo.push({ table, key, prev: blind ? BLIND : prev, ...(forceRebase && table.spec.name === "ops" ? { forceRebase: true } : {}) });
  }

  /** FOREIGN KEY: a row may only point at rows that exist (SQLite with foreign_keys = ON) */
  checkParents(table: string, row: Row): void {
    for (const fk of this.parents.get(table) ?? []) {
      const v = row[fk.column];
      if (v !== null && v !== undefined && !this.table(fk.parent).rows.has(v as Key)) throw new Error(`FOREIGN KEY constraint failed (${table}.${fk.column} → ${fk.parent} ${String(v)})`);
    }
  }

  cascade(parent: string, row: Row): void {
    for (const fk of this.children.get(parent) ?? []) {
      const child = this.table(fk.table);
      const id = row.id ?? row[this.table(parent).spec.key[0]!];
      const rows = child.spec.key.length === 1 && child.spec.key[0] === fk.column ? [child.get(id)].filter((r): r is Row => !!r) : child.by(`fk_${fk.column}`, id);
      if (fk.onDelete === "cascade") {
        for (const r of rows) child.deleteRow(r);
        if (child.spec.lazy && child.spec.key.length === 1 && child.spec.key[0] === fk.column && rows.length === 0) child.delete(id);
      } else for (const r of rows) child.update(r, { [fk.column]: null });
    }
  }

  /**
   * Runs fn as one unit. Nested calls are savepoints: a nested failure rolls
   * back only its own writes. The top level returns what to persist.
   */
  tx<T>(fn: () => T): T {
    const top = this.depth === 0;
    if (top) this.undo = [];
    const savepoint = this.undo!.length;
    this.depth++;
    try {
      const result = fn();
      if (result instanceof Promise) throw new Error("MemDb.tx callbacks must be synchronous");
      return result;
    } catch (error) {
      this.rollbackTo(savepoint);
      throw error;
    } finally {
      this.depth--;
      // several top-level units before a commit (a command's body and its outbox append) persist together
      if (top && this.undo) this.pending = this.pending ? this.pending.concat(this.undo) : this.undo;
      if (top) this.undo = null;
    }
  }

  /** the undo log of the last top-level transaction, until committed or rolled back */
  private pending: UndoEntry[] | null = null;

  /** what the last top-level transaction changed (final row states); call once, then persist and confirm */
  takeCommit(): Committed | null {
    const log = this.pending;
    if (!log || log.length === 0) {
      this.pending = null;
      return null;
    }
    const writes = new Map<Table, Map<Key, Row | null>>();
    let opPreimages: Committed["opPreimages"];
    for (const e of log) {
      if (e.wasAbsent !== undefined) continue;
      if (e.table.spec.name === "ops") {
        opPreimages ??= new Map();
        const forceRebase = !!e.forceRebase || e.prev === undefined || e.prev === BLIND;
        const first = opPreimages.get(e.key);
        if (!opPreimages.has(e.key)) opPreimages.set(e.key, { before: e.prev === BLIND ? undefined : e.prev, forceRebase });
        else if (forceRebase) first!.forceRebase = true;
      }
      let m = writes.get(e.table);
      if (!m) writes.set(e.table, (m = new Map()));
      m.set(e.key, e.table.rows.get(e.key) ?? null);
    }
    return { writes, ...(opPreimages ? { opPreimages } : {}) };
  }

  /**
   * Plan 419: of `keys` of `table` the uncommitted unit touched, those whose row it changed only in `columns` (an update,
   * the row there before and after): what an observer that reads none of those columns needn't hear about.
   */
  onlyChanged(table: string, keys: readonly Key[], columns: ReadonlySet<string>): Set<Key> {
    const first = new Map<Key, Row | undefined>();
    for (const e of [...(this.pending ?? []), ...(this.undo ?? [])]) if (e.wasAbsent === undefined && e.table.spec.name === table && !first.has(e.key)) first.set(e.key, e.prev);
    const rows = this.table(table).rows;
    const out = new Set<Key>();
    for (const k of keys) {
      const was = first.get(k);
      const is = rows.get(k);
      if (!was || was === BLIND || !is) continue;
      let quiet = true;
      for (const c of new Set([...Object.keys(was), ...Object.keys(is)])) if (!columns.has(c) && was[c] !== is[c]) { quiet = false; break; }
      if (quiet) out.add(k);
    }
    return out;
  }

  /** keys of the given tables the uncommitted unit touched (deletes included) */
  touched(tables: readonly string[]): Map<string, Key[]> {
    const out = new Map<string, Key[]>(tables.map((t) => [t, []]));
    const seen = new Set<string>();
    for (const e of [...(this.pending ?? []), ...(this.undo ?? [])]) {
      if (e.wasAbsent !== undefined) continue;
      const list = out.get(e.table.spec.name);
      if (!list) continue;
      const id = `${e.table.spec.name}\u0000${e.key}`;
      if (seen.has(id)) continue;
      seen.add(id);
      list.push(e.key);
    }
    return out;
  }

  /** the persisted transaction is final */
  confirm(): void {
    this.pending = null;
  }

  /** persisting failed: memory goes back to before the transaction */
  revert(): void {
    const log = this.pending;
    this.pending = null;
    if (!log) return;
    this.undo = log;
    this.rollbackTo(0);
    this.undo = null;
  }

  private rollbackTo(savepoint: number): void {
    const log = this.undo!;
    for (let i = log.length - 1; i >= savepoint; i--) {
      const e = log[i]!;
      if (e.wasAbsent !== undefined) {
        if (e.wasAbsent) e.table.absent.add(e.key);
        else e.table.absent.delete(e.key);
        continue;
      }
      if (e.prev === BLIND) continue;
      e.table.set(e.key, e.prev as Row | undefined);
    }
    log.length = savepoint;
  }
}

/** a delete recorded for a lazy row that isn't in memory */
const BLIND = Object.freeze({}) as Row;
