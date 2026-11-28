import type { RequestPriority } from "./types";

/** Plan 300: a priority its owner can raise once; whoever waits on it hears it then. */
export function newPriority(): RequestPriority & { promote(): void } {
  let promoted = false;
  const listeners = new Set<() => void>();
  return {
    get promoted() {
      return promoted;
    },
    onPromote(listener) {
      if (promoted) return () => {};
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    promote() {
      if (promoted) return;
      promoted = true;
      const waiting = [...listeners];
      listeners.clear();
      for (const listener of waiting) listener();
    },
  };
}
