/**
 * Plan 444: interface sounds, off by default (Settings → General → Sounds). While on, document listeners and the ui
 * package's feedback channel: a press wakes the player, a move tells a drag, a pointer click plays what it's on (classify.ts),
 * and a context menu opened by the pointer plays the menu tap. Keyboard activation is silent (its click has `detail`
 * 0), and so is the click that ends a drag, even one that came back to where it started (Codex critique #4, code review
 * #7). Off, nothing listens and nothing is held.
 */
import { useEffect } from "react";
import { setUiFeedback } from "@terno/ui/lib/ui-feedback";
import { useApp } from "~/state/app";
import { soundFor } from "./classify";
import { closeUiSounds, openUiSounds, playUiSound, wakeUiSounds } from "./player";

/** a click this far (px) from its press was a drag */
const DRAG_PX = 4;

export function installUiSounds(doc: Document = document): () => void {
  let pressed: { x: number; y: number; dragged: boolean } | null = null;
  const press = (e: PointerEvent) => {
    if (!e.isPrimary) return;
    pressed = { x: e.clientX, y: e.clientY, dragged: false };
    wakeUiSounds();
  };
  const move = (e: PointerEvent) => {
    if (pressed && !pressed.dragged && e.buttons !== 0 && Math.hypot(e.clientX - pressed.x, e.clientY - pressed.y) > DRAG_PX) pressed.dragged = true;
  };
  // capture: an inner button that stops its row from acting still sounds
  const click = (e: MouseEvent) => {
    if (e.detail === 0 || !(e.target instanceof Element)) return;
    if (pressed && (pressed.dragged || Math.hypot(e.clientX - pressed.x, e.clientY - pressed.y) > DRAG_PX)) return;
    const kind = soundFor(e.target);
    if (kind) playUiSound(kind);
  };
  openUiSounds();
  doc.addEventListener("pointerdown", press, true);
  doc.addEventListener("pointermove", move, { capture: true, passive: true });
  doc.addEventListener("click", click, true);
  setUiFeedback((kind) => playUiSound(kind));
  return () => {
    doc.removeEventListener("pointerdown", press, true);
    doc.removeEventListener("pointermove", move, true);
    doc.removeEventListener("click", click, true);
    setUiFeedback(null);
    closeUiSounds();
  };
}

/** in the app's root: listening while the setting is on */
export function useUiSounds(): void {
  const on = useApp((s) => s.settings?.uiSounds === true);
  useEffect(() => (on ? installUiSounds() : undefined), [on]);
}
