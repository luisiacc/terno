import type { SyncChange, SyncStateWrite } from "@terno/store";
import type { RecordsEngine } from "./engine";

/**
 * Plan 348: how a backend command records a change to a synced value. Before its store command it asks for the records
 * layer's write (`change`: null when this Mac doesn't sync now, or while the value is being applied from another device),
 * hands it to the command, which writes it in its own transaction when it changed something, then says so (`changed`:
 * pushed shortly). A command applying another device's value (remote mode) asks for nothing.
 */
export interface SyncChanges {
  change(kind: string, key: string, value: unknown): Promise<SyncChange | null>;
  changed(): void;
}

export const NO_SYNC: SyncChanges = { change: async () => null, changed: () => {} };

/** the records engine's, while this Mac syncs */
export function engineChanges(records: () => RecordsEngine | null): SyncChanges {
  return {
    change: async (kind, key, value) => (await records()?.change(kind, key, { value })) ?? null,
    changed: () => records()?.changed(),
  };
}

/** Several records' writes as one, for one command (null: none). State writes of the same key keep the last (the clock's newest). */
export function joinChanges(changes: readonly (SyncChange | null)[]): SyncChange | null {
  const all = changes.filter((c): c is SyncChange => c !== null);
  if (all.length <= 1) return all[0] ?? null;
  const state = new Map<string, SyncStateWrite>();
  for (const c of all) for (const s of c.state ?? []) state.set(s.k, s);
  return {
    acct: all[0]!.acct,
    mirror: all.flatMap((c) => c.mirror ?? []),
    outbox: all.flatMap((c) => c.outbox ?? []),
    state: [...state.values()],
    now: Math.max(...all.map((c) => c.now)),
  };
}
