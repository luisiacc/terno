import { HLC_COUNTER_MAX, formatHlc, parseHlc } from "@terno/cloud-protocol";

export { compareHlc } from "@terno/cloud-protocol";

/**
 * Plan 320 §5.2: a plain hybrid logical clock. Wall time is the device's clock plus the offset learned from share
 * responses' server time; a clock only moves forward, past whatever it issued or applied, except when the object refuses
 * one as too far ahead (`409 clock`): then the refused records are restamped at the server's time and the clock follows.
 */
export class HlcClock {
  private wall = 0;
  private counter = 0;

  /** `last`: the clock persisted from before (or none) */
  constructor(
    readonly installId: string,
    last: string | null = null,
    private readonly deviceNow: () => number = Date.now,
  ) {
    const parts = last === null ? null : parseHlc(last);
    if (parts) ({ wall: this.wall, counter: this.counter } = parts);
  }

  /** the latest clock issued or applied, to persist */
  get last(): string {
    return formatHlc({ wall: this.wall, counter: this.counter, installId: this.installId });
  }

  /** a new clock for a change made now; `offset`: server time minus device time, from the latest share response */
  now(offset = 0): string {
    const wall = Math.round(this.deviceNow() + offset);
    if (wall > this.wall) this.advance(wall, 0);
    else this.tick();
    return this.last;
  }

  /** advances past a remote clock the device applied (call only for records that opened) */
  observe(remote: string): void {
    const r = parseHlc(remote);
    if (!r) return;
    if (r.wall > this.wall || (r.wall === this.wall && r.counter > this.counter)) this.advance(r.wall, r.counter);
  }

  /**
   * Restamps refused records at the server's time, keeping their order (returned in the order given), and sets the clock
   * to the last of them: a restamp is never refused again, so nothing is stuck.
   */
  restampAt(serverTime: number, hlcs: readonly string[]): string[] {
    if (hlcs.length === 0) return [];
    const order = hlcs.map((h, i) => [h, i] as const).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    this.wall = serverTime;
    this.counter = 0;
    const out: string[] = Array.from({ length: hlcs.length });
    order.forEach(([, i], n) => {
      if (n > 0) this.tick();
      out[i] = this.last;
    });
    return out;
  }

  private advance(wall: number, counter: number) {
    this.wall = wall;
    this.counter = counter;
  }

  /** the counter's width is fixed so clocks sort as strings; past it, the next millisecond */
  private tick() {
    if (this.counter < HLC_COUNTER_MAX) this.counter++;
    else this.advance(this.wall + 1, 0);
  }
}

/**
 * the offset to pass to `now`: the server's time against the middle of the request's round trip, in whole milliseconds
 * (an odd round trip's half would make every server time from it fractional, and the protocol's times are integers: a
 * shared send minted at one was refused by `sends/set` for good, and never went)
 */
export const serverOffset = (serverTime: number, sentAt: number, receivedAt: number): number => Math.round(serverTime - (sentAt + receivedAt) / 2);
