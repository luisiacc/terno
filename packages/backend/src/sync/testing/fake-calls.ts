import { LEASE_MS, WAIT_MS } from "@terno/cloud-protocol";
import type { CallOptions, ShareFailure, ShareResult, ShareTransport } from "../transport";

/**
 * Plan 320 §2.1: the account's object as far as the call cache goes, in memory, for the client's tests: the wire
 * contract's lookup, claim (attempts, a 110 s lease), wait, put (lease and generation), release and clear, on one
 * simulated clock (a held wait moves it as the object would hold). Not the Worker: no limits, no signatures checked.
 */
export type CallRow = { state: "held"; lease: string; holder: string; attempt: string; until: number } | { state: "stored"; ct: string; lease: string };

/** the account's object, as far as calls go */
export class FakeCalls {
  t = Date.UTC(2026, 11, 7, 9);
  gen = 0;
  epoch = 1;
  readonly rows = new Map<string, CallRow>();
  readonly sent: { route: string; install: string; body: Record<string, unknown>; o: CallOptions }[] = [];
  /** routes whose next answer is lost after the object acted on it */
  readonly lost: string[] = [];
  /** routes refused outright */
  readonly refuse = new Map<string, ShareFailure>();
  /** waits are held until the test says (or the caller stops) instead of moving the clock */
  holdWaits: { release: () => void } | null = null;
  /** keys another device claims again the moment its lease lapses (each time with a fresh LEASE_MS): held past any cap */
  readonly retake = new Set<string>();
  /** called as each request arrives, before the object acts (a test's switch-off between two puts) */
  onCall: ((route: string) => void) | null = null;
  private leases = 0;

  transport(install: string): ShareTransport {
    return { call: (route: string, body: Record<string, unknown>, _schema: unknown, o: CallOptions = {}) => this.call(install, route, body, o) } as unknown as ShareTransport;
  }

  routes(install?: string): string[] {
    return this.sent.filter((c) => !install || c.install === install).map((c) => c.route);
  }

  private meta() {
    return { time: this.t, gen: this.gen, seq: 0, epoch: this.epoch };
  }

  private live(key: string): CallRow | undefined {
    const row = this.rows.get(key);
    if (row?.state === "held" && row.until <= this.t && this.retake.has(key)) {
      const again = { ...row, lease: `lse_${++this.leases}xxxxxx`, until: this.t + LEASE_MS };
      this.rows.set(key, again);
      return again;
    }
    return row && (row.state === "stored" || row.until > this.t) ? row : undefined;
  }

  private async call(install: string, route: string, body: Record<string, unknown>, o: CallOptions): Promise<ShareResult<unknown>> {
    this.sent.push({ route, install, body, o });
    this.onCall?.(route);
    if (o.signal?.aborted) throw o.signal.reason;
    const refused = this.refuse.get(route);
    if (refused) return { ok: false, failure: refused };
    const key = body.key as string;
    let value: object;
    switch (route) {
      case "calls/lookup": {
        const row = this.live(key);
        value = row?.state === "stored" ? { state: "hit", ct: row.ct } : row ? { state: "held", until: row.until } : { state: "miss" };
        break;
      }
      case "calls/claim": {
        const row = this.live(key);
        if (row?.state === "stored") value = { state: "hit", ct: row.ct };
        else if (row && (row.holder !== install || row.attempt !== body.attempt)) value = { state: "held", until: row.until };
        else if (row) value = { state: "granted", lease: row.lease };
        else {
          const lease = `lse_${++this.leases}xxxxxx`;
          this.rows.set(key, { state: "held", lease, holder: install, attempt: body.attempt as string, until: this.t + LEASE_MS });
          value = { state: "granted", lease };
        }
        break;
      }
      case "calls/wait": {
        let row = this.live(key);
        if (row?.state === "held") {
          const hold = Math.min(WAIT_MS, row.until - this.t);
          if (this.holdWaits) {
            await new Promise<void>((resolve, reject) => {
              this.holdWaits = { release: resolve };
              o.signal?.addEventListener("abort", () => reject(o.signal!.reason), { once: true });
            });
          } else if (o.budgetMs !== undefined && o.budgetMs < hold) {
            this.t += o.budgetMs;
            return { ok: false, failure: { kind: "unreachable" } };
          } else this.t += hold;
          row = this.live(key);
        }
        value = row?.state === "stored" ? { state: "hit", ct: row.ct } : row ? { state: "held", until: row.until } : { state: "free" };
        break;
      }
      case "calls/put": {
        const row = this.rows.get(key);
        if (row?.state === "stored" && row.lease === body.lease) value = {};
        else if (body.gen !== this.gen || row?.state !== "held" || row.lease !== body.lease || row.until <= this.t) return { ok: false, failure: { kind: "stale" } };
        else {
          this.rows.set(key, { state: "stored", ct: body.ct as string, lease: row.lease });
          value = {};
        }
        break;
      }
      case "calls/release": {
        const row = this.rows.get(key);
        if (row?.state !== "held" || row.lease !== body.lease) return { ok: false, failure: { kind: "stale" } };
        this.rows.delete(key);
        value = {};
        break;
      }
      case "clear": {
        if (body.gen !== this.gen) return { ok: false, failure: { kind: "stale" } };
        this.rows.clear();
        this.gen++;
        value = {};
        break;
      }
      default:
        throw new Error(route);
    }
    if (this.lost[0] === route) {
      this.lost.shift();
      // a lost answer is waited for to the end of its budget
      this.t += o.budgetMs ?? 0;
      return { ok: false, failure: { kind: "unreachable" } };
    }
    return { ok: true, value: { ...this.meta(), ...value } };
  }
}

