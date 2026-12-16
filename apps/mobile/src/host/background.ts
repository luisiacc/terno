import type { LifecyclePort, RefreshEvent } from "./lifecycle-native";
import type { Which } from "./mailbox";

/**
 * Plan 381 §6: the phone's checks behind other apps, on iOS's app refresh. The next is asked for as soon as a refresh of
 * yours begins (iOS may suspend the app before a check ends, or a check may fail: Astra's review, 2), when the app leaves
 * the screen, for no sooner than 15 minutes (iOS decides when); cancelled when yours has no account or the sample mail is
 * open, so nothing wakes for nothing. Plain TS over the module's port and the mailbox, tested under Node.
 */

/** the earliest iOS may run the next check */
export const REFRESH_EVERY_S = 15 * 60;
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
  /** opens the last mailbox if nothing is (a cold background launch: no screen booted it); idempotent */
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
}

export function backgroundChecks(port: Pick<LifecyclePort, "schedule" | "cancel" | "refreshDone">, deps: BackgroundDeps): BackgroundChecks {
  let running: { id: number; stop: AbortController } | null = null;
  const expiredIds = new Set<number>();
  const failed = (what: string) => (error: unknown) => deps.log?.(`[background] ${what}`, error);
  const schedule = () => port.schedule(REFRESH_EVERY_S).catch(failed("not scheduled"));

  /** a check of yours is worth asking for: yours is open and has an account */
  const worth = async (open: { which: Which; mailbox: CheckedMailbox } | null) => open?.which === "mail" && (await open.mailbox.hasAccounts().catch(() => false));


  const done = (id: number, success: boolean) => {
    // ended natively already: a second completion would be iOS's error
    if (!expiredIds.delete(id)) port.refreshDone(id, success);
  };

  return {
    async refresh({ id, at }) {
      // in front the engine is looking already; a second refresh while one runs is that one's
      if (deps.active() || running !== null) return done(id, true);
      // the sample mail checks nothing: and nothing more is asked for until yours opens
      if (deps.which() !== "mail") {
        port.cancel();
        return done(id, false);
      }
      const stop = new AbortController();
      running = { id, stop };
      try {
        // iOS's time began when it granted the refresh: a headless start and the mailbox's open came out of it (Astra's review, 6)
        const until = deps.now() + CHECK_MS - Math.max(0, deps.wall() - at);
        // the next one first: this one may be suspended or fail before it ends (Astra's review, 2)
        await schedule();
        deps.boot();
        const open = await deps.opened();
        // one that failed to open keeps the next asked for: it may open then
        if (!open) return done(id, false);
        if (open.which !== "mail") {
          port.cancel();
          return done(id, false);
        }
        if (!(await worth(open))) {
          port.cancel();
          return done(id, true);
        }
        // expired while the mailbox opened: nothing starts (iOS completed the task already)
        if (stop.signal.aborted) return done(id, false);
        const { finished } = await open.mailbox.check(until, stop.signal);
        // an event the check brought or moved alerts from iOS too, before iOS hears the check is over (Astra's verification
        // of the phone tab's fixes, #6); not once iOS has ended the task
        if (!stop.signal.aborted) await deps.alerts(Math.max(POST_MS, until - deps.now())).catch(failed("alerts not handed"));
        // what it said is with iOS before iOS hears the check is over (Astra's review, 11)
        const posted = await deps.posted(Math.max(POST_MS, until - deps.now()));
        done(id, finished && posted);
      } catch (error) {
        failed("check failed")(error);
        done(id, false);
      } finally {
        running = null;
      }
    },

    expired(id) {
      // the check stops waiting at once, and a check not started yet never starts; the passes go on until iOS suspends
      // the app, and finish on the next wake or in front, as a pass cut short does
      if (running?.id !== id) return;
      expiredIds.add(id);
      running.stop.abort();
    },

    async left() {
      if (deps.which() !== "mail") return port.cancel();
      // an open still under way (the app left during its launch) is waited for, as a check would
      if (await worth(await deps.opened().catch(() => null))) await schedule();
      else port.cancel();
    },
  };
}
