import type { LifecyclePort, RefreshEvent } from "./lifecycle-native";
import type { Which } from "./mailbox";

/** Plans 381 and 489: one bounded mail check per iOS app refresh, with the next requested before opening the mailbox. */

/** a check's time from when iOS granted it (not from when JS started): iOS grants about 30 s, and the backend settles 4 s before this */
export const CHECK_MS = 25_000;
/** at least this long for iOS to take what a check said, even when the check used its time */
export const POST_MS = 1000;

/** yours, as a check needs it */
export interface CheckedMailbox {
  hasAccounts(): Promise<boolean>;
  check(until: number, signal: AbortSignal): Promise<{ finished: boolean }>;
}

export interface BackgroundDeps {
  /** the app is on the screen */
  active(): boolean;
  /** which mailbox is open, or would open at launch (`mailbox.json`) */
  which(): Which;
  /** changes on every switch or retry, even a switch away and back */
  client(): object;
  /** opens the last mailbox on a cold launch or retries a previous failed mail open */
  boot(): void;
  /** the open mailbox once its open settles; null when it failed */
  opened(): Promise<{ which: Which; mailbox: CheckedMailbox } | null>;
  /** what the check said is with iOS (its notifications posted, the badge written), waited for up to `withinMs` */
  posted(withinMs: number): Promise<boolean>;
  /**
   * Plan 475 stage 5: the Calendar's alerts handed to iOS as the check left the calendar, waited for up to `withinMs` (a
   * cold launch for a refresh never went behind other apps, where they're handed otherwise)
   */
  alerts(withinMs: number): Promise<boolean>;
  /** the monotonic clock (performance.now) */
  now(): number;
  /** the wall clock (Date.now): how long ago iOS granted the refresh */
  wall(): number;
  log?(message: string, error: unknown): void;
}

export interface BackgroundChecks {
  /** iOS's refresh, with its id and when it was granted */
  refresh(e: RefreshEvent): Promise<void>;
  /** iOS ended it (its expiration handler already completed it natively): a check not started yet never starts */
  expired(id: number): void;
  /** the app left the screen: the next check is asked for, or none */
  left(): Promise<void>;
  /** the sample mailbox opened */
  cancel(): void;
}

export function backgroundChecks(port: Pick<LifecyclePort, "schedule" | "cancel" | "refreshDone">, deps: BackgroundDeps): BackgroundChecks {
  let grant: number | null = null;
  let running: AbortController | null = null;
  let requested = false;
  let lookup = 0;

  function cancel() {
    lookup++;
    requested = false;
    port.cancel();
  }

  async function schedule() {
    requested = true;
    try {
      // iOS replaces the pending request. Every leave and renewal stays eligible at the next opportunity.
      await port.schedule(0);
      // Native submission is asynchronous. A switch to sample mail or a confirmed empty mailbox can overtake it.
      if (!requested) port.cancel();
      return requested;
    } catch (error) {
      deps.log?.("[background] not scheduled", error);
      return false;
    }
  }

  /** Only the latest lookup may change the schedule. A grant still belongs to its mailbox across another leave. */
  async function inspect() {
    const mine = ++lookup;
    const client = deps.client();
    const open = await deps.opened();
    if (!open) return null;
    const accounts = open.which === "mail" && (await open.mailbox.hasAccounts());
    return { ...open, accounts, client, lookup: mine };
  }

  function done(id: number, success: boolean) {
    // iOS already completed an expired or superseded grant.
    if (grant !== id) return;
    grant = null;
    port.refreshDone(id, success);
  }

  return {
    async refresh({ id, at }) {
      // LifecycleCenter ends the previous grant on replacement. Stop its waits even if JS is still unwinding.
      grant = id;
      running?.abort();
      if (deps.active()) return done(id, true);
      if (deps.which() !== "mail") {
        cancel();
        return done(id, false);
      }
      const stop = running ? null : new AbortController();
      if (stop) running = stop;
      try {
        const until = deps.now() + CHECK_MS - Math.max(0, deps.wall() - at);
        // A failed open, expiry or suspension must leave another opportunity to check.
        const renewed = await schedule();
        if (grant !== id || deps.now() >= until) return done(id, false);
        if (deps.active()) return done(id, true);
        if (deps.which() !== "mail") {
          cancel();
          return done(id, false);
        }
        if (!stop) {
          // The superseded check may already have posted notices. Give iOS time to take them under this grant.
          const posted = await deps.posted(until - deps.now());
          return done(id, renewed && posted);
        }
        deps.boot();
        const open = await inspect();
        if (!open || open.client !== deps.client() || stop.signal.aborted || !requested) return done(id, false);
        if (!open.accounts) {
          if (open.lookup === lookup) cancel();
          return done(id, open.which === "mail");
        }
        if (deps.active()) return done(id, true);
        if (deps.now() >= until) return done(id, false);
        const { finished } = await open.mailbox.check(until, stop.signal);
        // an event the check brought or moved alerts from iOS too, before iOS hears the check is over (Astra's verification
        // of the phone tab's fixes, #6); not once iOS has ended the task
        if (!stop.signal.aborted) await deps.alerts(Math.max(POST_MS, until - deps.now())).catch((error: unknown) => deps.log?.("[background] alerts not handed", error));
        if (stop.signal.aborted) return;
        const posted = await deps.posted(Math.max(POST_MS, until - deps.now()));
        done(id, finished && posted);
      } catch (error) {
        deps.log?.("[background] check failed", error);
        done(id, false);
      } finally {
        if (stop) running = null;
      }
    },

    expired(id) {
      if (grant !== id) return;
      grant = null;
      running?.abort();
    },

    async left() {
      if (deps.which() !== "mail") return cancel();
      // A failed read says nothing about whether there are accounts. Leave any pending request alone.
      const open = await inspect().catch(() => null);
      if (!open || open.lookup !== lookup || open.client !== deps.client()) return;
      if (open.accounts) await schedule();
      else cancel();
    },

    cancel,
  };
}
