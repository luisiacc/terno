import type { ReconcileOutcome, ReconcileThread, SyncedRuleKind, SyncIdFill, ThreadMembership } from "@terno/store";
import { addToCategory, dropMembership, learnRemoval, removeFromCategory, type AddedBy } from "./categorize";
import type { Db } from "./sqlite";

/**
 * Plan 321: categories and filters on every device, SQLite's half (packages/idb's `category-sync.ts` is the other; the
 * conformance suite holds them to the same answers).
 */

/** §1: rows without a `sync_id` get one, categories first, at most `limit` a call (the backend's background fill) */
export function fillSyncIds(db: Db, limit: number): SyncIdFill {
  return db.tx(() => {
    let filled = 0;
    for (const table of ["categories", "filters"] as const) {
      const ids = db.all<{ id: number }>(`SELECT id FROM ${table} WHERE sync_id IS NULL ORDER BY id LIMIT ?`, limit - filled).map((r) => r.id);
      for (const id of ids) db.run(`UPDATE ${table} SET sync_id = ? WHERE id = ?`, db.uuid(), id);
      filled += ids.length;
      if (filled >= limit) break;
    }
    const more = !!db.get("SELECT 1 FROM categories WHERE sync_id IS NULL UNION ALL SELECT 1 FROM filters WHERE sync_id IS NULL LIMIT 1");
    return { filled, more };
  });
}

/** §4: a first join's merge gives this one the account's name (false: it's gone, or another has that name) */
export function setSyncId(db: Db, kind: SyncedRuleKind, id: number, syncId: string): boolean {
  const table = kind === "category" ? "categories" : "filters";
  return db.tx(() => {
    const holder = db.get<{ id: number }>(`SELECT id FROM ${table} WHERE sync_id = ?`, syncId);
    if (holder) return holder.id === id;
    return db.run(`UPDATE ${table} SET sync_id = ? WHERE id = ?`, syncId, id).changes > 0;
  });
}

export function threadMemberships(db: Db, threadIds: readonly number[]): ThreadMembership[] {
  if (!threadIds.length) return [];
  return db
    .all<{ thread_id: number; category_id: number; added_by: AddedBy; added_at: number }>(
      "SELECT thread_id, category_id, added_by, added_at FROM thread_categories WHERE thread_id IN (SELECT value FROM json_each(?)) ORDER BY thread_id, category_id",
      JSON.stringify([...new Set(threadIds)]),
    )
    .map((r) => ({ threadId: r.thread_id, categoryId: r.category_id, addedBy: r.added_by, addedAt: r.added_at }));
}

/** §3: a thread's categories as another device's record says, in one unit (see `ReconcileThread`) */
export function reconcileThreadCategories(db: Db, r: ReconcileThread): ReconcileOutcome {
  return db.tx(() => {
    const out: ReconcileOutcome = { added: [], removed: [], deltas: [] };
    if (!db.get("SELECT 1 FROM threads WHERE id = ?", r.threadId)) return out;
    const exists = new Set(db.all<{ id: number }>("SELECT id FROM categories").map((c) => c.id));
    const set = new Set(r.set.filter((id) => exists.has(id)));
    const removed = new Set(r.removed.filter((id) => exists.has(id) && !set.has(id)));
    const person = r.addedBy !== "auto" && r.addedBy !== "filter";
    const current = threadMemberships(db, [r.threadId]);
    for (const m of current) {
      if (set.has(m.categoryId)) continue;
      // a machine's decision replaces only the machine's filings; a filter's here since the record stays
      if (!person && m.addedBy !== "auto") continue;
      if (m.addedBy === "filter" && m.addedAt > r.keepFiltersAfter) continue;
      if (removed.has(m.categoryId)) {
        const res = removeFromCategory(db, { categoryId: m.categoryId, threadIds: [r.threadId], reason: r.undo ? "undo" : "user", now: r.now });
        out.deltas.push(...res.deltas);
      } else out.deltas.push(...dropMembership(db, r.threadId, m.categoryId, r.now));
      out.removed.push(m.categoryId);
    }
    const had = new Set(current.map((m) => m.categoryId));
    if (!r.undo) for (const c of removed) if (!had.has(c)) out.deltas.push(...learnRemoval(db, r.threadId, c, r.now));
    for (const c of set) {
      if (had.has(c)) continue;
      const res = addToCategory(db, { categoryId: c, threadIds: [r.threadId], addedBy: r.addedBy, now: r.now });
      if (res.added.length) out.added.push(c);
      out.deltas.push(...res.deltas);
    }
    return out;
  });
}
