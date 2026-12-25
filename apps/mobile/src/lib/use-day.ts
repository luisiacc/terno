import { addDays, dayStart } from "@terno/client/calendar/view";
import { useSyncExternalStore } from "react";
import { AppState } from "react-native";

/**
 * Plan 549: the local calendar day (start-of-day ms) for phone rows whose relative dates ("2:00 PM" -> "Yesterday")
 * are formatted while rendering. One shared timer to the next local midnight while active and subscribed, cleared
 * when backgrounded or when nothing subscribes, and rechecked whenever the app returns to the front.
 */
let day = dayStart(Date.now());
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | null = null;
let appSub: { remove(): void } | null = null;

function clearTimer(): void {
  if (timer !== null) {
    clearTimeout(timer);
    timer = null;
  }
}

/** Plan 549 (Codex review #9): derive both the cached day and the next midnight deadline from one clock sample. */
function sync(now: number): void {
  const next = dayStart(now);
  if (next !== day) {
    day = next;
    for (const listener of listeners) listener();
  }
  clearTimer();
  if (listeners.size === 0 || AppState.currentState !== "active") return;
  const wait = Math.max(1000, addDays(next, 1) - now);
  timer = setTimeout(() => {
    timer = null;
    sync(Date.now());
  }, wait);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1) {
    const now = Date.now();
    day = dayStart(now);
    appSub = AppState.addEventListener("change", () => {
      if (AppState.currentState === "active") sync(Date.now());
      else clearTimer();
    });
    sync(now);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      clearTimer();
      appSub?.remove();
      appSub = null;
    }
  };
}

function snapshot(): number {
  return listeners.size > 0 ? day : dayStart(Date.now());
}

/** Local midnight of today; updates once at midnight while active and when returning to the front on a new day. */
export function useDay(): number {
  return useSyncExternalStore(subscribe, snapshot);
}
