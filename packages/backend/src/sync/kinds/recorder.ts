import type { SyncChange } from "@terno/store";
import type { SettingsStore, SyncedWrite } from "../../settings";
import { joinChanges, type RecordEdit } from "../changes";
import type { RecordsEngine } from "../engine";

export type { RecordEdit };

/** The records a write of one settings key changes, from its value before and after (both as stored). */
export type EditsOf = (key: string, before: unknown, after: unknown) => Promise<readonly RecordEdit[]> | readonly RecordEdit[];

/** a write raced another between working out its records and committing: worked out again */
class Moved extends Error {}

const ATTEMPTS = 8;

/**
 * Plan 348 §3 (plan 320 §5.3): a local command's change to a synced value, recorded atomically with it. The engine's change
 * for each record goes in the command's own store transaction (`sync` on the store's command), then the engine pushes.
 * While this Mac doesn't sync (no engine), and while a pulled record is applied (remote mode: the command is called
 * without a recorder), commands write as they always did.
 */
export class SyncRecorder implements SyncedWrite {
  constructor(
    private readonly engine: () => RecordsEngine | null,
    private readonly editsOf: EditsOf,
    /** plan 348's code review (A8, A11): what changed while no engine ran, for the engine to send when it runs */
    private readonly unrecorded?: { wanted(): boolean; note(edits: readonly RecordEdit[]): void },
  ) {}

  /** the records layer's write for these edits, as one change; null when this Mac doesn't sync or nothing changed */
  async change(edits: readonly RecordEdit[]): Promise<SyncChange | null> {
    const engine = this.engine();
    if (!engine && edits.length && this.unrecorded?.wanted()) this.unrecorded.note(edits);
    if (!engine || !edits.length) return null;
    const parts: (SyncChange | null)[] = [];
    for (const e of edits) parts.push(await engine.change(e.kind, e.key, "deleted" in e ? { deleted: true } : { value: e.value }));
    return joinChanges(parts);
  }

  /** a command committed a change: it's pushed shortly */
  written(change: SyncChange | null): void {
    if (change) this.engine()?.changed();
  }

  /**
   * A read-modify-write of one settings key with its synced values recorded in the same transaction. The records are
   * worked out from the value before and after (that can read accounts and the mirror, so it happens before the store's
   * unit opens), and the unit commits only while the value is still the one they were worked out from; a write in
   * between (another window) means they're worked out again.
   */
  async update<T, R>(store: SettingsStore, key: string, fallback: T, fn: (current: T) => { value: T; result: R }): Promise<R> {
    if (!this.engine()) {
      if (!this.unrecorded?.wanted()) return store.settings.update(key, fallback, fn);
      // no engine now: written as always, and what it changed noted for the engine to send (A8, A11)
      let seen: { before: T; after: T } | null = null;
      const result = await store.settings.update<T, R>(key, fallback, (current) => {
        const r = fn(current);
        seen = { before: current, after: r.value };
        return r;
      });
      const written = seen as { before: T; after: T } | null;
      if (written) this.unrecorded.note(await this.editsOf(key, written.before, written.after));
      return result;
    }
    for (let attempt = 1; ; attempt++) {
      const before = await store.settings.get<T>(key, fallback);
      const seen = JSON.stringify(before);
      // a refusal (a full list, a stale edit) is the command's answer, as it would be inside the unit
      const computed = fn(before);
      const change = await this.change(await this.editsOf(key, before, computed.value));
      try {
        const result = await store.settings.update<T, R>(
          key,
          fallback,
          // what's written is exactly what the records were worked out from (`fn` may mint ids: run once)
          (current) => {
            if (JSON.stringify(current) !== seen) throw new Moved();
            return computed;
          },
          change,
        );
        this.written(change);
        return result;
      } catch (error) {
        if (!(error instanceof Moved) || attempt >= ATTEMPTS) throw error;
      }
    }
  }
}
