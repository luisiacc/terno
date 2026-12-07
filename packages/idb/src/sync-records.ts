import { checkMirrorWrite, checkOutboxWrite, indexedAnchors, newerClock, SYNC_WAITING_MAX, SYNC_WAITING_MS, type SyncChange, type SyncMirrorWrite, type SyncOutboxEntry, type SyncOutboxRef, type SyncOutboxWrite, type SyncPage, type SyncRecord, type SyncStateWrite } from "@terno/store";
import { T, type Ctx, type R } from "./mail";
import type { Key, MemDb, Row } from "./mem";

/**
 * Plan 320 §5.3 on IndexedDB (version 45), like SQL's (packages/db/src/sync-records.ts). SQL's `sync_anchor` and its
 * triggers are derived state here: the waiting records' anchors, each kind's keys in order and each account's queued
 * pushes in order, kept in memory as rows change (undo and loading included), as `ClosedOrder` is. A store command that
 * changes a synced thing calls `writeSyncChange` inside its own unit: one MemDb transaction, then one IndexedDB
 * transaction for all of it.
 */

const SEP = "\u0000";
const waits = (r: Row | undefined): r is R => !!r && r.thread_id == null && r.anchors != null;
const bucketOf = (r: Row): string => `${r.acct as string}${SEP}${r.kind as string}`;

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

class SyncIndex {
  /** acct + message key → the waiting records anchored there */
  readonly anchors = new Map<string, Set<Key>>();
  /** acct → its waiting records */
  readonly waiting = new Map<string, Set<Key>>();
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
      if (waits(prev)) this.unwait(table.keyOfRow(prev), prev);
      if (waits(row)) this.wait(table.keyOfRow(row), row);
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

  private wait(k: Key, r: R): void {
    add(this.waiting, r.acct as string, k);
    for (const a of indexedAnchors(JSON.parse(r.anchors as string) as string[])) add(this.anchors, `${r.acct as string}${SEP}${a}`, k);
  }

  private unwait(k: Key, r: R): void {
    drop(this.waiting, r.acct as string, k);
    for (const a of indexedAnchors(JSON.parse(r.anchors as string) as string[])) drop(this.anchors, `${r.acct as string}${SEP}${a}`, k);
  }

  order(acct: string, kind: string): string[] {
    const bucket = `${acct}${SEP}${kind}`;
    let keys = this.orders.get(bucket);
    if (!keys) this.orders.set(bucket, (keys = this.db.table<R>("sync_local").by("kind", acct, kind).map((r) => r.stable_key as string).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))));
    return keys;
  }
}

function add(m: Map<string, Set<Key>>, k: string, v: Key): void {
  let s = m.get(k);
  if (!s) m.set(k, (s = new Set()));
  s.add(v);
}

function drop(m: Map<string, Set<Key>>, k: string, v: Key): void {
  const s = m.get(k);
  if (!s) return;
  s.delete(v);
  if (!s.size) m.delete(k);
}

const indexes = new WeakMap<MemDb, SyncIndex>();

/** Before the tables load, so the index sees every row. */
export function installSyncIndex(db: MemDb): void {
  indexes.set(db, new SyncIndex(db));
}

const indexOf = (c: Ctx): SyncIndex => indexes.get(c.db)!;

const toRecord = (r: R): SyncRecord => ({ kind: r.kind, key: r.stable_key, hlc: r.hlc, deleted: r.deleted === 1, value: r.value, holds: r.holds, threadId: r.thread_id ?? null, anchors: r.anchors == null ? null : (JSON.parse(r.anchors) as string[]), updatedAt: r.updated_at });
const byKey = (a: SyncRecord, b: SyncRecord): number => (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : a.key < b.key ? -1 : a.key > b.key ? 1 : 0);

export function getSyncRecord(c: Ctx, acct: string, kind: string, key: string): SyncRecord | null {
  const r = T(c, "sync_local").get(acct, kind, key);
  return r ? toRecord(r) : null;
}

export function getSyncRecords(c: Ctx, acct: string, keys: readonly { kind: string; key: string }[]): SyncRecord[] {
  const table = T(c, "sync_local");
  return keys.flatMap((k) => {
    const r = table.get(acct, k.kind, k.key);
    return r ? [toRecord(r)] : [];
  });
}

export function listSyncKind(c: Ctx, acct: string, kind: string, after: string | null, limit: number): SyncRecord[] {
  const keys = indexOf(c).order(acct, kind);
  // the first key past `after`
  let lo = 0, hi = keys.length;
  while (after !== null && lo < hi) {
    const mid = (lo + hi) >> 1;
    if (keys[mid]! <= after) lo = mid + 1;
    else hi = mid;
  }
  const table = T(c, "sync_local");
  return keys.slice(lo, lo + limit).map((k) => toRecord(table.get(acct, kind, k)!));
}

export function syncRecordsOfThread(c: Ctx, acct: string, threadId: number): SyncRecord[] {
  return T(c, "sync_local").by("fk_thread_id", threadId).filter((r) => r.acct === acct).map(toRecord).sort(byKey);
}

function putOne(c: Ctx, acct: string, w: SyncMirrorWrite, now: number): boolean {
  checkMirrorWrite(w);
  const table = T(c, "sync_local");
  const current = table.get(acct, w.kind, w.key);
  if (current && !newerClock(w.hlc, current.hlc)) return false;
  let thread = w.threadId === undefined ? (current?.thread_id ?? null) : w.threadId;
  if (thread !== null && w.threadId !== undefined && !T(c, "threads").has(thread)) thread = null;
  table.put({ acct, kind: w.kind, stable_key: w.key, hlc: w.hlc, deleted: w.deleted ? 1 : 0, value: w.value, holds: w.holds, thread_id: thread, anchors: w.anchors == null ? null : JSON.stringify(w.anchors), updated_at: now });
  return true;
}

export const putSyncRecords = (c: Ctx, acct: string, writes: readonly SyncMirrorWrite[], now: number): boolean[] => writes.map((w) => putOne(c, acct, w, now));

function writeState(c: Ctx, acct: string, writes: readonly SyncStateWrite[]): void {
  const table = T(c, "sync_state");
  for (const w of writes) {
    if (!w.k) throw new Error("A sync state value needs a key");
    if (w.v === null) table.delete(acct, w.k);
    else table.put({ acct, k: w.k, v: w.v });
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

/** What a local change writes beside its own rows, inside the command's unit (see packages/db's). */
export function writeSyncChange(c: Ctx, change: SyncChange): { applied: boolean[]; queued: SyncOutboxRef[] } {
  const applied = (change.mirror ?? []).map((w) => putOne(c, change.acct, w, change.now));
  const queued = enqueueSyncOutbox(c, change.acct, change.outbox ?? [], change.now);
  writeState(c, change.acct, change.state ?? []);
  return { applied, queued };
}

/** Plan 348: a store command's result, and the records layer's write for it in the same unit when `wrote` says it changed something. */
export function withSync<T>(c: Ctx, result: T, wrote: (result: T) => boolean, sync: SyncChange | null | undefined): T {
  if (sync && wrote(result)) writeSyncChange(c, sync);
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

export const countSyncOutbox = (c: Ctx, acct: string): number => T(c, "sync_outbox").count("acct", acct);

export function waitingSyncRecords(c: Ctx, acct: string, msgKeys: readonly string[]): SyncRecord[] {
  const index = indexOf(c);
  const found = new Set<Key>();
  for (const m of msgKeys) for (const k of index.anchors.get(`${acct}${SEP}${m}`) ?? []) found.add(k);
  const table = T(c, "sync_local");
  return [...found].map((k) => toRecord(table.rows.get(k)!)).sort(byKey);
}

export function bindSyncThread(c: Ctx, acct: string, kind: string, key: string, threadId: number | null): boolean {
  if (threadId !== null && !T(c, "threads").has(threadId)) return false;
  const table = T(c, "sync_local");
  const r = table.get(acct, kind, key);
  if (!r) return false;
  if ((r.thread_id ?? null) !== threadId) table.update(r, { thread_id: threadId });
  return true;
}

/** A merge: the vanished thread's records are the survivor's (every account's). */
export function mergeSyncThread(c: Ctx, into: number, from: number): void {
  const table = T(c, "sync_local");
  for (const r of table.by("fk_thread_id", from)) table.update(r, { thread_id: into });
}

export function pruneSyncWaiting(c: Ctx, acct: string, o: { now: number; maxAgeMs?: number; max?: number; limit: number }): { dropped: number; more: boolean } {
  const table = T(c, "sync_local");
  const before = o.now - (o.maxAgeMs ?? SYNC_WAITING_MS);
  const max = o.max ?? SYNC_WAITING_MAX;
  // oldest first: the old ones, then the oldest past the cap
  const waiting = [...(indexOf(c).waiting.get(acct) ?? [])].map((k) => table.rows.get(k)!).sort((a, b) => a.updated_at - b.updated_at);
  const old = waiting.findIndex((r) => r.updated_at >= before);
  const due = Math.max(old === -1 ? waiting.length : old, waiting.length - max);
  const gone = waiting.slice(0, Math.min(due, o.limit));
  for (const r of gone) table.deleteRow(r);
  return { dropped: gone.length, more: due > o.limit };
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
  for (const k of records) mirror.deleteRow(mirror.rows.get(k)!);
  return { more: queued.length === limit || records.length === limit };
}
