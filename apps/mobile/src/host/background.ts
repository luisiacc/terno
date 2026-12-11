import type { LifecyclePort } from "./lifecycle-native";
import type { Which } from "./mailbox";

/**
 * Plan 381 §6: the phone's checks behind other apps, on iOS's app refresh. Scheduled when the app leaves the screen and
 * after each check, for no sooner than 15 minutes (iOS decides when); cancelled when yours has no account or the sample
 * mail is open, so nothing wakes for nothing. Plain TS over the module's port and the mailbox, tested under Node.
 */

/** the earliest iOS may run the next check */
export const REFRESH_EVERY_S = 15 * 60;
/** a check's time from when iOS starts it: iOS grants about 30 s, and the backend settles 4 s before this */
export const CHECK_MS = 25_000;

/** yours, as a check needs it */
export interface CheckedMailbox {
  hasAccounts(): Promise<boolean>;
  check(until: number): Promise<{ finished: boolean }>;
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
  /** the monotonic clock (performance.now) */
  now(): number;
  log?(message: string, error: unknown): void;
}

export interface BackgroundChecks {
  /** iOS's refresh, with its id */
  refresh(id: number): Promise<void>;
  /** iOS ended it (its expiration handler already completed it natively) */
  expired(id: number): void;
  /** the app left the screen: the next check is asked for, or none */
  left(): Promise<void>;
}

export function backgroundChecks(port: Pick<LifecyclePort, "schedule" | "cancel" | "refreshDone">, deps: BackgroundDeps): BackgroundChecks {
  let running: number | null = null;
  const expiredIds = new Set<number>();
  const failed = (what: string) => (error: unknown) => deps.log?.(`[background] ${what}`, error);

  /** a check of yours is worth asking for: yours is open and has an account */
  const plan = async (open: { which: Which; mailbox: CheckedMailbox } | null) => {
    if (open?.which === "mail" && (await open.mailbox.hasAccounts().catch(() => false))) await port.schedule(REFRESH_EVERY_S).catch(failed("not scheduled"));
    else port.cancel();
  };

  const done = (id: number, success: boolean) => {
    // ended natively already: a second completion would be iOS's error
    if (!expiredIds.delete(id)) port.refreshDone(id, success);
  };

  return {
    async refresh(id) {
      // in front the engine is looking already; a second refresh while one runs is that one's
      if (deps.active() || running !== null) return done(id, true);
      // the sample mail checks nothing: and nothing more is asked for until yours opens
      if (deps.which() !== "mail") {
        port.cancel();
        return done(id, false);
      }
      running = id;
      try {
        const until = deps.now() + CHECK_MS;
        deps.boot();
        const open = await deps.opened();
        if (open?.which !== "mail") return done(id, false);
        const { finished } = await open.mailbox.check(until);
        done(id, finished);
        await plan(open);
      } catch (error) {
        failed("check failed")(error);
        done(id, false);
      } finally {
        running = null;
      }
    },

    expired(id) {
      // the check goes on until iOS suspends the app, and finishes on the next wake or in front, as a pass cut short does
      if (running === id) expiredIds.add(id);
    },

    async left() {
      if (deps.which() !== "mail") return port.cancel();
      // an open still under way (the app left during its launch) is waited for, as a check would
      await plan(await deps.opened().catch(() => null));
    },
  };
}
