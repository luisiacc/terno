/** React Native's own task queue (the new architecture's RuntimeScheduler), as React's scheduler reads it */
interface RuntimeScheduler {
  unstable_scheduleCallback(priority: number, callback: () => void): unknown;
  unstable_LowPriority: number;
}

/** Continuous slicing past this, one yield is a timer's: a turn with nothing of the engine's queued (idle work, timers) */
export const BURST_MS = 100;
/** A yield this long after the last starts a new burst: the work stopped in between */
const BURST_GAP_MS = 20;

/**
 * Plan 376 §4: a macrotask on the phone, for the engine's slices (`Platform.yield`) and the host's own long work. A
 * `setTimeout(0)` waits for the next frame there (~16 ms, measured at `terno://dev/runtime`), which would leave an 8 ms
 * slice waiting twice as long as it works; React Native's RuntimeScheduler runs a task in ~0.05 ms. `setImmediate`
 * doesn't yield at all (it runs with the microtasks).
 *
 * Background work goes at low priority, so input, rendering and React's own updates (normal priority, sooner deadlines)
 * come first; and after each 100 ms of it without a break, one yield is a timer's, so what waits behind every queued task
 * (idle callbacks, timers) has a turn (Astra's review of step 3, 9). Where there is no scheduler (tests, the web), a timer.
 */
export function hostYield(scope: { nativeRuntimeScheduler?: RuntimeScheduler } = globalThis as never, now: () => number = Date.now): () => Promise<void> {
  const timer = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
  const scheduler = scope.nativeRuntimeScheduler;
  if (!scheduler) return timer;
  let burst = 0;
  let last = -Infinity;
  return () => {
    const t = now();
    if (t - last > BURST_GAP_MS) burst = t;
    last = t;
    if (t - burst >= BURST_MS) {
      burst = t;
      return timer();
    }
    return new Promise<void>((resolve) => void scheduler.unstable_scheduleCallback(scheduler.unstable_LowPriority, resolve));
  };
}

let shared: (() => Promise<void>) | undefined;

/** One macrotask on this runtime, every caller's bursts counted together (the engine's slices and the host's work) */
export const nextTask = (): Promise<void> => (shared ??= hostYield())();
