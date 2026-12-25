import { checkMirrorWrite, checkOutboxWrite, newerClock, SYNC_ACT_KIND, SYNC_ACTS_WAITING_MAX, SYNC_WAITING_MAX, SYNC_WAITING_MS, syncForThreads, type SyncChange, type SyncMirrorWrite, type SyncOutboxEntry, type SyncOutboxRef, type SyncOutboxWrite, type SyncPage, type SyncRecord, type SyncStateWrite, wonPushes } from "@terno/store";
import type { Db } from "./sqlite";

/**
 * Plan 320 §5.3 on SQLite (v89): see packages/store/src/sync-records.ts. The anchors' index (`sync_anchor`) is kept by
 * triggers from `sync_local`, so nothing here writes it. A store command that changes a synced thing calls
 * `writeSyncChange` inside its own `db.tx`: its rows, its undo and its outbox entry commit together.
 */

interface Raw {
  kind: string;
  stable_key: string;
  hlc: string;
  deleted: number;
  value: string;
  holds: string;
  thread_id: number | null;
  anchors: string | null;
  updated_at: number;
}

const COLUMNS = "kind, stable_key, hlc, deleted, value, holds, thread_id, anchors, updated_at";
const OF_L = COLUMNS.split(", ").map((c) => `l.${c}`).join(", ");

const toRecord = (r: Raw): SyncRecord => ({ kind: r.kind, key: r.stable_key, hlc: r.hlc, deleted: r.deleted === 1, value: r.value, holds: r.holds, threadId: r.thread_id, anchors: r.anchors === null ? null : (JSON.parse(r.anchors) as string[]), updatedAt: r.updated_at });

export function getSyncRecord(db: Db, acct: string, kind: string, key: string): SyncRecord | null {
  const r = db.get<Raw>(`SELECT ${COLUMNS} FROM sync_local WHERE acct = ? AND kind = ? AND stable_key = ?`, acct, kind, key);
  return r ? toRecord(r) : null;
}

export function getSyncRecords(db: Db, acct: string, keys: readonly { kind: string; key: string }[]): SyncRecord[] {
  if (!keys.length) return [];
  return db
    .all<Raw>(`SELECT ${OF_L} FROM json_each(?) j CROSS JOIN sync_local l ON l.acct = ? AND l.kind = j.value ->> 0 AND l.stable_key = j.value ->> 1`, JSON.stringify(keys.map((k) => [k.kind, k.key])), acct)
    .map(toRecord);
}

export function listSyncKind(db: Db, acct: string, kind: string, after: string | null, limit: number): SyncRecord[] {
  return db
    .all<Raw>(`SELECT ${COLUMNS} FROM sync_local WHERE acct = ? AND kind = ?${after === null ? "" : " AND stable_key > ?"} ORDER BY stable_key LIMIT ?`, acct, kind, ...(after === null ? [] : [after]), limit)
    .map(toRecord);
}

export function syncRecordsOfThread(db: Db, acct: string, threadId: number): SyncRecord[] {
  return db.all<Raw>(`SELECT ${COLUMNS} FROM sync_local INDEXED BY sync_local_thread WHERE thread_id = ? AND acct = ? ORDER BY kind, stable_key`, threadId, acct).map(toRecord);
}

/** Newest clock wins: one record, inside the caller's transaction. A binding to a thread that's gone reads as none. */
function putOne(db: Db, acct: string, w: SyncMirrorWrite, now: number): boolean {
  checkMirrorWrite(w);
  const current = db.get<{ hlc: string; thread_id: number | null }>("SELECT hlc, thread_id FROM sync_local WHERE acct = ? AND kind = ? AND stable_key = ?", acct, w.kind, w.key);
  if (current && !w.replace && !newerClock(w.hlc, current.hlc)) return false;
  let thread = w.threadId === undefined ? (current?.thread_id ?? null) : w.threadId;
  if (thread !== null && w.threadId !== undefined && !db.get("SELECT 1 FROM threads WHERE id = ?", thread)) thread = null;
  const anchors = w.anchors == null ? null : JSON.stringify(w.anchors);
  db.run(
    `INSERT INTO sync_local (acct, ${COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (acct, kind, stable_key) DO UPDATE SET hlc = excluded.hlc, deleted = excluded.deleted, value = excluded.value, holds = excluded.holds, thread_id = excluded.thread_id, anchors = excluded.anchors, updated_at = excluded.updated_at`,
    acct, w.kind, w.key, w.hlc, w.deleted ? 1 : 0, w.value, w.holds, thread, anchors, now,
  );
  return true;
}

export function putSyncRecords(db: Db, acct: string, writes: readonly SyncMirrorWrite[], now: number): boolean[] {
  return db.tx(() => writes.map((w) => putOne(db, acct, w, now)));
}

function writeState(db: Db, acct: string, writes: readonly SyncStateWrite[]): void {
  for (const w of writes) {
    if (!w.k) throw new Error("A sync state value needs a key");
    if (w.v === null) db.run("DELETE FROM sync_state WHERE acct = ? AND k = ?", acct, w.k);
    else if (w.ifNewer) db.run("INSERT INTO sync_state (acct, k, v) VALUES (?, ?, ?) ON CONFLICT (acct, k) DO UPDATE SET v = excluded.v WHERE excluded.v > sync_state.v OR sync_state.v NOT LIKE '\"%\"'", acct, w.k, w.v);
    else db.run("INSERT INTO sync_state (acct, k, v) VALUES (?, ?, ?) ON CONFLICT (acct, k) DO UPDATE SET v = excluded.v", acct, w.k, w.v);
  }
}

export function setSyncState(db: Db, acct: string, writes: readonly SyncStateWrite[]): void {
  db.tx(() => writeState(db, acct, writes));
}

export const getSyncState = (db: Db, acct: string, k: string): string | null => db.get<{ v: string }>("SELECT v FROM sync_state WHERE acct = ? AND k = ?", acct, k)?.v ?? null;

export const allSyncState = (db: Db, acct: string): Map<string, string> => new Map(db.all<{ k: string; v: string }>("SELECT k, v FROM sync_state WHERE acct = ? ORDER BY k", acct).map((r) => [r.k, r.v]));

/** A pulled page: its records, its cursors and its clock in one transaction. */
export function applySyncPage(db: Db, acct: string, page: SyncPage, now: number): boolean[] {
  return db.tx(() => {
    const applied = page.mirror.map((w) => putOne(db, acct, w, now));
    writeState(db, acct, page.state);
    return applied;
  });
}

/**
 * Queues pushes inside the caller's transaction: one row per record, a newer edit moving its version on. An older clock
 * than the one queued leaves the queued push as it is (its version is the answer): a stale write never replaces a newer
 * unsent edit.
 */
export function enqueueSyncOutbox(db: Db, acct: string, items: readonly SyncOutboxWrite[], now: number): SyncOutboxRef[] {
  return items.map((w) => {
    checkOutboxWrite(w);
    const written = db.get<{ version: number }>(
      `INSERT INTO sync_outbox (acct, kind, stable_key, hlc, version, payload, created_at) VALUES (?, ?, ?, ?, 1, ?, ?)
       ON CONFLICT (acct, kind, stable_key) DO UPDATE SET hlc = excluded.hlc, payload = excluded.payload, version = version + 1
       WHERE excluded.hlc >= sync_outbox.hlc
       RETURNING version`,
      acct, w.kind, w.key, w.hlc, w.payload, now,
    );
    const version = written?.version ?? db.get<{ version: number }>("SELECT version FROM sync_outbox WHERE acct = ? AND kind = ? AND stable_key = ?", acct, w.kind, w.key)!.version;
    return { kind: w.kind, key: w.key, version };
  });
}

/**
 * What a local change writes beside its own rows: the mirror (newest clock wins), the outbox and state. Called inside the
 * command's transaction, so the change, its undo and its push commit or roll back together. A push whose record's mirror
 * write lost (a newer record is here already) isn't queued: an older value never goes up, and a newer unsent edit's push
 * stays as it is (plan 348's code review, G1).
 */
export function writeSyncChange(db: Db, change: SyncChange): { applied: boolean[]; queued: SyncOutboxRef[] } {
  return db.tx(() => {
    const applied = (change.mirror ?? []).map((w) => putOne(db, change.acct, w, change.now));
    const queued = enqueueSyncOutbox(db, change.acct, wonPushes(change, applied), change.now);
    writeState(db, change.acct, change.state ?? []);
    return { applied, queued };
  });
}

/**
 * Plan 348: a store command and the records layer's write for it in one transaction; the write only when `wrote` says the
 * command changed something (a mute already there, or a full list, pushes nothing).
 */
export function withSync<T>(db: Db, run: () => T, wrote: (result: T) => boolean, sync: SyncChange | null | undefined): T {
  if (!sync) return run();
  return db.tx(() => {
    const result = run();
    if (wrote(result)) writeSyncChange(db, sync);
    return result;
  });
}

/** `withSync` for a thread command: the records of the threads it changed only (`syncForThreads`, A11) */
export function withThreadSync<T>(db: Db, run: () => T, threads: (result: T) => readonly number[], sync: SyncChange | null | undefined): T {
  if (!sync) return run();
  return db.tx(() => {
    const result = run();
    const narrowed = syncForThreads(sync, threads(result));
    if (narrowed) writeSyncChange(db, narrowed);
    return result;
  });
}

export function nextSyncOutbox(db: Db, acct: string, limit: number): SyncOutboxEntry[] {
  return db
    .all<{ kind: string; stable_key: string; hlc: string; version: number; payload: string; created_at: number }>("SELECT kind, stable_key, hlc, version, payload, created_at FROM sync_outbox INDEXED BY sync_outbox_order WHERE acct = ? ORDER BY id LIMIT ?", acct, limit)
    .map((r) => ({ kind: r.kind, key: r.stable_key, hlc: r.hlc, version: r.version, payload: r.payload, createdAt: r.created_at }));
}

export function ackSyncOutbox(db: Db, acct: string, refs: readonly SyncOutboxRef[]): number {
  return db.tx(() => refs.reduce((n, r) => n + db.run("DELETE FROM sync_outbox WHERE acct = ? AND kind = ? AND stable_key = ? AND version = ?", acct, r.kind, r.key, r.version).changes, 0));
}

export function restampSyncOutbox(db: Db, acct: string, items: readonly (SyncOutboxRef & { hlc: string })[], state: readonly SyncStateWrite[] = []): number {
  return db.tx(() => {
    let n = 0;
    for (const i of items) {
      if (!i.hlc) throw new Error("A restamp needs a clock");
      const old = db.get<{ hlc: string }>("SELECT hlc FROM sync_outbox WHERE acct = ? AND kind = ? AND stable_key = ? AND version = ?", acct, i.kind, i.key, i.version);
      if (!old) continue;
      db.run("UPDATE sync_outbox SET hlc = ? WHERE acct = ? AND kind = ? AND stable_key = ?", i.hlc, acct, i.kind, i.key);
      // the mirror's own copy, unless a newer record was applied over it meanwhile
      db.run("UPDATE sync_local SET hlc = ? WHERE acct = ? AND kind = ? AND stable_key = ? AND hlc = ?", i.hlc, acct, i.kind, i.key, old.hlc);
      n++;
    }
    writeState(db, acct, state);
    return n;
  });
}

export function queuedSyncOutbox(db: Db, acct: string, refs: readonly { kind: string; key: string }[]): SyncOutboxRef[] {
  if (!refs.length) return [];
  // one seek of the queue's (acct, kind, stable_key) key a record
  return db
    .all<{ kind: string; stable_key: string; version: number }>(`SELECT o.kind, o.stable_key, o.version FROM json_each(?) j CROSS JOIN sync_outbox o ON o.acct = ? AND o.kind = j.value ->> 0 AND o.stable_key = j.value ->> 1`, JSON.stringify(refs.map((r) => [r.kind, r.key])), acct)
    .map((r) => ({ kind: r.kind, key: r.stable_key, version: r.version }));
}

/** Mirror rows dropped whatever their clock (the anchors' index follows by trigger) */
export function forgetSyncRecords(db: Db, acct: string, refs: readonly { kind: string; key: string }[]): number {
  return db.tx(() => refs.reduce((n, r) => n + db.run("DELETE FROM sync_local WHERE acct = ? AND kind = ? AND stable_key = ?", acct, r.kind, r.key).changes, 0));
}

export const countSyncOutbox = (db: Db, acct: string): number => db.get<{ n: number }>("SELECT COUNT(*) AS n FROM sync_outbox INDEXED BY sync_outbox_order WHERE acct = ?", acct)!.n;

export function waitingSyncRecords(db: Db, acct: string, msgKeys: readonly string[]): SyncRecord[] {
  if (!msgKeys.length) return [];
  // one seek of the anchors' key a message key, then its record (CROSS JOIN: never the account's anchors walked a key)
  return db
    .all<Raw>(
      `SELECT DISTINCT ${OF_L} FROM json_each(?) j CROSS JOIN sync_anchor a ON a.acct = ? AND a.msg_key = j.value
       CROSS JOIN sync_local l ON l.acct = a.acct AND l.kind = a.kind AND l.stable_key = a.stable_key
       WHERE l.thread_id IS NULL ORDER BY l.kind, l.stable_key`,
      JSON.stringify([...new Set(msgKeys)]),
      acct,
    )
    .map(toRecord);
}

export function bindSyncThread(db: Db, acct: string, kind: string, key: string, threadId: number | null, o: { hlc?: string } = {}): boolean {
  return db.tx(() => {
    if (threadId !== null && !db.get("SELECT 1 FROM threads WHERE id = ?", threadId)) return false;
    // plan 420: a delayed bind binds only the clock it applied (a newer record that came meanwhile still waits for its own)
    const at = o.hlc === undefined ? "" : " AND hlc = ?";
    return db.run(`UPDATE sync_local SET thread_id = ? WHERE acct = ? AND kind = ? AND stable_key = ?${at}`, threadId, acct, kind, key, ...(o.hlc === undefined ? [] : [o.hlc])).changes > 0;
  });
}

/** A merge: the vanished thread's records are the survivor's (every account's). */
export function mergeSyncThread(db: Db, into: number, from: number): void {
  db.run("UPDATE sync_local SET thread_id = ? WHERE thread_id = ?", into, from);
}

export function pruneSyncWaiting(db: Db, acct: string, o: { now: number; maxAgeMs?: number; max?: number; limit: number }): { dropped: number; more: boolean } {
  return db.tx(() => {
    const before = o.now - (o.maxAgeMs ?? SYNC_WAITING_MS);
    const max = o.max ?? SYNC_WAITING_MAX;
    // plan 420: acts keep their own bound (`pruneSyncActs`)
    const waiting = `FROM sync_local INDEXED BY sync_local_waiting WHERE acct = ? AND thread_id IS NULL AND anchors IS NOT NULL AND kind <> '${SYNC_ACT_KIND}'`;
    // the old ones, then the oldest past the cap (counted after the old ones went), oldest first
    const old = db.all<{ kind: string; stable_key: string }>(`SELECT kind, stable_key ${waiting} AND updated_at < ? ORDER BY updated_at LIMIT ?`, acct, before, o.limit + 1);
    let gone = old.slice(0, o.limit);
    let more = old.length > o.limit;
    if (!more) {
      const over = db.get<{ n: number }>(`SELECT COUNT(*) AS n ${waiting}`, acct)!.n - gone.length - max;
      if (over > 0) {
        const room = o.limit - gone.length;
        const oldest = db.all<{ kind: string; stable_key: string }>(`SELECT kind, stable_key ${waiting} AND updated_at >= ? ORDER BY updated_at LIMIT ?`, acct, before, Math.min(over, room));
        gone = gone.concat(oldest);
        more = over > room;
      }
    }
    for (const r of gone) db.run("DELETE FROM sync_local WHERE acct = ? AND kind = ? AND stable_key = ?", acct, r.kind, r.stable_key);
    return { dropped: gone.length, more };
  });
}

/** Plan 420: waiting acts by clock (`sync_local_acts_waiting`): the expired, then the oldest past the cap, oldest first. */
export function pruneSyncActs(db: Db, acct: string, o: { before: string; max?: number; limit: number }): { dropped: number; more: boolean } {
  return db.tx(() => {
    const max = o.max ?? SYNC_ACTS_WAITING_MAX;
    const waiting = `FROM sync_local INDEXED BY sync_local_acts_waiting WHERE acct = ? AND kind = '${SYNC_ACT_KIND}' AND thread_id IS NULL AND anchors IS NOT NULL`;
    const old = db.all<{ kind: string; stable_key: string }>(`SELECT kind, stable_key ${waiting} AND hlc < ? ORDER BY hlc LIMIT ?`, acct, o.before, o.limit + 1);
    let gone = old.slice(0, o.limit);
    let more = old.length > o.limit;
    if (!more) {
      const over = db.get<{ n: number }>(`SELECT COUNT(*) AS n ${waiting}`, acct)!.n - gone.length - max;
      if (over > 0) {
        const room = o.limit - gone.length;
        gone = gone.concat(db.all<{ kind: string; stable_key: string }>(`SELECT kind, stable_key ${waiting} AND hlc >= ? ORDER BY hlc LIMIT ?`, acct, o.before, Math.min(over, room)));
        more = over > room;
      }
    }
    for (const r of gone) db.run("DELETE FROM sync_local WHERE acct = ? AND kind = ? AND stable_key = ?", acct, r.kind, r.stable_key);
    return { dropped: gone.length, more };
  });
}

export function clearSyncAccount(db: Db, acct: string, limit: number): { more: boolean } {
  return db.tx(() => {
    db.run("DELETE FROM sync_state WHERE acct = ?", acct);
    const outbox = db.run("DELETE FROM sync_outbox WHERE id IN (SELECT id FROM sync_outbox INDEXED BY sync_outbox_order WHERE acct = ? LIMIT ?)", acct, limit).changes;
    const mirror = db.run("DELETE FROM sync_local WHERE rowid IN (SELECT rowid FROM sync_local WHERE acct = ? LIMIT ?)", acct, limit).changes;
    return { more: outbox === limit || mirror === limit };
  });
}
