import { controllerFor } from "./controller";

/**
 * A change made to a draft outside its text (Remove quoted text), which ⌘Z in the text takes back first while the text
 * is still as it was then: the last thing done is what's undone, never the typing before it (the UI rating). One per
 * draft: any change to the text ends it (its document is another one), and so does a newer step. A few drafts' at most.
 */
const steps = new Map<string, { doc: unknown; undo: () => boolean }>();
const KEPT = 8;

/** `undo` is false when there was nothing left to take back (the quote already added back): ⌘Z then undoes the text. */
export function noteOutsideStep(key: string, undo: () => boolean): void {
  steps.delete(key);
  const c = controllerFor(key);
  if (!c) return;
  steps.set(key, { doc: c.docToken(), undo });
  for (const old of [...steps.keys()].slice(0, Math.max(0, steps.size - KEPT))) steps.delete(old);
}

/** ⌘Z in the text: true when it took back the draft's outside step (its text still the document `doc`). */
export function takeOutsideStep(key: string, doc: unknown): boolean {
  const step = steps.get(key);
  if (!step) return false;
  steps.delete(key);
  return step.doc === doc && step.undo();
}
