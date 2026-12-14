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
/** the windows listened to: the app's, and each mail frame's (its keys never reach the app's window) */
const heard = new WeakSet<Window>();

export function installInputWay(win: Window = window): void {
  if (heard.has(win)) return;
  heard.add(win);
  // capture: a handler that stops a key (the list's j/k, the composer's shortcuts) must not hide it from here
  win.addEventListener("keydown", (e) => {
    if (!MODIFIERS.has(e.key)) keyedAt = performance.now();
  }, true);
  win.addEventListener("pointerdown", () => {
    keyedAt = Number.NEGATIVE_INFINITY;
  }, true);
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
