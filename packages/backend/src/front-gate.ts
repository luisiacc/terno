import type { AwayPass } from "@terno/ai";

/**
 * Plan 381 (plan 370 §3, Codex 7): a phone behind other apps makes no model calls. While the host says it's away, a
 * background task's request waits here, keeping its place and its abort signal, and goes once the phone is on the screen
 * again. Hosts that never say so (the desktop, the web) are never away. Plan 540: a request with a wake's pass goes from
 * behind while the pass is open.
 */
export class FrontGate {
  private back: { promise: Promise<void>; open: () => void } | null = null;

  get away(): boolean {
    return this.back !== null;
  }

  /** the host's word: away (another app in front, the screen off) or back */
  set(away: boolean): void {
    if (away && !this.back) {
      let open!: () => void;
      const promise = new Promise<void>((resolve) => (open = resolve));
      this.back = { promise, open };
    } else if (!away && this.back) {
      const { open } = this.back;
      this.back = null;
      open();
    }
  }

  /** at once in front; away, once back, or rejected with the signal's reason when it aborts first */
  wait(signal: AbortSignal, pass?: AwayPass): Promise<void> {
    const back = this.back;
    if (!back || pass?.open()) return Promise.resolve();
    if (signal.aborted) return Promise.reject(signal.reason);
    return new Promise<void>((resolve, reject) => {
      const aborted = () => reject(signal.reason);
      signal.addEventListener("abort", aborted, { once: true });
      void back.promise.then(() => {
        signal.removeEventListener("abort", aborted);
        resolve();
      });
    });
  }
}
