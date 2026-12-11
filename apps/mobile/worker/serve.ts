import { copied } from "./copy";

/** one job's side in a worker runtime: what it's told, and what it does when it can't go on */
export interface WorkerSide {
  message(value: unknown): void;
  fault(): void;
}

/** what a worker bundle leaves on its runtime's global for the port's worklet (host/worklets.ts) to drive */
export interface WorkerGlobal {
  start(send: (value: unknown) => void): void;
  message(value: unknown): void;
}

/**
 * A worker bundle's entry (plan 376 step 5). Nothing may throw out of it: in a release build an error that escapes a
 * worklet ends the app, so a message its job can't take is the job's fault, and the worklet guards what's left.
 */
export function serve(start: (send: (value: unknown) => void) => WorkerSide): void {
  let side: WorkerSide | undefined;
  const worker: WorkerGlobal = {
    start(send) { side = start((value) => send(copied(value))); },
    message(value) {
      try { side!.message(value); } catch { side?.fault(); }
    },
  };
  (globalThis as { __ternoWorker?: WorkerGlobal }).__ternoWorker = worker;
}
