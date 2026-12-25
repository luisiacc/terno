import type { StoredThreadDetail } from "@terno/store";
import type { Db } from "./sqlite";

export interface Stamp { changes: number; data_version: number; schema_version: number }
interface CacheEntry { detail: StoredThreadDetail; bytes: number }
interface CacheState { stamp: Stamp; entries: Map<number, CacheEntry>; totalBytes: number }

const caches = new WeakMap<Db, CacheState>();
const registered = new WeakSet<Db>();
const MAX_ENTRIES = 16;
const MAX_MESSAGES = 8192;
const MAX_BYTES = 16 * 2 ** 20;

function stamp(db: Db): Stamp {
  return db.get<Stamp>("SELECT total_changes() AS changes, data_version, schema_version FROM pragma_data_version, pragma_schema_version")!;
}
function same(a: Stamp, b: Stamp): boolean {
  return a.changes === b.changes && a.data_version === b.data_version && a.schema_version === b.schema_version;
}

/** True when `db` is still at the exact database stamp sampled earlier. */
export function isCurrentStamp(db: Db, expected: Stamp): boolean {
  return same(expected, stamp(db));
}

// Conservative admission accounting; stop before allocating a serialized image or private copy.
function measureBytes(detail: StoredThreadDetail): number | null {
  if (detail.messages.length > MAX_MESSAGES || detail.messages.some((m) => !Array.isArray(m.references) || m.references.some((r) => typeof r !== "string"))) return null;
  let bytes = 0;
  function visit(value: unknown, depth: number): boolean {
    if (depth > 32) return false;
    if (typeof value === "string") bytes += value.length * 2;
    else if (value && typeof value === "object") {
      bytes += 64;
      for (const key in value) {
        if (!Object.hasOwn(value, key)) continue;
        bytes += 16;
        if (bytes > MAX_BYTES || !visit((value as Record<string, unknown>)[key], depth + 1)) return false;
      }
    }
    return bytes <= MAX_BYTES;
  }
  return visit(detail, 0) ? bytes : null;
}

function copy(detail: StoredThreadDetail): StoredThreadDetail {
  return {
    thread: { ...detail.thread, categoryIds: [...detail.thread.categoryIds] },
    messages: detail.messages.map((m) => ({
      ...m, from: { ...m.from }, replyTo: m.replyTo.map((a) => ({ ...a })),
      to: m.to.map((a) => ({ ...a })), cc: m.cc.map((a) => ({ ...a })),
      references: [...m.references], attachments: m.attachments.map((a) => ({ ...a })),
    })),
    newsletterFrom: detail.newsletterFrom,
  };
}

function register(db: Db): void {
  if (registered.has(db)) return;
  registered.add(db);
  db.onClose(() => caches.delete(db));
}

function putEntry(db: Db, at: Stamp, id: number, detail: StoredThreadDetail, bytes: number): void {
  let state = caches.get(db);
  if (!state || !same(state.stamp, at)) {
    state = { stamp: at, entries: new Map(), totalBytes: 0 };
    caches.set(db, state);
  }
  const existing = state.entries.get(id);
  if (existing) {
    state.totalBytes -= existing.bytes;
    state.entries.delete(id);
  }
  state.entries.set(id, { detail: copy(detail), bytes });
  state.totalBytes += bytes;
  for (const [evicted, entry] of state.entries) {
    if (state.entries.size <= MAX_ENTRIES && state.totalBytes <= MAX_BYTES) break;
    if (evicted === id) continue;
    state.totalBytes -= entry.bytes;
    state.entries.delete(evicted);
  }
}

export interface ThreadSnapshot {
  /** True when `detail` was read cleanly at `stamp` with no concurrent commit between SELECTs. */
  valid: boolean;
  stamp: Stamp | null;
  detail: StoredThreadDetail | null;
}

/**
 * Bounded per-connection LRU of decoded conversations; every caller owns its returned containers.
 * Validates `stamp` before and after `load()` so a snapshot can be reused inside a following
 * `withBodySelection` transaction without a second load or second copy (even when oversized).
 */
export function readThreadSnapshot(db: Db, id: number, load: () => StoredThreadDetail | null): ThreadSnapshot {
  if (!db.autocommit) return { valid: false, stamp: null, detail: null };
  register(db);
  const before = stamp(db);
  const state = caches.get(db);
  if (state && same(state.stamp, before)) {
    const hit = state.entries.get(id);
    if (hit) {
      // refresh LRU position; always return a private copy so callers can mutate freely
      state.entries.delete(id);
      state.entries.set(id, hit);
      return { valid: true, stamp: before, detail: copy(hit.detail) };
    }
  } else if (state) {
    caches.delete(db);
  }
  const detail = load();
  if (!same(before, stamp(db))) return { valid: false, stamp: null, detail };
  if (detail) {
    const bytes = measureBytes(detail);
    if (bytes !== null) putEntry(db, before, id, detail, bytes);
  }
  return { valid: true, stamp: before, detail };
}

/** Bounded per-connection decoded conversation cache; every caller owns its returned containers. */
export function readThread(db: Db, id: number, load: () => StoredThreadDetail | null): StoredThreadDetail | null {
  if (!db.autocommit) {
    // a committed image nothing has changed since serves a transaction too (its own writes move the stamp);
    // a transaction's image is never kept: it may still roll back
    const state = caches.get(db);
    if (state && same(state.stamp, stamp(db))) {
      const hit = state.entries.get(id);
      if (hit) {
        state.entries.delete(id);
        state.entries.set(id, hit);
        return copy(hit.detail);
      }
    } else if (state) {
      caches.delete(db);
    }
    return load();
  }
  return readThreadSnapshot(db, id, load).detail;
}

/** Readers that select inside their own transaction (w11 body selection) keep the committed image ready first. */
export function warmThread(db: Db, id: number, load: () => StoredThreadDetail | null): void {
  if (db.autocommit) readThreadSnapshot(db, id, load);
}
