import { captureError, log } from "@terno/core/diag";
import { SliceSizer } from "./slicer";
import { FACTS_SLICE, type FactsHost } from "./facts";

/** At most one view refresh a second while it runs (the Inbox and the tabs fill in), and one at the end. */
const ANNOUNCE_EVERY_MS = 1000;

/** A store's one-time backfill, as `SliceBackfill` runs it. */
export interface BackfillJob {
  idle(): Promise<boolean>;
  step(limit: number): Promise<{ processed: number; more: boolean }>;
  failed(error: unknown): void;
  done(durationMs: number): void;
}

/**
 * A store's backfill of mail stored before a fact (plan 86's tabs, plan 484's routes), in the store's slices (each one unit
 * of work, sized by the time slices take), once. Started with the backend; nothing to do is one probe, and no timer.
 * Stopping waits for the slice in flight; the next start resumes from the store's progress.
 */
export class SliceBackfill {
  private running: Promise<void> | null = null;
  private stopped = false;
  private readonly sizer = new SliceSizer(FACTS_SLICE);

  constructor(
    private readonly host: FactsHost,
    private readonly job: BackfillJob,
  ) {}

  start(): void {
    if (this.stopped || this.running) return;
    this.running = this.run().finally(() => {
      this.running = null;
    });
  }

  /** Resolves when the run is over: tests and the seeded hosts. */
  async idle(): Promise<void> {
    while (this.running) await this.running;
  }

  async stop(): Promise<void> {
    this.stopped = true;
    await this.running?.catch(() => {});
  }

  private async run(): Promise<void> {
    const store = this.host.store;
    if (!store.isOpen || (await this.job.idle())) return;
    const started = performance.now();
    let announced = started;
    try {
      while (!this.stopped && store.isOpen) {
        const t0 = performance.now();
        const r = await this.job.step(this.sizer.size);
        this.sizer.record(r.processed, performance.now() - t0);
        if (!r.more) break;
        if (performance.now() - announced >= ANNOUNCE_EVERY_MS) {
          announced = performance.now();
          this.host.notifyChanged([], true);
        }
        await this.host.platform.yield();
        await store.settle?.();
      }
    } catch (error) {
      if (!store.isOpen) return;
      // the progress is saved per slice: the next start goes on from there
      this.job.failed(error);
      return;
    }
    if (this.stopped || !store.isOpen) return;
    this.job.done(Math.round(performance.now() - started));
    this.host.notifyChanged([], true);
  }
}

/** Plan 86's backfill: the Gmail tabs of mail stored before them. */
export class TabsBackfill extends SliceBackfill {
  constructor(host: FactsHost) {
    super(host, {
      idle: () => host.store.tabs.idle(),
      step: (limit) => host.store.tabs.backfill({ limit }),
      failed: (error) => {
        captureError(error, { code: "tabs.backfill_failed" });
        host.log("warn", "the tabs backfill failed; it resumes on the next start", error instanceof Error ? error.message : error);
      },
      done: (durationMs) => log.info("tabs.backfilled", { durationMs }),
    });
  }
}

/**
 * Plan 484's backfill: the addresses that reach you, read from the mail of the last 180 days stored before them. The
 * routes it learns are repaired by the dated reader, woken at the end (`learned`).
 */
export class RoutesBackfill extends SliceBackfill {
  constructor(host: FactsHost, now: () => number, learned: () => void) {
    super(host, {
      idle: () => host.store.routes.idle(),
      step: (limit) => host.store.routes.backfill({ limit, now: now() }),
      failed: (error) => {
        captureError(error, { code: "routes.backfill_failed" });
        host.log("warn", "the routes backfill failed; it resumes on the next start", error instanceof Error ? error.message : error);
      },
      done: (durationMs) => {
        log.info("routes.backfilled", { durationMs });
        learned();
      },
    });
  }
}
