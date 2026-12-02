import { DEFAULT_BINDINGS, isCharacterBinding, type Command } from "@terno/core";
import { create } from "zustand";
import { getApp } from "~/state/app";
import { admit, onTipsReset, tipsOn } from "./tips";

/**
 * Plan 331: the key, after the mouse (Superhuman's way, and JetBrains' Key Promoter): the third time a button or a
 * sidebar row with a key (`data-shortcut`, set by IconButton and NavItem) is clicked, a small hint under it names the key
 * for next time. Once per command, never for a command already run from its key, and under the tips' rules (Settings →
 * Tips, one hint a day). A keyboard activation of the button isn't the slow way, so only pointer clicks count.
 */
export const NUDGE_AFTER = 3;
export const NUDGE_MS = 4000;
const KEY = "terno:shortcut-nudges";
/** keys a hint wouldn't help with: Escape closes what it's on */
const SKIP = new Set(["escape"]);

type Stored = { clicks: Partial<Record<Command, number>>; done: Command[] };

/** The hint that's up: what it's under and the key it names. */
export const useNudge = create<{ shown: { anchor: HTMLElement; keys: string } | null }>(() => ({ shown: null }));

// read once, then kept here (a key press checks a set, never storage)
let cache: Stored | null = null;
function stored(): Stored {
  if (cache) return cache;
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Stored>;
    cache = { clicks: parsed.clicks && typeof parsed.clicks === "object" ? parsed.clicks : {}, done: Array.isArray(parsed.done) ? parsed.done : [] };
  } catch {
    cache = { clicks: {}, done: [] };
  }
  return cache;
}
function save(next: Stored): void {
  cache = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // storage refused: a hint may come again, which is harmless
  }
}

onTipsReset(() => {
  cache = null;
  try {
    localStorage.removeItem(KEY);
  } catch {
    // nothing to forget
  }
  useNudge.setState({ shown: null });
});

/** The command a button's key runs: its first binding written that way. */
export function commandOfKeys(keys: string): Command | null {
  return DEFAULT_BINDINGS.find((b) => b.keys === keys)?.command ?? null;
}

/** A command run from its key: its hint is never needed. */
export function keyUsed(command: Command): void {
  const s = stored();
  if (s.done.includes(command)) return;
  const { [command]: _, ...clicks } = s.clicks;
  save({ clicks, done: [...s.done, command] });
}

/**
 * A pointer click on `el`, which carries a key. Counted; from the third, the hint opens a frame later if the button is
 * still there (Archive may have replaced what it was on) and the day is free: only then is it spent and the command done.
 */
export function clicked(el: HTMLElement, schedule: (run: () => void) => void = requestAnimationFrame): void {
  const keys = el.dataset.shortcut;
  if (!keys || SKIP.has(keys) || el.matches(":disabled, [aria-disabled=true]")) return;
  const command = commandOfKeys(keys);
  if (!command || !tipsOn()) return;
  // plan 188: single keys turned off in Settings aren't keys to suggest
  if (getApp().settings?.characterKeys === false && isCharacterBinding(keys)) return;
  const s = stored();
  if (s.done.includes(command)) return;
  const count = (s.clicks[command] ?? 0) + 1;
  save({ ...s, clicks: { ...s.clicks, [command]: count } });
  if (count < NUDGE_AFTER) return;
  schedule(() => {
    if (!el.isConnected || useNudge.getState().shown || stored().done.includes(command) || !admit()) return;
    keyUsed(command);
    useNudge.setState({ shown: { anchor: el, keys } });
  });
}

export const closeNudge = (): void => useNudge.setState({ shown: null });

/** The one listener (the app shell installs it): capture, so a button that stops its click still counts. */
export function installShortcutNudges(): () => void {
  const onClick = (e: MouseEvent) => {
    // detail 0: Enter or Space on a focused button, not the mouse
    if (e.detail === 0 || e.button !== 0 || !(e.target instanceof Element)) return;
    const el = e.target.closest<HTMLElement>("[data-shortcut]");
    if (el) clicked(el);
  };
  // another window's counts or reset (Codex code review #7): read again on the next use, never written over
  const onStorage = (e: StorageEvent) => {
    if (e.key === KEY || e.key === null) cache = null;
  };
  document.addEventListener("click", onClick, true);
  window.addEventListener("storage", onStorage);
  return () => {
    document.removeEventListener("click", onClick, true);
    window.removeEventListener("storage", onStorage);
  };
}
