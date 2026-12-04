/**
 * Plan 304: while the owner waits for Terno's sign-in code, the code is found in their own mailbox and handed to the
 * window that asked. One watch at most, for one window: it asks the store (plan 261 stored each message's code when its
 * text came) once when it starts, then again only when told the owner's account changed (a sync pass ended, a body
 * arrived), one lookup at a time. Mail from Terno's own sender only, Spam included (the owner's choice: an exception to
 * "Spam triggers nothing" for this one field), Trash not. No body is read here, nothing is moved.
 *
 * Each new code it finds goes to the window once (Codex review #1, #5: a stale or forged one the server refuses doesn't
 * stop the real one coming after it). It ends on a new start, `stop` (the field went away), the window's disconnect,
 * its deadline (the code's expiry), `end` (the owner changed, the code was taken, a new code was sent) and `stopAll`;
 * the window hears that it ended (`ended`), unless it asked. Each end clears its timer and its QuickChecks watch;
 * nothing else is held. Without a watch, `changed` is one comparison.
 */

type Timer = ReturnType<typeof setTimeout>;

export interface CodeWatchHooks {
  /** the newest stored code in the account from exactly `fromEmail`, at or after `since` (store.sync.latestCode) */
  lookup(p: { accountId: number; fromEmail: string; since: number }): Promise<{ code: string } | null>;
  /** a code, to that window only */
  found(clientId: string, code: string): void;
  /** the watch is over (not at the window's own asking): the window stops expecting a code */
  ended(clientId: string): void;
  /** one pass of the account now (the user just pressed Send code) */
  syncNow(accountId: number): void;
  /** QuickChecks.watch / unwatch, while it lasts */
  watch(key: string, accountId: number, forMs: number): void;
  unwatch(key: string): void;
  now(): number;
  log?(message: string, error: unknown): void;
  setTimeout?(fn: () => void, ms: number): Timer;
  clearTimeout?(t: Timer): void;
}

export interface CodeWatchStart {
  clientId: string;
  accountId: number;
  fromEmail: string;
  /** when the code was sent: mail dated before it (less the clock skew) isn't this code */
  sentAt: number;
  /** when the code expires */
  until: number;
}

/** mail dated a little before the send still counts: `sentAt` is the server's, the Date header its mail service's */
export const CODE_CLOCK_SKEW_MS = 60_000;

interface Watch extends CodeWatchStart {
  key: string;
  timer: Timer | null;
  /** a lookup is under way; `again` asks for one more after it */
  looking: boolean;
  again: boolean;
  /** codes already handed over */
  delivered: Set<string>;
}

export class CodeWatch {
  private current: Watch | null = null;
  private seq = 0;
  private stopped = false;
  private readonly setTimer: (fn: () => void, ms: number) => Timer;
  private readonly clearTimer: (t: Timer) => void;

  constructor(private readonly hooks: CodeWatchHooks) {
    this.setTimer =
      hooks.setTimeout ??
      ((fn, ms) => {
        const t = setTimeout(fn, ms);
        (t as { unref?: () => void }).unref?.();
        return t;
      });
    this.clearTimer = hooks.clearTimeout ?? ((t) => clearTimeout(t));
  }

  /** Starts the one watch (ending any before it). False when there's nothing to watch for (expired, stopped). */
  start(p: CodeWatchStart): boolean {
    // the window it replaces (another window, or this one's Resend) hears it's over
    this.end(p.clientId);
    const forMs = p.until - this.hooks.now();
    if (this.stopped || forMs <= 0) return false;
    const w: Watch = { ...p, fromEmail: p.fromEmail.trim().toLowerCase(), key: `code-watch:${++this.seq}`, timer: null, looking: false, again: false, delivered: new Set() };
    this.current = w;
    w.timer = this.setTimer(() => {
      if (this.current === w) this.end();
    }, forMs);
    this.hooks.watch(w.key, w.accountId, forMs);
    this.hooks.syncNow(w.accountId);
    // what's already stored (it may have come while the window was asking)
    this.look(w);
    return true;
  }

  /** The owner's account changed (a pass ended, a body came): looked at again, if a watch waits on it. */
  changed(accountId: number | null): void {
    const w = this.current;
    if (!w || (accountId !== null && accountId !== w.accountId)) return;
    this.look(w);
  }

  /** The window's field went away: its watch ends (never another window's). */
  stop(clientId: string): void {
    if (this.current?.clientId === clientId) this.end(clientId);
  }

  disconnected(clientId: string): void {
    this.stop(clientId);
  }

  /** Ends the watch, whoever started it (the owner changed, the code was taken); its window hears, unless it asked. */
  end(askedBy?: string): void {
    const w = this.current;
    if (!w) return;
    this.endIf(w);
    if (w.clientId !== askedBy) this.hooks.ended(w.clientId);
  }

  stopAll(): void {
    this.stopped = true;
    this.end();
  }

  /** whether a watch is waiting (tests, and a cheap check for callers) */
  get watching(): boolean {
    return this.current !== null;
  }

  private endIf(w: Watch): void {
    if (this.current !== w) return;
    this.current = null;
    if (w.timer) this.clearTimer(w.timer);
    w.timer = null;
    this.hooks.unwatch(w.key);
  }

  /** one lookup at a time; a change meanwhile asks for one more after it */
  private look(w: Watch): void {
    if (w.looking) {
      w.again = true;
      return;
    }
    w.looking = true;
    void this.hooks
      .lookup({ accountId: w.accountId, fromEmail: w.fromEmail, since: w.sentAt - CODE_CLOCK_SKEW_MS })
      .then(
        (hit) => {
          if (this.current !== w) return;
          // review #8: an answer after the code's expiry (its timer not run yet) hands nothing over
          if (this.hooks.now() >= w.until) return this.end();
          if (hit && /^\d{6}$/.test(hit.code) && !w.delivered.has(hit.code)) {
            w.delivered.add(hit.code);
            this.hooks.found(w.clientId, hit.code);
          }
        },
        (error: unknown) => this.hooks.log?.("code watch: looking for the code failed", error),
      )
      .finally(() => {
        w.looking = false;
        if (w.again && this.current === w) {
          w.again = false;
          this.look(w);
        }
      });
  }
}
