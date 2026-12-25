import { checkMirrorWrite, checkOutboxWrite, indexedAnchors, newerClock, SYNC_ACT_KIND, SYNC_ACTS_WAITING_MAX, SYNC_WAITING_MAX, SYNC_WAITING_MS, syncForThreads, type SyncChange, type SyncMirrorWrite, type SyncOutboxEntry, type SyncOutboxRef, type SyncOutboxWrite, type SyncPage, type SyncRecord, type SyncStateWrite, wonPushes } from "@terno/store";
import { T, type Ctx, type R } from "./mail";
import type { Key, MemDb, Row } from "./mem";

/**
 * Plan 320 §5.3 on IndexedDB (version 46), like SQL's (packages/db/src/sync-records.ts). The mirror is two tables, as
 * messages and their bodies are (plan 320's substrate review, G9: up to 200,000 thread records stayed in memory whole):
 *
 * - `sync_local`, eager and slim: what every write, binding, merge, cascade, order and prune reads (the clock, deleted,
 *   `holds`, the thread, whether it has anchors, when it was written). The threads foreign key's cascade sets its thread
 *   to none, so a record whose mail went waits again with nothing else in memory.
 * - `sync_values`, lazy: the raw value and the anchors, read ahead by the store for the rows a read returns and let go
 *   after the unit. Its IndexedDB index `anchors` (multi-entry, `acct` + message key of the first `SYNC_ANCHORS_INDEXED`
 *   anchors, every thread record's) is SQL's `sync_anchor`: `waiting` reads keys off it and keeps the ones still waiting.
 *
 * Kept in memory as rows change (undo and loading included), as `ClosedOrder` is: each kind's keys in order, each
 * account's queued pushes in order, and each account's waiting records by when they were written (what pruning walks).
 * A store command that changes a synced thing calls `writeSyncChange` inside its own unit: one MemDb transaction, then one
 * IndexedDB transaction for all of it.
 */

const SEP = "\u0000";
/** the lazy half's table, and its IndexedDB index of anchors */
export const SYNC_VALUES = "sync_values";
export const SYNC_ANCHOR_INDEX = "anchors";
const waits = (r: Row | undefined): r is R => !!r && r.thread_id == null && r.anchored === 1;
const bucketOf = (r: Row): string => `${r.acct as string}${SEP}${r.kind as string}`;
/** an anchor as the `anchors` index holds it */
export const anchorKey = (acct: string, msgKey: string): string => `${acct}${SEP}${msgKey}`;

/** past this many gone ids (and over half the list), a queue's list is rebuilt from its rows */
const QUEUE_TIDY_MIN = 1_024;

/**
 * An account's queued pushes in SQL's `sync_outbox_order`: ids ascending (an id is handed out as a push is first queued,
 * and never reused, so a new one goes at the end). A push that goes leaves its id in place, skipped and dropped by the
 * next walk over it, so the oldest page is a walk of about `limit` ids, never a sort of the account's backlog.
 */
interface Queue {
  ids: number[];
  /** the ids before it are gone */
  head: number;
  /** ids at or past `head` whose rows are gone */
  gone: number;
}

/** past this far from the end, a waiting record isn't put in its place at once: the next walk sorts (loading) */
const OUT_OF_ORDER = 1_024;

/**
 * a waiting record's place in its account's order: live while the account's map still names this very entry. `at`: when it
 * was written, or (plan 420) an act's clock, which sorts as text
 */
interface Wait {
  at: number | string;
  key: Key;
}
const byAt = (a: Wait, b: Wait): number => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0);

/**
 * An account's waiting records by when they were written (SQL's `sync_local_waiting`), oldest first. A record that starts
 * waiting is written now, so it almost always goes at the end; one a cascade or an unbinding sets waiting keeps its time
 * and is put in its place. One that stops waiting leaves its entry, skipped and dropped by the next walk over it (as the
 * queue's ids are), so pruning walks about what it drops. Only rows that came far out of order (loading, which reads in
 * key order) are sorted, once, by the next walk.
 */
class WaitOrder {
  entries: Wait[] = [];
  head = 0;
  gone = 0;
  /** false: entries came far out of order since the last walk (it sorts them) */
  sorted = true;
  readonly live = new Map<Key, Wait>();

  add(key: Key, at: number | string): void {
    const had = this.live.get(key);
    if (had) {
      if (had.at === at) return;
      this.gone++;
    }
    const e: Wait = { at, key };
    this.live.set(key, e);
    const n = this.entries.length;
    if (!this.sorted || this.head === n || at >= this.entries[n - 1]!.at) {
      this.entries.push(e);
      return;
    }
    // after every entry at the same moment (the order they came in)
    let lo = this.head;
    let hi = n;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.entries[mid]!.at <= at) lo = mid + 1;
      else hi = mid;
    }
    if (lo === this.head && this.head > 0) this.entries[--this.head] = e;
    else if (n - lo > OUT_OF_ORDER) {
      this.entries.push(e);
      this.sorted = false;
    } else this.entries.splice(lo, 0, e);
  }

  remove(key: Key): void {
    if (!this.live.delete(key)) return;
    this.gone++;
    const waste = this.head + this.gone;
    if (waste <= QUEUE_TIDY_MIN || waste * 2 <= this.entries.length) return;
    this.entries = this.entries.slice(this.head).filter((e) => this.live.get(e.key) === e);
    this.head = 0;
    this.gone = 0;
  }

  /** the first `n` live ones, oldest first (a gone prefix walked over is dropped) */
  oldest(n: number, until: (e: Wait, i: number) => boolean): Wait[] {
    if (!this.sorted) {
      this.entries = this.entries.slice(this.head).filter((e) => this.live.get(e.key) === e).sort(byAt);
      this.head = 0;
      this.gone = 0;
      this.sorted = true;
    }
    while (this.head < this.entries.length && this.live.get(this.entries[this.head]!.key) !== this.entries[this.head]) {
      this.head++;
      this.gone--;
    }
    const out: Wait[] = [];
    for (let i = this.head; i < this.entries.length && out.length < n; i++) {
      const e = this.entries[i]!;
      if (this.live.get(e.key) !== e) continue;
      if (!until(e, out.length)) break;
      out.push(e);
    }
    return out;
  }
}

/** plan 420: an act keeps its own bound, by its clock (`pruneSyncActs`) */
const isAct = (r: Row): boolean => r.kind === SYNC_ACT_KIND;

class SyncIndex {
  /** acct → its waiting records by when they were written (every kind but acts) */
  readonly waiting = new Map<string, WaitOrder>();
  /** acct → its waiting acts by clock (SQL's `sync_local_acts_waiting`) */
  readonly acts = new Map<string, WaitOrder>();
  /** acct + kind → its stable keys sorted, built on the first read after a key came or went */
  private readonly orders = new Map<string, string[]>();
  /** acct → its queued pushes, oldest first */
  private readonly queues = new Map<string, Queue>();

  constructor(private readonly db: MemDb) {
    db.onRow((name, row, prev) => {
      if (name === "sync_outbox") {
        // an edit keeps its id and place; only a push that comes or goes moves the order
        if (row && !prev) this.queued(row.acct as string, row.id as number);
        else if (!row && prev) this.unqueued(prev.acct as string);
        return;
      }
      if (name !== "sync_local") return;
      const table = db.table("sync_local");
      const acct = (row ?? prev)!.acct as string;
      if (waits(row)) {
        const orders = isAct(row) ? this.acts : this.waiting;
        let order = orders.get(acct);
        if (!order) orders.set(acct, (order = new WaitOrder()));
        order.add(table.keyOfRow(row), isAct(row) ? (row.hlc as string) : (row.updated_at as number));
      } else if (waits(prev)) (isAct(prev) ? this.acts : this.waiting).get(acct)?.remove(table.keyOfRow(prev));
      // a value's change keeps the order; a key that comes or goes doesn't
      if (!row || !prev) this.orders.delete(bucketOf((row ?? prev)!));
    });
  }

  private queued(acct: string, id: number): void {
    let q = this.queues.get(acct);
    if (!q) this.queues.set(acct, (q = { ids: [], head: 0, gone: 0 }));
    const n = q.ids.length;
    if (q.head === n || id > q.ids[n - 1]!) {
      q.ids.push(id);
      return;
    }
    // a push put back (an undo), or rows loaded out of order: its place among the ids
    let lo = q.head;
    let hi = n;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (q.ids[mid]! < id) lo = mid + 1;
      else hi = mid;
    }
    if (q.ids[lo] === id) q.gone--;
    else if (lo === q.head && q.head > 0) q.ids[--q.head] = id;
    else q.ids.splice(lo, 0, id);
  }

  private unqueued(acct: string): void {
    const q = this.queues.get(acct);
    if (!q) return;
    q.gone++;
    const waste = q.head + q.gone;
    if (waste <= QUEUE_TIDY_MIN || waste * 2 <= q.ids.length) return;
    const rows = this.db.table("sync_outbox").rows;
    q.ids = q.ids.slice(q.head).filter((id) => rows.has(id));
    q.head = 0;
    q.gone = 0;
    if (!q.ids.length) this.queues.delete(acct);
  }

  /** the oldest `limit` queued pushes; the gone ids walked over are dropped, the live ones keeping their order */
  next(acct: string, limit: number): R[] {
    const q = this.queues.get(acct);
    if (!q) return [];
    const rows = this.db.table<R>("sync_outbox").rows;
    const live: number[] = [];
    let i = q.head;
    for (; i < q.ids.length && live.length < limit; i++) if (rows.has(q.ids[i]!)) live.push(q.ids[i]!);
    const skipped = i - q.head - live.length;
    if (skipped) {
      const start = i - live.length;
      for (let j = 0; j < live.length; j++) q.ids[start + j] = live[j]!;
      q.head = start;
      q.gone -= skipped;
    }
    return live.map((id) => rows.get(id)!);
  }

  order(acct: string, kind: string): string[] {
    const bucket = `${acct}${SEP}${kind}`;
    let keys = this.orders.get(bucket);
    if (!keys) this.orders.set(bucket, (keys = this.db.table<R>("sync_local").by("kind", acct, kind).map((r) => r.stable_key as string).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))));
    return keys;
  }
}

const indexes = new WeakMap<MemDb, SyncIndex>();

/** Before the tables load, so the index sees every row. */
export function installSyncIndex(db: MemDb): void {
  indexes.set(db, new SyncIndex(db));
}

const indexOf = (c: Ctx): SyncIndex => indexes.get(c.db)!;

// ───────────────────────────── reads: the slim rows, then their values ─────────────────────────────

/**
 * A read is two steps in one unit: the slim rows it returns (memory), then `syncRecordsOf` once their values are read
 * ahead (`syncValueKeys`, the store's `readLazy`). A value that wasn't read ahead is a bug, never a guess.
 */
export const syncValueKeys = (c: Ctx, rows: readonly R[]): Key[] => {
  const table = T(c, "sync_local");
  return rows.map((r) => table.keyOfRow(r));
};

export function syncRecordsOf(c: Ctx, rows: readonly R[]): SyncRecord[] {
  const values = T(c, SYNC_VALUES);
  return rows.map((r) => {
    const v = values.get(r.acct, r.kind, r.stable_key);
    if (!v) throw new Error("A sync record's value wasn't read ahead");
    return { kind: r.kind, key: r.stable_key, hlc: r.hlc, deleted: r.deleted === 1, value: v.value, holds: r.holds, threadId: r.thread_id ?? null, anchors: v.anchors == null ? null : (JSON.parse(v.anchors) as string[]), updatedAt: r.updated_at };
  });
}

const byKey = (a: R, b: R): number => (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : a.stable_key < b.stable_key ? -1 : a.stable_key > b.stable_key ? 1 : 0);

export function syncRowOf(c: Ctx, acct: string, kind: string, key: string): R[] {
  const r = T(c, "sync_local").get(acct, kind, key);
  return r ? [r] : [];
}

export function syncRowsOf(c: Ctx, acct: string, keys: readonly { kind: string; key: string }[]): R[] {
  const table = T(c, "sync_local");
  return keys.flatMap((k) => {
    const r = table.get(acct, k.kind, k.key);
    return r ? [r] : [];
  });
}

export function syncKindRows(c: Ctx, acct: string, kind: string, after: string | null, limit: number): R[] {
  const keys = indexOf(c).order(acct, kind);
  // the first key past `after`
  let lo = 0, hi = keys.length;
  while (after !== null && lo < hi) {
    const mid = (lo + hi) >> 1;
    if (keys[mid]! <= after) lo = mid + 1;
    else hi = mid;
  }
  const table = T(c, "sync_local");
  return keys.slice(lo, lo + limit).map((k) => table.get(acct, kind, k)!);
}

export const syncThreadRows = (c: Ctx, acct: string, threadId: number): R[] => T(c, "sync_local").by("fk_thread_id", threadId).filter((r) => r.acct === acct).sort(byKey);

/** whether the account has any record waiting (most reads of `waiting` then ask IndexedDB nothing) */
export const hasWaitingSync = (c: Ctx, acct: string): boolean => (indexOf(c).waiting.get(acct)?.live.size ?? 0) + (indexOf(c).acts.get(acct)?.live.size ?? 0) > 0;

/** Of the records these keys (`anchorRecordKeys`' answer) name, the ones still waiting, each once, in key order. */
export function waitingSyncRows(c: Ctx, keys: Iterable<Key>): R[] {
  const table = T(c, "sync_local");
  const out = new Map<Key, R>();
  for (const k of keys) {
    const r = table.rows.get(k);
    if (waits(r)) out.set(k, r);
  }
  return [...out.values()].sort(byKey);
}

/** The records anchored at any of these message keys, off the `anchors` index (inside a unit: everything is persisted). */
export async function anchorRecordKeys(idb: IDBDatabase, acct: string, msgKeys: readonly string[]): Promise<Key[]> {
  const wanted = [...new Set(msgKeys)];
  if (!wanted.length) return [];
  const index = idb.transaction(SYNC_VALUES, "readonly").objectStore(SYNC_VALUES).index(SYNC_ANCHOR_INDEX);
  const found = await Promise.all(
    wanted.map(
      (m) =>
        new Promise<IDBValidKey[]>((resolve, reject) => {
          const r = index.getAllKeys(IDBKeyRange.only(anchorKey(acct, m)));
          r.onsuccess = () => resolve(r.result);
          r.onerror = () => reject(r.error);
        }),
    ),
  );
  // a primary key [acct, kind, stable_key], as memory keys a row of either table
  return found.flat().map((k) => JSON.stringify(k));
}

// ───────────────────────────── writes ─────────────────────────────

function putOne(c: Ctx, acct: string, w: SyncMirrorWrite, now: number): boolean {
  checkMirrorWrite(w);
  const table = T(c, "sync_local");
  const current = table.get(acct, w.kind, w.key);
  if (current && !w.replace && !newerClock(w.hlc, current.hlc)) return false;
  let thread = w.threadId === undefined ? (current?.thread_id ?? null) : w.threadId;
  if (thread !== null && w.threadId !== undefined && !T(c, "threads").has(thread)) thread = null;
  const anchored = w.anchors != null;
  table.put({ acct, kind: w.kind, stable_key: w.key, hlc: w.hlc, deleted: w.deleted ? 1 : 0, holds: w.holds, thread_id: thread, anchored: anchored ? 1 : 0, updated_at: now });
  // the value and anchors replaced whole (never read first); every thread record's anchors are indexed, bound or not,
  // so one whose thread goes is found by them with nothing in memory
  T(c, SYNC_VALUES).put({ acct, kind: w.kind, stable_key: w.key, value: w.value, anchors: anchored ? JSON.stringify(w.anchors) : null, ...(anchored ? { anchor_keys: indexedAnchors(w.anchors).map((a) => anchorKey(acct, a)) } : {}) });
  return true;
}

/** a mirror row and its value go together */
function deleteRecord(c: Ctx, r: R): void {
  T(c, "sync_local").deleteRow(r);
  T(c, SYNC_VALUES).delete(r.acct, r.kind, r.stable_key);
}

export const putSyncRecords = (c: Ctx, acct: string, writes: readonly SyncMirrorWrite[], now: number): boolean[] => writes.map((w) => putOne(c, acct, w, now));

function writeState(c: Ctx, acct: string, writes: readonly SyncStateWrite[]): void {
  const table = T(c, "sync_state");
  for (const w of writes) {
    if (!w.k) throw new Error("A sync state value needs a key");
    if (w.v === null) table.delete(acct, w.k);
    else if (w.ifNewer) {
      const current = table.get(acct, w.k)?.v as string | undefined;
      const quoted = current !== undefined && current.length >= 2 && current.startsWith('"') && current.endsWith('"');
      if (!quoted || w.v > current) table.put({ acct, k: w.k, v: w.v });
    } else table.put({ acct, k: w.k, v: w.v });
  }
}

export const setSyncState = (c: Ctx, acct: string, writes: readonly SyncStateWrite[]): void => writeState(c, acct, writes);

export const getSyncState = (c: Ctx, acct: string, k: string): string | null => (T(c, "sync_state").get(acct, k)?.v as string | undefined) ?? null;

export const allSyncState = (c: Ctx, acct: string): Map<string, string> =>
  new Map(
    T(c, "sync_state")
      .by("acct", acct)
      .map((r): [string, string] => [r.k, r.v])
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );

export function applySyncPage(c: Ctx, acct: string, page: SyncPage, now: number): boolean[] {
  const applied = page.mirror.map((w) => putOne(c, acct, w, now));
  writeState(c, acct, page.state);
  return applied;
}

export function enqueueSyncOutbox(c: Ctx, acct: string, items: readonly SyncOutboxWrite[], now: number): SyncOutboxRef[] {
  const table = T(c, "sync_outbox");
  return items.map((w) => {
    checkOutboxWrite(w);
    const current = table.by("identity", acct, w.kind, w.key)[0];
    if (current) {
      // an older clock than the one queued never replaces it (a stale write behind a newer unsent edit)
      if (w.hlc < (current.hlc as string)) return { kind: w.kind, key: w.key, version: current.version as number };
      const next = table.update(current, { hlc: w.hlc, payload: w.payload, version: current.version + 1 });
      return { kind: w.kind, key: w.key, version: next.version as number };
    }
    table.insert({ id: null, acct, kind: w.kind, stable_key: w.key, hlc: w.hlc, version: 1, payload: w.payload, created_at: now });
    return { kind: w.kind, key: w.key, version: 1 };
  });
}

/** What a local change writes beside its own rows, inside the command's unit (see packages/db's: a lost mirror write queues nothing). */
export function writeSyncChange(c: Ctx, change: SyncChange): { applied: boolean[]; queued: SyncOutboxRef[] } {
  const applied = (change.mirror ?? []).map((w) => putOne(c, change.acct, w, change.now));
  const queued = enqueueSyncOutbox(c, change.acct, wonPushes(change, applied), change.now);
  writeState(c, change.acct, change.state ?? []);
  return { applied, queued };
}

/** Plan 348: a store command's result, and the records layer's write for it in the same unit when `wrote` says it changed something. */
export function withSync<T>(c: Ctx, result: T, wrote: (result: T) => boolean, sync: SyncChange | null | undefined): T {
  if (sync && wrote(result)) writeSyncChange(c, sync);
  return result;
}

/** `withSync` for a thread command: the records of the threads it changed only (as packages/db's) */
export function withThreadSync<T>(c: Ctx, result: T, threads: (result: T) => readonly number[], sync: SyncChange | null | undefined): T {
  const narrowed = syncForThreads(sync, threads(result));
  if (narrowed) writeSyncChange(c, narrowed);
  return result;
}

export function nextSyncOutbox(c: Ctx, acct: string, limit: number): SyncOutboxEntry[] {
  return indexOf(c)
    .next(acct, limit)
    .map((r) => ({ kind: r.kind, key: r.stable_key, hlc: r.hlc, version: r.version, payload: r.payload, createdAt: r.created_at }));
}

export function ackSyncOutbox(c: Ctx, acct: string, refs: readonly SyncOutboxRef[]): number {
  const table = T(c, "sync_outbox");
  let n = 0;
  for (const ref of refs) {
    const r = table.by("identity", acct, ref.kind, ref.key)[0];
    if (!r || r.version !== ref.version) continue;
    table.deleteRow(r);
    n++;
  }
  return n;
}

export function restampSyncOutbox(c: Ctx, acct: string, items: readonly (SyncOutboxRef & { hlc: string })[], state: readonly SyncStateWrite[] = []): number {
  const table = T(c, "sync_outbox");
  const mirror = T(c, "sync_local");
  let n = 0;
  for (const i of items) {
    if (!i.hlc) throw new Error("A restamp needs a clock");
    const r = table.by("identity", acct, i.kind, i.key)[0];
    if (!r || r.version !== i.version) continue;
    table.update(r, { hlc: i.hlc });
    // the mirror's own copy, unless a newer record was applied over it meanwhile
    const own = mirror.get(acct, i.kind, i.key);
    if (own && own.hlc === r.hlc) mirror.update(own, { hlc: i.hlc });
    n++;
  }
  writeState(c, acct, state);
  return n;
}

export function queuedSyncOutbox(c: Ctx, acct: string, refs: readonly { kind: string; key: string }[]): SyncOutboxRef[] {
  const table = T(c, "sync_outbox");
  return refs.flatMap((ref) => {
    const r = table.by("identity", acct, ref.kind, ref.key)[0];
    return r ? [{ kind: ref.kind, key: ref.key, version: r.version as number }] : [];
  });
}

/** Mirror rows dropped whatever their clock, each with its value */
export function forgetSyncRecords(c: Ctx, acct: string, refs: readonly { kind: string; key: string }[]): number {
  const table = T(c, "sync_local");
  let n = 0;
  for (const ref of refs) {
    const r = table.get(acct, ref.kind, ref.key);
    if (!r) continue;
    deleteRecord(c, r);
    n++;
  }
  return n;
}

export const countSyncOutbox = (c: Ctx, acct: string): number => T(c, "sync_outbox").count("acct", acct);

export function bindSyncThread(c: Ctx, acct: string, kind: string, key: string, threadId: number | null, o: { hlc?: string } = {}): boolean {
  if (threadId !== null && !T(c, "threads").has(threadId)) return false;
  const table = T(c, "sync_local");
  const r = table.get(acct, kind, key);
  // plan 420: a delayed bind binds only the clock it applied
  if (!r || (o.hlc !== undefined && r.hlc !== o.hlc)) return false;
  if ((r.thread_id ?? null) !== threadId) table.update(r, { thread_id: threadId });
  return true;
}

/** A merge: the vanished thread's records are the survivor's (every account's). */
export function mergeSyncThread(c: Ctx, into: number, from: number): void {
  const table = T(c, "sync_local");
  for (const r of table.by("fk_thread_id", from)) table.update(r, { thread_id: into });
}

/** Oldest first: the ones written before `now - maxAgeMs`, then the oldest past `max`; a walk of about what goes. */
export function pruneSyncWaiting(c: Ctx, acct: string, o: { now: number; maxAgeMs?: number; max?: number; limit: number }): { dropped: number; more: boolean } {
  const order = indexOf(c).waiting.get(acct);
  if (!order) return { dropped: 0, more: false };
  const before = o.now - (o.maxAgeMs ?? SYNC_WAITING_MS);
  const over = order.live.size - (o.max ?? SYNC_WAITING_MAX);
  // the walk goes one past the limit, to say whether more are due
  const due = order.oldest(o.limit + 1, (e, i) => (e.at as number) < before || i < over);
  const gone = due.slice(0, o.limit);
  const table = T(c, "sync_local");
  for (const e of gone) deleteRecord(c, table.rows.get(e.key)!);
  return { dropped: gone.length, more: due.length > o.limit };
}

/** Plan 420: waiting acts by clock: the expired (before `before`), then the oldest past the cap; a walk of about what goes. */
export function pruneSyncActs(c: Ctx, acct: string, o: { before: string; max?: number; limit: number }): { dropped: number; more: boolean } {
  const order = indexOf(c).acts.get(acct);
  if (!order) return { dropped: 0, more: false };
  const over = order.live.size - (o.max ?? SYNC_ACTS_WAITING_MAX);
  const due = order.oldest(o.limit + 1, (e, i) => e.at < o.before || i < over);
  const gone = due.slice(0, o.limit);
  const table = T(c, "sync_local");
  for (const e of gone) deleteRecord(c, table.rows.get(e.key)!);
  return { dropped: gone.length, more: due.length > o.limit };
}

/** at most `limit` of a table's keys for an account, read off its index without the rest */
function firstKeys(c: Ctx, table: string, acct: string, limit: number): Key[] {
  const keys: Key[] = [];
  for (const k of T(c, table).keysBy("acct", acct)) {
    if (keys.length === limit) break;
    keys.push(k);
  }
  return keys;
}

export function clearSyncAccount(c: Ctx, acct: string, limit: number): { more: boolean } {
  const state = T(c, "sync_state");
  for (const r of state.by("acct", acct)) state.deleteRow(r);
  // a slice's keys, then their deletes (never the account's rows gathered first)
  const queued = firstKeys(c, "sync_outbox", acct, limit);
  for (const k of queued) T(c, "sync_outbox").delete(k);
  const records = firstKeys(c, "sync_local", acct, limit);
  const mirror = T(c, "sync_local");
  for (const k of records) deleteRecord(c, mirror.rows.get(k)!);
  return { more: queued.length === limit || records.length === limit };
}
