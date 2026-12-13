import { useEffect, useRef, useState, type RefObject } from "react";
import { create } from "zustand";
import { motionMs } from "./appearance";
import { unreachable } from "./covered";

/**
 * Plan 334: the sidebar's Pro box says one of these, and moves to the next after it has been seen for an hour, so a
 * message the user never looked at isn't skipped. Seen = this window has focus and nothing covers the card. The
 * change happens while it's seen (when the user comes back with the hour banked, or when the hour ends in view), so
 * it's noticed. Progress is shared by every window through localStorage; only the focused window adds time.
 */
// plan 432: no "ask": Ask has its own row in the footer, right under the box
export const PRO_BOX_MESSAGES = ["unread", "whatMatters", "waiting", "replies", "followups", "digest"] as const;
export type ProBoxMessage = (typeof PRO_BOX_MESSAGES)[number];
/** which messages can show now ("unread" only with enough unread mail to be a pain); the rest always can */
export type Shows = (id: ProBoxMessage) => boolean;
const always: Shows = () => true;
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
 * A seen stretch of `ms` added to what's stored now for the same message. Never more than the hour: a sleep while focused finishes the hour at most, and the change
 * then waits for the user to be back.
 */
export function bank(stored: Rotation, ms: number): Rotation {
  return { id: stored.id, seen: Math.min(stored.seen + Math.max(0, ms), ROTATE_AFTER_MS) };
}

export const due = (r: Rotation): boolean => r.seen >= ROTATE_AFTER_MS;

/** the next message after `id` that can show (itself if none other can) */
export function nextShown(id: ProBoxMessage, shows: Shows = always): ProBoxMessage {
  const at = PRO_BOX_MESSAGES.indexOf(id);
  for (let n = 1; n <= PRO_BOX_MESSAGES.length; n++) {
    const next = PRO_BOX_MESSAGES[(at + n) % PRO_BOX_MESSAGES.length]!;
    if (shows(next)) return next;
  }
  return id;
}

/** what the card shows for the stored message: it, or the next that can show when it can't now */
export const shownMessage = (id: ProBoxMessage, shows: Shows = always): ProBoxMessage => (shows(id) ? id : nextShown(id, shows));

export function rotate(r: Rotation, shows: Shows = always): Rotation {
  return { id: nextShown(r.id, shows), seen: 0 };
}

// a profile whose storage throws keeps the rotation for the session (the dismissal store's fallback)
let broken = false;
let memory: Rotation = FIRST;
function read(): Rotation {
  if (broken) return memory;
  try {
    // each good read is the session's fallback too, should storage fail later
    return (memory = parseRotation(localStorage.getItem(PRO_BOX_MESSAGE_KEY)));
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

/**
 * The message the card shows, and whether it just changed here, in view (only then does it animate; one that arrives
 * from another window or on a reload doesn't). Every event that can change "seen" (focus, blur, visibility, a page or
 * dialog over the card, another window's progress, leaving the page, the timer) runs one synchronous `sync`: it banks
 * the stretch so far once, reads "seen" live, changes the message if the hour is in, and arms one timer for what's
 * left. Nothing is decided from React state that may lag the event, and no timer exists while the card isn't seen.
 */
export function useProBoxMessage(ref: RefObject<HTMLElement | null>, shows: Shows = always): { id: ProBoxMessage; animate: boolean } {
  const stored = useProBoxRotation((s) => s.id);
  const id = shownMessage(stored, shows);
  const [turnedTo, setTurnedTo] = useState<ProBoxMessage | null>(null);
  // the latest rule, for the events' sync (it changes as unread mail does, without re-subscribing)
  const showsNow = useRef(shows);
  useEffect(() => {
    showsNow.current = shows;
  });
  const syncNow = useRef<(() => void) | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // performance.now() is monotonic: a change of the clock neither credits nor takes time
    let since: number | null = null;
    // the message the stretch is for: if another window moved on meanwhile, the stretch was for one no longer shown
    let from: ProBoxMessage | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const seenNow = () => document.hasFocus() && document.visibilityState === "visible" && el.isConnected && !unreachable(el);
    const settle = (): Rotation => {
      const stored = read();
      const ms = since === null ? 0 : performance.now() - since;
      const mine = since !== null && stored.id === from;
      since = null;
      if (!mine) return stored;
      const r = bank(stored, ms);
      write(r);
      return r;
    };
    const sync = () => {
      clearTimeout(timer);
      timer = undefined;
      let r = settle();
      if (!seenNow()) return;
      // a message that can't show now (too little unread mail) gives way to the next, quietly, with a fresh hour
      if (!showsNow.current(r.id)) {
        r = { id: nextShown(r.id, showsNow.current), seen: 0 };
        write(r);
      }
      if (due(r)) {
        r = rotate(r, showsNow.current);
        write(r);
        // with motion off it just changes (and a later switch back on can't replay it)
        setTurnedTo(motionMs() > 0 ? r.id : null);
      }
      since = performance.now();
      from = r.id;
      timer = setTimeout(sync, ROTATE_AFTER_MS - r.seen);
    };
    const leave = () => {
      clearTimeout(timer);
      timer = undefined;
      settle();
    };
    // another window's progress: the deadline is counted again from it (this one's stretch on top, same message)
    const external = (e: StorageEvent) => {
      if (e.key !== PRO_BOX_MESSAGE_KEY && e.key !== null) return;
      setTurnedTo(null);
      sync();
    };
    window.addEventListener("focus", sync);
    window.addEventListener("blur", sync);
    window.addEventListener("pageshow", sync);
    window.addEventListener("pagehide", leave);
    window.addEventListener("storage", external);
    document.addEventListener("visibilitychange", sync);
    const covers = new MutationObserver(sync);
    for (let a: Element | null = el; a; a = a.parentElement) covers.observe(a, { attributes: true, attributeFilter: ["inert", "aria-hidden"] });
    syncNow.current = sync;
    sync();
    return () => {
      syncNow.current = null;
      window.removeEventListener("focus", sync);
      window.removeEventListener("blur", sync);
      window.removeEventListener("pageshow", sync);
      window.removeEventListener("pagehide", leave);
      window.removeEventListener("storage", external);
      document.removeEventListener("visibilitychange", sync);
      covers.disconnect();
      leave();
    };
  }, [ref]);

  // the stored message stops (or starts) being able to show, say the unread pile is read down: settle it at once, so
  // the next message's hour starts as it appears
  const storedShows = shows(stored);
  useEffect(() => {
    syncNow.current?.();
  }, [storedShows]);

  return { id, animate: turnedTo === id };
}
