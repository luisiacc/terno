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

/** One record a local command changed: its new value, or its deletion (a tombstone). */
export type RecordEdit = { kind: string; key: string; value: unknown } | { kind: string; key: string; deleted: true };

/**
 * Where a command's changes go: the records engine while this Mac syncs, and (Devices) a note of what changed while no
 * engine ran, sent when one does (plan 348's code review, A8, A11).
 */
export interface ChangeSink {
  records(): RecordsEngine | null;
  unrecorded?(edits: readonly RecordEdit[]): void;
  /** whether `unrecorded` keeps what it's given now (without it, nothing is noted) */
  notesUnrecorded?(): boolean;
}

/** a command's records go somewhere: to the engine, or noted for one (otherwise it works none out: one device sends nothing) */
export const recording = (sink: ChangeSink): boolean => sink.records() !== null || (!!sink.unrecorded && !!sink.notesUnrecorded?.());

/** the records engine's, while this Mac syncs */
export function engineChanges(records: () => RecordsEngine | null): SyncChanges {
  return sinkChanges(() => ({ records }));
}

/** the app's (Devices): the records engine's while this Mac syncs, and noted while no engine runs */
export function sinkChanges(sink: () => ChangeSink): SyncChanges {
  return {
    change: async (kind, key, value) => {
      const s = sink();
      const engine = s.records();
      if (!engine) s.unrecorded?.([{ kind, key, value }]);
      return (await engine?.change(kind, key, { value })) ?? null;
    },
    changed: () => sink().records()?.changed(),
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
