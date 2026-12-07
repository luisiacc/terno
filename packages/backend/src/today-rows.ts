import { refKey, type DatedRow, type FollowupRow, type ItemSeen } from "@terno/core";
import type { ItemChanges, MailStore } from "@terno/store";

/**
 * Plan 210 (iteration 2): what an act on a row of What matters is, read alone with the matcher (`TodayLinks.exclusive`):
 * shared by the person's own act (`TodayService.act`) and another device's (plan 320 §6), so both close the same items.
 */

export interface RowItems {
  /** the revision each named item was seen at (by `refKey`) */
  at: Map<string, number>;
  datedNow: DatedRow[];
  promisesNow: FollowupRow[];
  /** the open requests the row's promises answer, every reading of them (Done finishes them with it) */
  answered: DatedRow[];
}

/**
 * The items an act on a row is (Codex code review of iteration 2): every item it's the same thing as, the named ones whatever
 * their state, the others while they're open; with `answering`, the open requests (every reading) the row's promises answer,
 * which Done finishes with them. Null: a named item is gone.
 */
export async function rowItems(store: Pick<MailStore, "dated" | "followups" | "today">, seen: readonly ItemSeen[], answering: boolean): Promise<RowItems | null> {
  const named = await Promise.all(seen.map((r) => (r.source === "dated" ? store.dated.get(r.id) : store.followups.get(r.id))));
  if (named.some((r) => !r)) return null;
  const { dated, promises } = await store.today.members(named.map((r, i) => r!.sameAs ?? refKey(seen[i]!)));
  const at = new Map(seen.map((r) => [refKey(r), r.revision]));
  const datedNow = dated.filter((r) => at.has(refKey({ source: "dated", id: r.id })) || r.state === "open");
  const promisesNow = promises.filter((r) => at.has(refKey({ source: "promise", id: r.id })) || r.state === "open" || r.state === "due");
  // plan 210 (iteration 3, the Codex review's revision 3): Done on a promise finishes the request it answers with it (its
  // Undo puts both back); Remove and Later are the promise's alone. Hidden from the history: the promise's line says it
  const asking = answering ? [...new Set(promisesNow.flatMap((p) => (p.answers != null ? [p.answers] : [])))] : [];
  const asked = (await Promise.all(asking.map((id) => store.dated.get(id)))).filter((r): r is DatedRow => r?.state === "open");
  // (Codex code review of iteration 3) the request's item, every reading of it: the projection hides them with the
  // promise (`withoutAnswered`), so they're settled with it, at once, and come back with its Undo
  const actedOn = new Set(datedNow.map((r) => r.id));
  const answered = asked.length ? (await store.today.members(asked.map((r) => r.sameAs ?? refKey({ source: "dated", id: r.id })))).dated.filter((r) => r.state === "open" && !actedOn.has(r.id)) : [];
  return { at, datedNow, promisesNow, answered };
}

/** Done, Remove (dismiss) or Later's patch, for a dated item and for a promise. */
export function patchesFor(action: "done" | "dismiss" | "later", now: number, until: number | undefined): { dated: ItemChanges["dated"][number]["patch"]; promise: ItemChanges["promises"][number]["patch"] } {
  if (action === "later") return { dated: { deferredUntil: until! }, promise: { state: "open", inboxState: "none", deferredUntil: until! } };
  const state = action === "done" ? "done" : "dismissed";
  return { dated: { state, closedReason: "user", closedAt: now }, promise: { state, inboxState: "none", closedReason: "user", closedAt: now } };
}
