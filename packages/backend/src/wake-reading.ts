import type { AwayPass, RequestPriority } from "@terno/ai";
import type { MailStore } from "@terno/store";

/** The model calls one wake may make, repairs and second looks included */
export const WAKE_CALLS = 4;
/** What the last wakes couldn't read goes first for this many calls, then after the new mail, which so keeps half of them */
export const LEFT_FIRST = 2;
/** Ids kept for a later wake (a day at most: `stillNew` lets go of what's older) */
export const LEFT_MAX = 200;

const LEFT_KEY = "notify:left";

/**
 * Plan 540 (2c): the reading one wake may do. Behind other apps the phone calls no model (plan 370 §3), except What
 * matters' reader for the mail this wake brought: these messages, this many calls, until `end`. It goes with each request
 * as its priority, through both places a request waits for the front, so another worker's `dated` request never uses it.
 * `promoted`: iOS's seconds are running, so a request doesn't queue behind other background work, and the call cache is
 * only looked up: a phone about to be suspended never holds a lease the Mac would wait on.
 */
export class WakeReading {
  private readonly stop = new AbortController();
  private readonly left: Set<number>;
  private readonly brought = new Set<number>();
  /** the calls that went to what was left, and whether the message being read now is one of those */
  private leftCalls = 0;
  private readsLeft = false;
  private calls = WAKE_CALLS;
  private revoked = false;
  private readonly until: number;
  private readonly unhook: () => void;

  /**
   * `left`: what earlier wakes couldn't read; already on this phone, so it's read while the mail server answers. No request
   * leaves past `until` (performance.now), and `signal`, the wake's own, ends the reading with it.
   */
  constructor(left: readonly number[] = [], o: { until?: number; signal?: AbortSignal } = {}) {
    this.left = new Set(left);
    this.until = o.until ?? Infinity;
    const end = () => this.end();
    if (o.signal?.aborted) end();
    else o.signal?.addEventListener("abort", end, { once: true });
    this.unhook = () => o.signal?.removeEventListener("abort", end);
  }

  /** aborted at the wake's end, or once its calls are spent */
  get signal(): AbortSignal {
    return this.stop.signal;
  }

  get ended(): boolean {
    return this.stop.signal.aborted;
  }

  /** what it may read, in order: what's left first until it had its calls */
  get messages(): ReadonlySet<number> {
    return this.newFirst ? new Set([...this.brought, ...this.left]) : new Set([...this.left, ...this.brought]);
  }

  /** what was left had its share of the calls: the order changes */
  get newFirst(): boolean {
    return this.leftCalls >= LEFT_FIRST;
  }

  add(ids: readonly number[]): void {
    for (const id of ids) {
      this.left.delete(id);
      this.brought.add(id);
    }
  }

  /** this message is about to be asked about: each call it takes (a second look is another) is its queue's */
  asking(id: number): void {
    this.readsLeft = !this.brought.has(id);
  }

  /** it may still ask */
  get open(): boolean {
    return !this.ended && !this.revoked && performance.now() < this.until;
  }

  readonly priority: RequestPriority & { readonly away: AwayPass } = {
    promoted: true,
    onPromote: () => () => {},
    away: {
      open: () => this.open,
      take: () => {
        if (!this.open) return false;
        // a request past the last call would wait for the front: the wake's reading is over instead
        if (this.calls === 0) this.end();
        else {
          this.calls--;
          if (this.readsLeft) this.leftCalls++;
        }
        return !this.ended;
      },
    },
  };

  /** the wake is over with the app in front: what it's asking about goes on, and nothing more leaves from behind with it */
  revoke(): void {
    this.revoked = true;
    this.unhook();
  }

  end(): void {
    this.unhook?.();
    this.stop.abort(new DOMException("The wake's reading ended", "AbortError"));
  }
}

/**
 * What no wake read or announced, newest first, whatever it waited for: the next one starts with it. Ids only. One write at a
 * time: what the check keeps and what a notice just said never undo each other.
 */
export class LeftForNextWake {
  private last: Promise<unknown> = Promise.resolve();
  constructor(private readonly store: Pick<MailStore, "settings">) {}

  async read(): Promise<number[]> {
    const kept = await this.store.settings.get<unknown>(LEFT_KEY, []);
    return Array.isArray(kept) ? kept.filter((id): id is number => Number.isInteger(id)).slice(0, LEFT_MAX) : [];
  }

  keep(ids: readonly number[]): Promise<void> {
    return this.change(() => ids);
  }

  /** said, by an app iOS let go on after its wake: the next one doesn't say it again */
  said(ids: readonly number[]): Promise<void> {
    return this.change((left) => left.filter((id) => !ids.includes(id)));
  }

  private change(to: (left: number[]) => readonly number[]): Promise<void> {
    const write = async () => {
      const was = await this.read();
      const next = to(was).slice(0, LEFT_MAX);
      if (was.length !== next.length || was.some((id, i) => id !== next[i])) await this.store.settings.set(LEFT_KEY, next);
    };
    const done = this.last.then(write, write);
    this.last = done.catch(() => {});
    return done;
  }
}
