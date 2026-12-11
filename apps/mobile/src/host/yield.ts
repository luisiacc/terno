/** React Native's own task queue (the new architecture's RuntimeScheduler), as React's scheduler reads it */
interface RuntimeScheduler {
  unstable_scheduleCallback(priority: number, callback: () => void): unknown;
  unstable_NormalPriority: number;
}

/**
 * Plan 376 §4: a macrotask on the phone, for the engine's slices (`Platform.yield`) and the host's own long work. A
 * `setTimeout(0)` waits for the next frame there (~16 ms, measured at `terno://dev/runtime`), which would leave an 8 ms
 * slice waiting twice as long as it works; React Native's RuntimeScheduler runs a task in ~0.05 ms, after input events
 * and rendering of higher priority. `setImmediate` doesn't yield at all (it runs with the microtasks). Where there is no
 * scheduler (tests, the web), a timer.
 */
export function hostYield(scope: { nativeRuntimeScheduler?: RuntimeScheduler } = globalThis as never): () => Promise<void> {
  const scheduler = scope.nativeRuntimeScheduler;
  if (scheduler) return () => new Promise<void>((resolve) => void scheduler.unstable_scheduleCallback(scheduler.unstable_NormalPriority, resolve));
  return () => new Promise<void>((resolve) => setTimeout(resolve, 0));
}

/** One macrotask on this runtime */
export const nextTask = (): Promise<void> => hostYield()();
