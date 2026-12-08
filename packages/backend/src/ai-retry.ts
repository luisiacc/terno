import { AiError } from "@terno/ai";
import type { AiErrorKind } from "@terno/core";

/**
 * Plan 362: how a background AI reader treats a provider that fails for a while. A failure that passes (a rate limit, a
 * provider that's down or slow) never gives a message up: nobody can tell a provider that's down from one that chokes on
 * this message, so the message waits and is tried again, and the reader comes back by itself.
 */

/** The kinds that pass: the provider may answer later. */
export const PASSING: ReadonlySet<AiErrorKind> = new Set<AiErrorKind>(["rate_limited", "unavailable", "timeout"]);

export const isPassing = (error: unknown): error is AiError => error instanceof AiError && PASSING.has(error.kind);

/** the provider's first wait, as the readers' minute was; doubled with each wait in a row, up to the longest */
export const PROVIDER_FIRST_MS = 60_000;
export const PROVIDER_LONGEST_MS = 10 * 60_000;
/** a provider's own `Retry-After` is kept up to this (a quota renewing in an hour) */
export const ASKED_LONGEST_MS = 60 * 60_000;
/** a message's own wait after it failed, doubled with each failure, up to the longest */
export const MESSAGE_FIRST_MS = 60_000;
/** (as the provider's: when everything queued waits behind one message, nothing else can show the provider is back) */
export const MESSAGE_LONGEST_MS = 10 * 60_000;
/** the messages kept waiting, at most (the oldest go first: they're tried again at once) */
const WAITING_MAX = 1000;

/**
 * How long a reader leaves a provider alone. `hold`: new work waits (a burst of mail can't hammer a provider that's down),
 * longer with each hold in a row, or as long as the provider asked. The one timer (`armIn`) brings the reader back; it
 * exists only while something waits, never keeps the process up, and goes on `clear`.
 */
export class ProviderWait {
  private streak = 0;
  private until = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private timerAt = 0;

  /** `wake`: the timer's up */
  constructor(private readonly host: { now(): number; wake(): void }) {}

  /** new work waits */
  get holding(): boolean {
    return this.host.now() < this.until;
  }

  /** the one timer, while armed (tests) */
  get armed(): ReturnType<typeof setTimeout> | null {
    return this.timer;
  }

  /** when the hold ends (0: none) */
  get endsAt(): number {
    return this.until;
  }

  hold(error?: unknown): void {
    const backoff = Math.min(PROVIDER_FIRST_MS * 2 ** this.streak, PROVIDER_LONGEST_MS);
    this.streak = Math.min(this.streak + 1, 16);
    const asked = error instanceof AiError && error.retryAfterMs !== undefined ? Math.min(error.retryAfterMs, ASKED_LONGEST_MS) : 0;
    const ms = Math.max(backoff, asked);
    this.until = this.host.now() + ms;
    this.armIn(ms, true);
  }

  /** the provider answered: true when that ends an outage (it was waiting, or had just; its timer goes with it) */
  answered(): boolean {
    const was = this.streak > 0;
    this.streak = 0;
    this.until = 0;
    if (was) this.disarm();
    return was;
  }

  /**
   * The network came back: what was held may go now (the backoff stays until an answer). The hold's timer goes too: the
   * pass this wake starts arms what's still waiting (Codex code review 8).
   */
  release(): void {
    if (this.until === 0) return;
    this.until = 0;
    this.disarm();
  }

  /** the timer, `ms` from now; `replace`: even if it's armed sooner (a hold's end is the hold's) */
  armIn(ms: number, replace = false): void {
    const at = this.host.now() + ms;
    if (this.timer && !replace && this.timerAt <= at) return;
    if (this.timer) clearTimeout(this.timer);
    this.timerAt = at;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.until = 0;
      this.host.wake();
    }, ms);
    (this.timer as { unref?: () => void }).unref?.();
  }

  /** settings changed, or the reader stopped */
  clear(): void {
    this.streak = 0;
    this.until = 0;
    this.disarm();
  }

  private disarm(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}

interface Waiting {
  tries: number;
  at: number;
  /** what else it holds while it waits (the dated reader's: its sender) */
  holds?: string;
}

/**
 * A reader's passing failures. A message that failed waits on its own (`waiting`: the pass skips it and holds its
 * conversation, so nothing later in it is read first), and the rest of the queue goes on, so one message that always fails
 * can't stall it. The provider waits (`failed` says "stop") when the failure is clearly its own: a rate limit, an answer
 * carrying a `Retry-After`, or two messages failing with no answer between (in one pass or across two). Those two wait on
 * their own too, so after the hold another conversation is tried first and two that always fail can't starve the rest
 * (Codex code review 2). An answer after an outage forgives every message's wait, so the oldest mail is read first again.
 * Nothing here ever gives a message up: its mark ages out, as any.
 */
export class ReaderRetry {
  readonly wait: ProviderWait;
  private readonly waits = new Map<number, Waiting>();
  /** the message whose failure was the last thing the provider did (null: it answered since, or it was already held) */
  private failedLast: number | null = null;

  constructor(private readonly host: { now(): number; wake(): void }) {
    this.wait = new ProviderWait(host);
  }

  get holding(): boolean {
    return this.wait.holding;
  }

  get armed(): ReturnType<typeof setTimeout> | null {
    return this.wait.armed;
  }

  /** the message is waiting out its own failure: what it holds (its conversation, and `holds`), or null when it may go */
  waiting(id: number): { holds?: string } | null {
    const w = this.waits.get(id);
    return w && this.host.now() < w.at ? w : null;
  }

  /**
   * A model call came back (never a local skip: that proves nothing). `id`: the message it was for, done waiting. True
   * when it ended an outage: the waits are forgiven, and the caller may wake what was held.
   */
  answered(id?: number): boolean {
    this.failedLast = null;
    if (id !== undefined) this.waits.delete(id);
    const recovered = this.wait.answered();
    if (recovered) this.waits.clear();
    return recovered;
  }

  /** the message left the queue some other way */
  forget(id: number): void {
    this.waits.delete(id);
  }

  /**
   * A passing failure of message `id`: "next" goes on (the message waits on its own, holding its conversation), "stop"
   * ends the pass (the provider waits). A rate limit or a provider's `Retry-After` is the provider's alone: the message
   * doesn't wait on its own. The same message failing again, with nothing between, says nothing new: its own wait grows.
   * The timer is armed for its wait now, so a wait that ends during a long pass still brings the reader back (Codex code
   * review 1).
   */
  failed(id: number, error: unknown, holds?: string): "next" | "stop" {
    const said = error instanceof AiError ? error : null;
    if (said?.kind === "rate_limited" || said?.retryAfterMs !== undefined) {
      this.failedLast = null;
      this.wait.hold(error);
      return "stop";
    }
    const another = this.failedLast !== null && this.failedLast !== id;
    const tries = (this.waits.get(id)?.tries ?? 0) + 1;
    const at = this.host.now() + Math.min(MESSAGE_FIRST_MS * 2 ** (tries - 1), MESSAGE_LONGEST_MS);
    this.waits.delete(id);
    this.waits.set(id, { tries, at, ...(holds !== undefined ? { holds } : {}) });
    for (const key of this.waits.keys()) {
      if (this.waits.size <= WAITING_MAX) break;
      this.waits.delete(key);
    }
    if (another) {
      // both wait past the hold, so the pass after it tries another conversation first
      const last = this.waits.get(this.failedLast!);
      this.failedLast = null;
      this.wait.hold(error);
      const after = this.wait.endsAt + MESSAGE_FIRST_MS;
      for (const w of [this.waits.get(id), last]) if (w) w.at = Math.max(w.at, after);
      return "stop";
    }
    this.failedLast = id;
    // while the provider waits, the timer is the hold's (its end ends the hold); the pass after it arms the rest
    if (!this.wait.holding) this.wait.armIn(at - this.host.now());
    return "next";
  }

  /** the pass ran out: what's left waiting comes back when the first of it may go (the hold's timer is armed already) */
  ended(): void {
    const now = this.host.now();
    let first = Infinity;
    for (const w of this.waits.values()) if (w.at > now && w.at < first) first = w.at;
    if (first !== Infinity && !this.wait.holding) this.wait.armIn(first - now);
  }

  /** the network came back */
  release(): void {
    this.wait.release();
  }

  /** settings changed, or the reader stopped: everything is tried again from the start */
  clear(): void {
    this.waits.clear();
    this.failedLast = null;
    this.wait.clear();
  }
}
