/**
 * Plan 176: someone who brings Terno to the front is often waiting for a message (a code, a link). For a
 * minute after a window gains focus, the accounts that don't hear of new mail by push are checked every 5 s
 * instead of waiting for the poll (every 40 s). All the timer state lives here, so the policy is tested without a
 * backend; which accounts a check reaches is the core's (`hooks.check`).
 *
 * - a window gaining focus starts the minute over; the first check is at once, or 5 s after the last one
 *   (switching windows quickly isn't a burst of requests);
 * - the checks end when the minute is up or no window has focus (a blur, a closed window);
 * - focus is tracked per client: two windows' focus and blur arrive on different ports, in either order.
 *
 * Plan 191: an agent waiting for mail on one account watches it for the wait's length. A watch shares the one
 * cadence with focus (never two checks in 5 s), and covers only its account.
 *
 * Plan 488: phones keep a slower cadence in front after the minute, only with a registered non-push provider.
 * A watch can bring the next check forward for its account alone.
 */

/** how often an account without push is checked while the window has just gained focus */
export const QUICK_CHECK_EVERY_MS = 5_000;
/** how long after a focus the quick checks go on */
export const QUICK_CHECKS_FOR_MS = 60_000;

type Timer = ReturnType<typeof setTimeout>;

export interface QuickCheckOptions {
  now?: () => number;
  setTimeout?: (fn: () => void, ms: number) => Timer;
  clearTimeout?: (t: Timer) => void;
  everyMs?: number;
  forMs?: number;
  /** Phone only. Register accounts for the lifetime of their foreground connection. */
  steadyMs?: number;
}

export class QuickChecks {
  private readonly focused = new Set<string>();
  private until = Number.NEGATIVE_INFINITY;
  /** plan 191: an agent's wait, by its key: the account it covers, and until when */
  private readonly watches = new Map<string, { accountId: number; until: number }>();
  private lastAt = Number.NEGATIVE_INFINITY;
  private generalAt = Number.NEGATIVE_INFINITY;
  private readonly accounts = new Set<number>();
  private readonly steadyMs?: number;
  private timer: Timer | null = null;
  private stopped = false;
  private readonly now: () => number;
  private readonly setTimer: (fn: () => void, ms: number) => Timer;
  private readonly clearTimer: (t: Timer) => void;
  private readonly everyMs: number;
  private readonly forMs: number;

  constructor(
    private readonly hooks: { check(): void },
    o: QuickCheckOptions = {},
  ) {
    this.now = o.now ?? Date.now;
    this.setTimer = o.setTimeout ?? ((fn, ms) => {
      const t = setTimeout(fn, ms);
      // never what keeps a Node host alive
      (t as { unref?: () => void }).unref?.();
      return t;
    });
    this.clearTimer = o.clearTimeout ?? ((t) => clearTimeout(t));
    this.everyMs = o.everyMs ?? QUICK_CHECK_EVERY_MS;
    this.forMs = o.forMs ?? QUICK_CHECKS_FOR_MS;
    this.steadyMs = o.steadyMs;
  }

  register(accountId: number): () => void {
    this.accounts.add(accountId);
    this.schedule();
    return () => this.unregister(accountId);
  }

  unregister(accountId: number): boolean {
    if (!this.accounts.delete(accountId)) return false;
    this.schedule();
    return true;
  }

  /** A client's window gained (true) or lost (false) focus. */
  focus(clientId: string, focused: boolean): void {
    if (this.stopped) return;
    if (focused) {
      this.focused.add(clientId);
      this.until = this.now() + this.forMs;
    } else this.focused.delete(clientId);
    this.schedule();
  }

  /** Plan 191: check this account for `forMs` (an agent waiting for its mail), until then or `unwatch`. */
  watch(key: string, accountId: number, forMs: number): void {
    if (this.stopped) return;
    this.watches.set(key, { accountId, until: this.now() + forMs });
    this.schedule();
  }

  unwatch(key: string): void {
    if (!this.watches.delete(key)) return;
    this.schedule();
  }

  /** the client went (a closed window, a reloaded page): it has no focus any more */
  disconnected(clientId: string): void {
    this.focus(clientId, false);
  }

  /** Asked both when the timer fires and just before the provider goes. */
  covers(accountId: number): boolean {
    if (this.stopped || (this.steadyMs !== undefined && !this.accounts.has(accountId))) return false;
    if (this.focusOn() || (this.steadyMs !== undefined && this.focused.size && this.generalAt === this.lastAt)) return true;
    const now = this.now();
    for (const w of this.watches.values()) if (w.accountId === accountId && now <= w.until) return true;
    return false;
  }

  /** a check is scheduled */
  get active(): boolean {
    return this.timer !== null;
  }

  stop(): void {
    this.stopped = true;
    this.focused.clear();
    this.watches.clear();
    this.accounts.clear();
    this.cancel();
  }

  private focusOn(): boolean {
    return this.focused.size > 0 && this.now() <= this.until;
  }

  /** One timer for both cadences. Recompute on a watch or focus change, even when a slower check is pending. */
  private schedule(): void {
    this.cancel();
    if (this.stopped || (this.steadyMs !== undefined && !this.accounts.size)) return;
    const now = this.now();
    let until = this.focused.size ? this.until : Number.NEGATIVE_INFINITY;
    for (const [key, w] of this.watches) {
      if (now > w.until) this.watches.delete(key);
      else until = Math.max(until, w.until);
    }
    let at = Math.max(now, this.lastAt + this.everyMs);
    if (at > until) {
      if (!this.focused.size || this.steadyMs === undefined) return;
      at = Math.max(at, this.generalAt + this.steadyMs);
    }
    this.timer = this.setTimer(() => this.run(), at - now);
  }

  private cancel(): void {
    if (this.timer) this.clearTimer(this.timer);
    this.timer = null;
  }

  private run(): void {
    this.timer = null;
    if (this.stopped) return;
    const now = this.now();
    const steady = this.steadyMs !== undefined && this.focused.size > 0 && now >= this.generalAt + this.steadyMs;
    const general = this.focusOn() || steady;
    if (general || [...this.watches.values()].some((w) => now <= w.until)) {
      this.lastAt = now;
      if (general) this.generalAt = now;
      this.hooks.check();
    }
    this.schedule();
  }
}
