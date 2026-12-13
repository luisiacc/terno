/**
 * Plan 444: interface sounds, off by default (Settings → General → Sounds). While on, a document listener and the ui
 * package's feedback channel: a primary press plays what it's on (classify.ts), the moment the finger goes down, like
 * a key (the owner: on press, not release), and a context menu opened by the pointer plays the menu tap. A right
 * press, or Control-press on a Mac, is the menu's alone. The keyboard is silent: it never presses. Off, nothing
 * listens and nothing is held.
 */
import { useEffect } from "react";
import { setUiFeedback } from "@terno/ui/lib/ui-feedback";
import { useApp } from "~/state/app";
import { soundFor } from "./classify";
import { closeUiSounds, openUiSounds, playUiSound, wakeUiSounds } from "./player";

// where Control-press is a right-click
const isMac = typeof navigator !== "undefined" && /Mac/.test(navigator.platform);

export function installUiSounds(doc: Document = document): () => void {
  // capture: an inner button that stops its row from acting still sounds
  const press = (e: PointerEvent) => {
    if (!e.isPrimary) return;
    wakeUiSounds();
    if (e.button !== 0 || (isMac && e.ctrlKey) || !(e.target instanceof Element)) return;
    const kind = soundFor(e.target);
    if (kind) playUiSound(kind);
  };
  openUiSounds();
  doc.addEventListener("pointerdown", press, true);
  setUiFeedback((kind) => playUiSound(kind));
  return () => {
    doc.removeEventListener("pointerdown", press, true);
    setUiFeedback(null);
    closeUiSounds();
  };
}

/** in the app's root: listening while the setting is on */
export function useUiSounds(): void {
  const on = useApp((s) => s.settings?.uiSounds === true);
  useEffect(() => (on ? installUiSounds() : undefined), [on]);
}
