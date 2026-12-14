import { createUndo, runOnce, type Undo } from "@terno/client/undo";
import { t } from "@terno/i18n";

/**
 * The phone's snack, without its drawing (plan 375): what an act did, in words, with its Undo, one at a time (a new one
 * replaces the last). The Undo is the shared token (@terno/client/undo): pressed twice, it runs once; when it fails, the
 * snack says so and offers the same Undo again (Neon's review, 11), after any newer snack with an Undo of its own, which
 * it never takes away (the phone has no other way to reach it: Astra's review). Each is said once to VoiceOver and TalkBack, by
 * `announce`, never also as a live region (it was heard twice on Android).
 */

export interface SnackShown {
  id: number;
  text: string;
  /** an error says what failed */
  error?: boolean;
  undo?: Undo;
  /** the Undo is offered again, after it failed: its button says Retry */
  retry?: boolean;
  /** its button says this instead (an error's own way on: Open draft) */
  action?: string;
}

let current: SnackShown | null = null;
/** a failed Undo's Retry, waiting for the snack in front of it to go */
let waiting: SnackShown | null = null;
let nextId = 1;
/** the last one that went by its own time or the user's hand (not replaced) */
let lastDismissed = 0;
/** bumped by `clear`: an Undo still running from before says nothing after it (Astra's plan 379 review) */
let era = 0;
let announce: (text: string) => void = () => {};
const listeners = new Set<() => void>();
const publish = (s: SnackShown | null) => {
  current = s;
  for (const l of listeners) l();
  if (s) announce(s.text);
};

export const snack = {
  /** each says its id: what waits for it to go (`gone`) */
  show(text: string, run?: (() => Promise<unknown>) | null): number {
    const id = nextId++;
    publish({ id, text, ...(run ? { undo: createUndo(run) } : {}) });
    return id;
  },
  error(text: string, retry?: Undo): number {
    const id = nextId++;
    publish({ id, text, error: true, ...(retry ? { undo: retry, retry: true } : {}) });
    return id;
  },
  /** an error with its own way on (Open draft), run once */
  errorWith(text: string, action: string, run: () => Promise<unknown>): number {
    const id = nextId++;
    publish({ id, text, error: true, undo: createUndo(run), action });
    return id;
  },
  /** plan 382: words with an Undo made elsewhere (a deleted snippet's, from the shared list) */
  offer(text: string, undo: Undo): void {
    publish({ id: nextId++, text, undo });
  },
  /** news with a way to it (a device added: Open Devices), run once */
  showWith(text: string, action: string, run: () => Promise<unknown>): number {
    const id = nextId++;
    publish({ id, text, undo: createUndo(run), action });
    return id;
  },
  /**
   * Plan 449 (Codex 9; Codex review 8): resolves once that snack is no longer shown, saying how: `dismissed` (its time
   * ran out, or it was closed or acted on) or `replaced` (another took its place, or the mailbox changed, maybe before it
   * was ever seen)
   */
  gone(id: number): Promise<"dismissed" | "replaced"> {
    if (current?.id !== id) return Promise.resolve(lastDismissed === id ? "dismissed" : "replaced");
    return new Promise((resolve) => {
      const l = () => {
        if (current?.id === id) return;
        listeners.delete(l);
        resolve(lastDismissed === id ? "dismissed" : "replaced");
      };
      listeners.add(l);
    });
  },
  /** a failure after part of the act was stored: says so, with that part's Undo (Astra's step 2 review, 5) */
  failedWithUndo(text: string, run: () => Promise<unknown>): void {
    publish({ id: nextId++, text, error: true, undo: createUndo(run) });
  },
  /** another mailbox opened: no Undo of the last one's is offered in it (plan 379 §1) */
  clear(): void {
    era++;
    waiting = null;
    publish(null);
  },
  dismiss(id: number): void {
    if (current?.id !== id) return;
    lastDismissed = id;
    const next = waiting;
    waiting = null;
    publish(next);
  },
  /** its button: the snack goes and the Undo runs, once; a failure says so with a retry */
  undo(shown: SnackShown): void {
    const undo = shown.undo;
    if (!undo) return;
    snack.dismiss(shown.id);
    const mine = era;
    runOnce(undo).catch((error: unknown) => {
      if (mine !== era) return;
      const text = t("snack.undoFailed", { error: error instanceof Error ? error.message : String(error) });
      if (current?.undo && current.undo !== undo) waiting = { id: nextId++, text, error: true, undo, retry: true };
      else snack.error(text, undo);
    });
  },
  current: (): SnackShown | null => current,
  subscribe(l: () => void): () => void {
    listeners.add(l);
    return () => listeners.delete(l);
  },
  /** the host's screen reader (set once, by the snack's view) */
  announceWith(fn: (text: string) => void): void {
    announce = fn;
  },
};
