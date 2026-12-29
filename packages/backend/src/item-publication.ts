import { AiError } from "@terno/ai";
import { L } from "@terno/i18n";
import { PULL_BEFORE_MS } from "./sync/engine";

/**
 * Plan 488. A reader's commit can give a waiting act its first local match. Until those acts land the new rows
 * are provisional. Only guard the local writes and raw snapshots: matching needs Today's own lock, and neither
 * the model nor a records pull should ever hold up the list.
 */
export class ItemPublication {
  private generation = 0;
  private readonly pending = new Set<Promise<void>>();
  private readonly waits = new WeakMap<Promise<unknown>, Promise<void>>();

  constructor(private readonly host: {
    catchingUp(): Promise<unknown> | null;
    extracted(ids: readonly number[]): Promise<void>;
    /** read, with no row of its own (plan 583: an act on it may be another email's row); never holds up the reader */
    readEmpty(id: number): void;
  }) {}

  /** One allowance for the whole backlog, even if a pull stalls. Never initiates a request. */
  private wait(pull: Promise<unknown>): Promise<void> {
    const pending = this.waits.get(pull);
    if (pending) return pending;
    const done = new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, PULL_BEFORE_MS);
      const finish = () => { clearTimeout(timer); resolve(); };
      void pull.then(finish, finish);
    });
    this.waits.set(pull, done);
    return done;
  }

  async finish<T extends string>(messageId: number, rows: readonly unknown[], signal: AbortSignal, write: () => Promise<T>): Promise<T> {
    if (!rows.length) {
      const outcome = await write();
      if (outcome === "written") this.host.readEmpty(messageId);
      return outcome;
    }
    const pull = this.host.catchingUp();
    if (pull) await this.wait(pull);
    if (signal.aborted) throw new AiError(L("errors.ai.cancelled"), "cancelled");
    this.generation++;
    let release!: () => void;
    const done = new Promise<void>((resolve) => { release = resolve; });
    this.pending.add(done);
    try {
      const outcome = await write();
      if (outcome === "written") await this.host.extracted([messageId]);
      return outcome;
    } finally {
      this.pending.delete(done);
      release();
    }
  }

  /** A snapshot already in flight when a writer started may also have seen its provisional rows. */
  async read<T>(snapshot: () => Promise<T>): Promise<T> {
    for (;;) {
      while (this.pending.size) await Promise.all(this.pending);
      const generation = this.generation;
      const rows = await snapshot();
      if (generation === this.generation) return rows;
    }
  }
}
