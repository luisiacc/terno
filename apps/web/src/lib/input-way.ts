import { useState } from "react";

/**
 * Plan 460: what a key opened appears at once (a keyboard act never animates: it would trail the key); what a click
 * opened still moves in. The user's last act, a key or a pointer, and when. A surface asks once, as it mounts. Only a
 * key just now counts, so what arrives later with no input of its own (a notification's click, a mailto: link) still
 * moves in.
 */
const MODIFIERS = new Set(["Shift", "Control", "Alt", "Meta", "CapsLock"]);
/** how recent a key must be to have opened what's mounting (a press answers within a frame or two; a busy one later) */
const KEYED_MS = 1000;
let keyedAt = Number.NEGATIVE_INFINITY;
/** what's listened to: the app's window, and each mail frame's document (its keys never reach the app's window; a frame
 * whose document is replaced, its pictures loaded or its quote opened, gets a new one to listen to) */
const heard = new WeakSet<EventTarget>();

export function installInputWay(target: Window | Document = window): void {
  if (heard.has(target)) return;
  heard.add(target);
  // capture: a handler that stops a key (the list's j/k, the composer's shortcuts) must not hide it from here
  target.addEventListener("keydown", (e) => {
    if (!MODIFIERS.has((e as KeyboardEvent).key)) keyedAt = performance.now();
  }, true);
  target.addEventListener("pointerdown", () => {
    keyedAt = Number.NEGATIVE_INFINITY;
  }, true);
}

/** A command from the desktop's menu (an accelerator, or its item chosen in the menu bar) counts as a key: the app's
 * window may hear the key after the command, or never */
export function markKeyed(): void {
  keyedAt = performance.now();
}

/** Whether a key, just now, is what's opening the surface asking. */
export function openedByKey(now: number = performance.now()): boolean {
  return now - keyedAt < KEYED_MS;
}

/**
 * For a surface that stays mounted and is opened and closed by `open` (a controlled popover): whether a key opened it,
 * read once as it opens and kept until it opens again, so the close of a keyed opening is still too.
 */
export function useOpenedByKey(open: boolean): boolean {
  const [seen, setSeen] = useState(() => ({ open, still: open && openedByKey() }));
  if (open === seen.open) return seen.still;
  const still = open ? openedByKey() : seen.still;
  setSeen({ open, still });
  return still;
}
