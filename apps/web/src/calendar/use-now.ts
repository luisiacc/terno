import { useSyncExternalStore } from "react";

const listeners = new Set<() => void>();
let timer: ReturnType<typeof setTimeout>;
let now = Date.now();

// Day's list and hours share one minute tick, only while visible.
function schedule() {
  timer = setTimeout(() => {
    now = Date.now();
    schedule();
    listeners.forEach((notify) => notify());
  }, 60_000 - Date.now() % 60_000 + 50);
}

function subscribe(notify: () => void) {
  if (!listeners.size) {
    now = Date.now();
    schedule();
  }
  listeners.add(notify);
  return () => {
    listeners.delete(notify);
    if (!listeners.size) clearTimeout(timer);
  };
}

export const useNow = () => useSyncExternalStore(subscribe, () => now);
