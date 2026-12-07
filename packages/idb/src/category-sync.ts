import type { ReconcileOutcome, ReconcileThread, SyncedRuleKind, SyncIdFill, ThreadMembership } from "@terno/store";
import { addToCategory, dropMembership, learnRemoval, removeFromCategory } from "./categorize";
import { T, type Ctx } from "./mail";

/** Plan 321: categories and filters on every device, IndexedDB's half (as packages/db's `category-sync.ts`). */

const tableOf = (kind: SyncedRuleKind) => (kind === "category" ? "categories" : "filters");

/** §1: rows without a `sync_id` get one, categories first, at most `limit` a call */
export function fillSyncIds(c: Ctx, limit: number): SyncIdFill {
  let filled = 0;
  let more = false;
  for (const name of ["categories", "filters"]) {
    const table = T(c, name);
    for (const row of [...table.all()].sort((a, b) => a.id - b.id)) {
      if (typeof row.sync_id === "string") continue;
      if (filled >= limit) {
        more = true;
        break;
      }
      table.update(row, { sync_id: c.uuid() });
      filled++;
    }
  }
  return { filled, more };
}

/** §4: a first join's merge gives this one the account's name (false: it's gone, or another has that name) */
export function setSyncId(c: Ctx, kind: SyncedRuleKind, id: number, syncId: string): boolean {
  const table = T(c, tableOf(kind));
  const holder = table.by("sync", syncId)[0];
  if (holder) return holder.id === id;
  const row = table.get(id);
  if (!row) return false;
  table.update(row, { sync_id: syncId });
  return true;
}

export function threadMemberships(c: Ctx, threadIds: readonly number[]): ThreadMembership[] {
  const memberships = T(c, "thread_categories");
  return [...new Set(threadIds)]
    .sort((a, b) => a - b)
    .flatMap((threadId) => memberships.by("fk_thread_id", threadId).sort((a, b) => a.category_id - b.category_id).map((m) => ({ threadId, categoryId: m.category_id as number, addedBy: m.added_by, addedAt: m.added_at as number })));
}

/** §3: a thread's categories as another device's record says, in one unit (as packages/db's) */
export function reconcileThreadCategories(c: Ctx, r: ReconcileThread): ReconcileOutcome {
  return c.db.tx(() => {
    const out: ReconcileOutcome = { added: [], removed: [], deltas: [] };
    if (!T(c, "threads").has(r.threadId)) return out;
    const categories = T(c, "categories");
    const set = new Set(r.set.filter((id) => categories.has(id)));
    const removed = new Set(r.removed.filter((id) => categories.has(id) && !set.has(id)));
    const person = r.addedBy !== "auto" && r.addedBy !== "filter";
    const current = threadMemberships(c, [r.threadId]);
    for (const m of current) {
      if (set.has(m.categoryId)) continue;
      // a machine's decision replaces only the machine's filings; a filter's here since the record stays
      if (!person && m.addedBy !== "auto") continue;
      if (m.addedBy === "filter" && m.addedAt > r.keepFiltersAfter) continue;
      if (removed.has(m.categoryId)) out.deltas.push(...removeFromCategory(c, { categoryId: m.categoryId, threadIds: [r.threadId], reason: r.undo ? "undo" : "user", now: r.now }).deltas);
      else out.deltas.push(...dropMembership(c, r.threadId, m.categoryId, r.now));
      out.removed.push(m.categoryId);
    }
    const had = new Set(current.map((m) => m.categoryId));
    if (!r.undo) for (const cat of removed) if (!had.has(cat)) out.deltas.push(...learnRemoval(c, r.threadId, cat, r.now));
    for (const cat of set) {
      if (had.has(cat)) continue;
      const res = addToCategory(c, { categoryId: cat, threadIds: [r.threadId], addedBy: r.addedBy, now: r.now });
      if (res.added.length) out.added.push(cat);
      out.deltas.push(...res.deltas);
    }
    return out;
  });
}
