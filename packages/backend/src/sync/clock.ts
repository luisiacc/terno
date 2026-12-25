import type { SyncOutboxEntry, SyncRecordsStore, SyncStateWrite } from "@terno/store";
import { HlcClock } from "@terno/sync";
import type { TimeSync } from "./transport";

/** sync_state's key for the clock (the latest issued or applied) */
export const CLOCK_KEY = "clock";

/**
 * Plan 320 §5.2: the hybrid clock of one Terno account on this Mac, wall time corrected by the server's offset, kept in
 * sync_state with whatever write moves it (a local change, a pulled page, a restamp).
 */
export class SyncClock {
  private readonly hlc: HlcClock;

  constructor(
    installId: string,
    last: string | null,
    private readonly time: TimeSync,
    deviceNow: () => number = Date.now,
  ) {
    this.hlc = new HlcClock(installId, last, deviceNow);
  }

  /** a clock for a change made now */
  now(): string {
    return this.hlc.now(this.time.offset);
  }

  /** past a record that opened and was applied (never one that didn't open, §5.2) */
  observe(remote: string): void {
    this.hlc.observe(remote);
  }

  get last(): string {
    return this.hlc.last;
  }

  /** the state write that keeps it (monotonic unless an intentional `409 clock` restamp steps back) */
  write(o: { restamp?: boolean } = {}): SyncStateWrite {
    return o.restamp ? { k: CLOCK_KEY, v: JSON.stringify(this.hlc.last) } : { k: CLOCK_KEY, v: JSON.stringify(this.hlc.last), ifNewer: true };
  }

  /**
   * `409 clock`: the refused pushes take new clocks at the server's time, in their order, in the outbox and the mirror's
   * own copies, with the clock, in one transaction (a restamp is never refused again, so nothing is stuck). The entries
   * with their new clocks, to seal and send again.
   */
  async restamp(store: SyncRecordsStore, acct: string, refused: readonly SyncOutboxEntry[], serverTime: number): Promise<SyncOutboxEntry[]> {
    const fresh = this.hlc.restampAt(serverTime, refused.map((e) => e.hlc));
    await store.outbox.restamp(acct, refused.map((e, i) => ({ kind: e.kind, key: e.key, version: e.version, hlc: fresh[i]! })), [this.write({ restamp: true })]);
    return refused.map((e, i) => ({ ...e, hlc: fresh[i]! }));
  }

  /** restamps clocks that aren't queued (a seed push's), keeping their order */
  restampAt(serverTime: number, hlcs: readonly string[]): string[] {
    return this.hlc.restampAt(serverTime, hlcs);
  }
}

/** the persisted clock, from sync_state's JSON */
export function readClock(v: string | null | undefined): string | null {
  if (!v) return null;
  try {
    const parsed: unknown = JSON.parse(v);
    return typeof parsed === "string" ? parsed : null;
  } catch {
    return null;
  }
}
