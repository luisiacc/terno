/**
 * Plan 320 §5.3: the records layer's local store, both stores' (SQLite v89, IndexedDB 45). Everything is keyed by the Terno
 * account (`acct`, its id as a string), never by a mail account: signing in to another Terno account on the same Mac never
 * uploads one account's records into the other (§3.5), and signing out clears one account's rows (`clearAccount`).
 *
 * - `sync_local`, the one local mirror: (acct, kind, stable key) → the newest clock applied or written, live or deleted, the
 *   raw value kept whole (fields a newer release added survive an older Mac's edit, §5.1), `holds`, and for thread records
 *   (§5.2a) the local thread or none, and the anchors. A thread record with no local thread **waits** for its mail: found by
 *   its anchors (`waiting`), bounded by `pruneWaiting`. A merge moves a thread's records to the survivor; a record whose
 *   thread goes (its mail removed, or its account) loses the binding and waits again.
 * - `sync_outbox`, the pushes not yet acknowledged: one row per record, its `version` moving on with every local edit, so an
 *   acknowledgement of an older version leaves a newer edit queued.
 * - `sync_state`, small values per account: cursors, seeded families, kinds learned, the join snapshot, the clock.
 *
 * Atomicity (§5.3): a local change, its undo and its outbox entry in one transaction; a pulled page, its clocks and its
 * cursor in one. Every value here is computed before the call (WebCrypto runs before an IndexedDB transaction opens), and
 * each method is one transaction. A store command that changes a synced thing takes a `SyncChange` and writes it in its own
 * transaction through the adapters' `writeSyncChange` (packages/db/src/sync-records.ts, packages/idb/src/sync-records.ts).
 */

/** Plan 320 §5.2a: thread records waiting for their mail, per Terno account, at most (the oldest go first). */
export const SYNC_WAITING_MAX = 10_000;
/** …and for at most this long since they were applied. */
export const SYNC_WAITING_MS = 30 * 86_400_000;
/**
 * Plan 420 (revision 8): the person's acts on AI rows (plan 320 §6's `act`) wait for their row while they live, apart from
 * the bound above: their own expiry, by their clock (`pruneWaitingActs`), and their own count, so other kinds' waiting
 * records never push a completion out. `pruneWaiting` leaves them.
 */
export const SYNC_ACT_KIND = "act";
export const SYNC_ACTS_WAITING_MAX = 10_000;
/** The anchors of a record that are looked up (the earliest key and the 19 newest, §5.2a); more are kept, not indexed. */
export const SYNC_ANCHORS_INDEXED = 20;

/** A record as the mirror holds it. */
export interface SyncRecord {
  kind: string;
  key: string;
  /** the hybrid clock, sortable as a string (§5.2) */
  hlc: string;
  deleted: boolean;
  /** the raw value (JSON) as last applied or written, whole */
  value: string;
  /** the mail account's `holds` token (base64url), or "" for an account-wide record */
  holds: string;
  /** the local thread a thread record applies to; null: none (waiting for its mail, when it has anchors) */
  threadId: number | null;
  /** a thread record's anchors: stable message keys, the earliest first; null for every other record */
  anchors: string[] | null;
  updatedAt: number;
}

/** A write to the mirror. `threadId` absent keeps the record's binding; a thread that's gone reads as none (it waits). */
export interface SyncMirrorWrite {
  kind: string;
  key: string;
  hlc: string;
  deleted: boolean;
  value: string;
  holds: string;
  threadId?: number | null;
  anchors?: string[] | null;
  /** written whatever clock the mirror's row has: a fresh epoch's record over an older epoch's row (plan 348's code review, A10) */
  replace?: boolean;
}

/** A record to push: `payload` is what the engine seals (the value and what it needs: holds, deleted, expiry, thread mark). */
export interface SyncOutboxWrite {
  kind: string;
  key: string;
  hlc: string;
  payload: string;
}

/** A queued push, as `next` reads it. */
export interface SyncOutboxEntry extends SyncOutboxWrite {
  /** moves on with every local edit of the record; an acknowledgement names it */
  version: number;
  /** when the record was first queued (the order: oldest first) */
  createdAt: number;
}

/** A queued push named exactly. */
export interface SyncOutboxRef {
  kind: string;
  key: string;
  version: number;
}

/** A state value (JSON) per account; null deletes it. `ifNewer`: keep the existing value when it sorts newer (monotonic HLC writes). */
export interface SyncStateWrite {
  k: string;
  v: string | null;
  ifNewer?: boolean;
}

/** What a local change writes beside its own rows, in the same transaction. */
export interface SyncChange {
  acct: string;
  mirror?: readonly SyncMirrorWrite[];
  outbox?: readonly SyncOutboxWrite[];
  state?: readonly SyncStateWrite[];
  now: number;
}

/** What a pulled page writes, in one transaction: the records (newest clock wins) and the cursors and clock it moved. */
export interface SyncPage {
  mirror: readonly SyncMirrorWrite[];
  state: readonly SyncStateWrite[];
}

export interface SyncRecordsStore {
  get(acct: string, kind: string, key: string): Promise<SyncRecord | null>;
  /** the ones that exist, in no particular order */
  getMany(acct: string, keys: readonly { kind: string; key: string }[]): Promise<SyncRecord[]>;
  /** A kind's records by stable key, strictly after `after`, at most `limit` (the first upload's pages, a kind's seed) */
  listByKind(acct: string, kind: string, after: string | null, limit: number): Promise<SyncRecord[]>;
  /** the records bound to a local thread (a thread's state folds all of them, §5.2a) */
  byThread(acct: string, threadId: number): Promise<SyncRecord[]>;
  /** Writes each record only if its clock is newer than the mirror's (or it's new); which ones were written, in order */
  put(acct: string, writes: readonly SyncMirrorWrite[], now: number): Promise<boolean[]>;
  /** A pulled page, all or nothing: its records (newest clock wins) and its state writes. Which records were written */
  applyPage(acct: string, page: SyncPage, now: number): Promise<boolean[]>;
  /** A local change of the records layer's own (no other rows), in one transaction; what the mirror took and the versions queued */
  writeLocal(change: SyncChange): Promise<{ applied: boolean[]; queued: SyncOutboxRef[] }>;
  /** The waiting thread records any of these message keys is an anchor of (each once) */
  waiting(acct: string, msgKeys: readonly string[]): Promise<SyncRecord[]>;
  /**
   * Binds a record to its local thread (null: none, so it waits again). False: no such record, or the thread is gone; with
   * `hlc` (plan 420: a delayed bind binds only the clock it applied), also when the record is at another clock now
   */
  bindThread(acct: string, kind: string, key: string, threadId: number | null, o?: { hlc?: string }): Promise<boolean>;
  /**
   * Drops waiting records applied before `now - maxAgeMs`, then the oldest past `max`; at most `limit` in one call. How many
   * went, and whether more would. Acts (`SYNC_ACT_KIND`) are left to `pruneWaitingActs`.
   */
  pruneWaiting(acct: string, o: { now: number; maxAgeMs?: number; max?: number; limit: number }): Promise<{ dropped: number; more: boolean }>;
  /**
   * Plan 420: drops waiting acts whose clock is before `before` (an expired one's), then the oldest by clock past `max`
   * (`SYNC_ACTS_WAITING_MAX`); at most `limit` in one call. How many went, and whether more would.
   */
  pruneWaitingActs(acct: string, o: { before: string; max?: number; limit: number }): Promise<{ dropped: number; more: boolean }>;
  /**
   * Plan 475 stage 5 (Astra's review, 12): these mirror rows dropped, whatever their clock (records the server no longer
   * holds and nothing here needs: the caller decides); a waiting record's anchors go with it. How many went.
   */
  forget(acct: string, refs: readonly { kind: string; key: string }[]): Promise<number>;

  outbox: {
    /**
     * Queues these (one row per record: a newer or equal clock replaces the queued one and moves its version on, an older
     * one leaves it as it is); the versions queued
     */
    enqueue(acct: string, items: readonly SyncOutboxWrite[], now: number): Promise<SyncOutboxRef[]>;
    /** the oldest queued first, at most `limit` */
    next(acct: string, limit: number): Promise<SyncOutboxEntry[]>;
    /** Removes these if they're still at the version named (a newer edit stays queued); how many went */
    ack(acct: string, refs: readonly SyncOutboxRef[]): Promise<number>;
    /**
     * Plan 320 §5.2's `409 clock`: these queued pushes take their new clocks (if still at the version named), and so do the
     * mirror's own copies (the rows still at the old clock), with `state` (the clock's) in the same transaction. How many
     */
    restamp(acct: string, items: readonly (SyncOutboxRef & { hlc: string })[], state?: readonly SyncStateWrite[]): Promise<number>;
    count(acct: string): Promise<number>;
    /** Plan 475 stage 5 (Astra's review, 8): which of these records are still queued (not acknowledged), each at its version */
    queued(acct: string, refs: readonly { kind: string; key: string }[]): Promise<SyncOutboxRef[]>;
  };

  state: {
    get(acct: string, k: string): Promise<string | null>;
    /** every value the account has (a few dozen: cursors per `holds`, families, kinds) */
    all(acct: string): Promise<Map<string, string>>;
    set(acct: string, writes: readonly SyncStateWrite[]): Promise<void>;
  };

  /**
   * Signing out: the account's state first (so a half-cleared account pulls from the start again), then its queue and its
   * mirror, at most `limit` rows of each a call; another Terno account's rows are never touched.
   */
  clearAccount(acct: string, limit: number): Promise<{ more: boolean }>;
}

/** The store's checks of what it's given: a malformed write is refused (and the whole unit with it). */
export function checkMirrorWrite(w: SyncMirrorWrite): void {
  if (!w.kind || !w.key || !w.hlc) throw new Error("A sync record needs a kind, a key and a clock");
  if (typeof w.value !== "string" || typeof w.holds !== "string" || typeof w.deleted !== "boolean") throw new Error("A sync record's value and holds are text");
  if (w.anchors != null && (!Array.isArray(w.anchors) || w.anchors.some((a) => typeof a !== "string" || !a))) throw new Error("A sync record's anchors are message keys");
  if (w.threadId != null && !Number.isSafeInteger(w.threadId)) throw new Error("A sync record's thread is a thread id");
}

export function checkOutboxWrite(w: SyncOutboxWrite): void {
  if (!w.kind || !w.key || !w.hlc || typeof w.payload !== "string") throw new Error("A queued push needs a kind, a key, a clock and a payload");
}

/** The anchors looked up for a record: the first `SYNC_ANCHORS_INDEXED` distinct ones. */
export function indexedAnchors(anchors: readonly string[] | null | undefined): string[] {
  return [...new Set(anchors ?? [])].slice(0, SYNC_ANCHORS_INDEXED);
}

/** Newest clock wins (clocks sort as strings); an equal clock is the same write. */
export const newerClock = (incoming: string, current: string | null | undefined): boolean => current == null || incoming > current;

/**
 * A local change's pushes that go in the outbox: all but those whose record's mirror write in the same change lost (a newer
 * record is there already), so an older value is never queued over the newer one (plan 348's code review, G1). `applied`:
 * what each of `change.mirror` did, in order.
 */
export function wonPushes(change: SyncChange, applied: readonly boolean[]): readonly SyncOutboxWrite[] {
  const outbox = change.outbox ?? [];
  const lost = new Set((change.mirror ?? []).flatMap((m, i) => (applied[i] === false ? [`${m.kind}\u0000${m.key}`] : [])));
  return lost.size ? outbox.filter((o) => !lost.has(`${o.kind}\u0000${o.key}`)) : outbox;
}

/**
 * A thread command's records for only the threads it changed (plan 321's code review, A11): an exact Undo of two pins
 * deletes the one still as it was, so only its clear goes, never the other's over a newer pin. Its mirror rows are bound to
 * their threads (`threadId`); a push goes with its record. Null: nothing left.
 */
export function syncForThreads(change: SyncChange | null | undefined, threadIds: Iterable<number>): SyncChange | null {
  if (!change) return null;
  const keep = new Set(threadIds);
  const mirror = (change.mirror ?? []).filter((m) => m.threadId != null && keep.has(m.threadId));
  if (!mirror.length) return null;
  const records = new Set(mirror.map((m) => `${m.kind}\u0000${m.key}`));
  return { ...change, mirror, outbox: (change.outbox ?? []).filter((o) => records.has(`${o.kind}\u0000${o.key}`)) };
}
