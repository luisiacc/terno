import { useEffect, useState, type RefObject } from "react";
import { create } from "zustand";
import { useCovered } from "./covered";

/**
 * Plan 324: the sidebar's Pro box says one of these, and moves to the next after it has been seen for an hour, so a
 * message the user never looked at isn't skipped. Seen = this window has focus and nothing covers the card. The
 * change happens while it's seen (when the user comes back with the hour banked, or when the hour ends in view), so
 * it's noticed. Progress is shared by every window through localStorage; only the focused window adds time.
 */
export const PRO_BOX_MESSAGES = ["whatMatters", "waiting", "replies", "followups", "ask", "digest"] as const;
export type ProBoxMessage = (typeof PRO_BOX_MESSAGES)[number];
export const PRO_BOX_MESSAGE_KEY = "terno:pro-offer-message";
export const ROTATE_AFTER_MS = 60 * 60_000;

export type Rotation = { id: ProBoxMessage; seen: number };
const FIRST: Rotation = { id: PRO_BOX_MESSAGES[0], seen: 0 };

/** what's stored, or the first message with nothing banked when it's missing, unknown or malformed */
export function parseRotation(raw: string | null): Rotation {
  try {
    const v = JSON.parse(raw ?? "null") as { id?: unknown; seen?: unknown } | null;
    if (v && PRO_BOX_MESSAGES.includes(v.id as ProBoxMessage) && typeof v.seen === "number" && Number.isFinite(v.seen) && v.seen >= 0) {
      return { id: v.id as ProBoxMessage, seen: Math.min(v.seen, ROTATE_AFTER_MS) };
    }
  } catch {
    // malformed: start over
  }
  return FIRST;
}

/**
 * A seen stretch of `ms` added to what's stored now (if another window moved on meanwhile, its message wins and the
 * stretch counts for it). Never more than the hour: a sleep while focused finishes the hour at most, and the change
 * then waits for the user to be back.
 */
export function bank(stored: Rotation, ms: number): Rotation {
  return { id: stored.id, seen: Math.min(stored.seen + Math.max(0, ms), ROTATE_AFTER_MS) };
}

export const due = (r: Rotation): boolean => r.seen >= ROTATE_AFTER_MS;

export function rotate(r: Rotation): Rotation {
  return { id: PRO_BOX_MESSAGES[(PRO_BOX_MESSAGES.indexOf(r.id) + 1) % PRO_BOX_MESSAGES.length]!, seen: 0 };
}

// a profile whose storage throws keeps the rotation for the session (the dismissal store's fallback)
let broken = false;
let memory: Rotation = FIRST;
function read(): Rotation {
  if (broken) return memory;
  try {
    return parseRotation(localStorage.getItem(PRO_BOX_MESSAGE_KEY));
  } catch {
    broken = true;
    return memory;
  }
}
function write(r: Rotation): void {
  memory = r;
  useProBoxRotation.setState(r);
  try {
    localStorage.setItem(PRO_BOX_MESSAGE_KEY, JSON.stringify(r));
  } catch {
    broken = true;
  }
}

export const useProBoxRotation = create<Rotation>(() => read());

if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    if (e.key === PRO_BOX_MESSAGE_KEY || e.key === null) useProBoxRotation.setState(read());
  });
}

/** tests: forget the session's fallback and read storage again */
export function resetProBoxRotation(): void {
  broken = false;
  memory = FIRST;
  useProBoxRotation.setState(read());
}

function useFocused(): boolean {
  const [focused, setFocused] = useState(() => document.hasFocus());
  useEffect(() => {
    const on = () => setFocused(true);
    const off = () => setFocused(false);
    window.addEventListener("focus", on);
    window.addEventListener("blur", off);
    setFocused(document.hasFocus());
    return () => {
      window.removeEventListener("focus", on);
      window.removeEventListener("blur", off);
    };
  }, []);
  return focused;
}

/**
 * The message the card shows, and whether it just changed here, in view (only then does it animate; one that arrives
 * from another window or on a reload doesn't). At most one timer, and only while the card is seen.
 */
export function useProBoxMessage(ref: RefObject<HTMLElement | null>): { id: ProBoxMessage; animate: boolean } {
  const id = useProBoxRotation((s) => s.id);
  const covered = useCovered(ref);
  const focused = useFocused();
  const seen = focused && !covered;
  const [turnedTo, setTurnedTo] = useState<ProBoxMessage | null>(null);

  useEffect(() => {
    if (!seen) return;
    // performance.now() is monotonic: a change of the clock neither credits nor takes time
    let start = performance.now();
    let from = read().id;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // each stretch is settled once: the clock restarts from here
    const settle = (): Rotation => {
      const now = performance.now();
      const r = bank(read(), now - start);
      start = now;
      return r;
    };
    const turn = (r: Rotation): Rotation => {
      const next = rotate(r);
      write(next);
      setTurnedTo(next.id);
      return next;
    };
    const arm = (r: Rotation) => {
      from = r.id;
      timer = setTimeout(fire, ROTATE_AFTER_MS - r.seen);
    };
    function fire() {
      const movedElsewhere = read().id !== from;
      const r = settle();
      // the hour ran out in view; another window that moved on meanwhile has the newer message
      if (movedElsewhere) write(r);
      arm(movedElsewhere ? r : turn(r));
    }
    // arriving with the hour banked: it changes now, as the user looks
    const stored = read();
    arm(due(stored) ? turn(stored) : stored);
    return () => {
      clearTimeout(timer);
      write(settle());
    };
  }, [seen]);

  return { id, animate: turnedTo === id };
}
