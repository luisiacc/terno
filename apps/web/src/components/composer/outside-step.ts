import { controllerFor } from "./controller";

/**
 * A change made to a draft outside its text (Remove quoted text), which Undo in the text (⌘Z or the format bar's) takes
 * back first while the text is still as it was then: the last thing done is what's undone, never the typing before it
 * (the UI rating). One per draft: any change to the text ends it (its document is another one), as do a newer step, the
 * step's own check (the recipients changed since) and the editor going (the draft left). A few drafts' at most.
 */
const steps = new Map<string, { doc: unknown; undo: () => boolean }>();
const KEPT = 8;

/** `undo` is false when there was nothing left to take back (the quote already added back): Undo then undoes the text. */
export function noteOutsideStep(key: string, undo: () => boolean): void {
  steps.delete(key);
  const c = controllerFor(key);
  if (!c) return;
  steps.set(key, { doc: c.docToken(), undo });
  for (const old of [...steps.keys()].slice(0, Math.max(0, steps.size - KEPT))) steps.delete(old);
  // typing after it is a new undo step, never one with the typing before it; the format bar's Undo wakes
  c.stepBetween();
}

/** Whether Undo in the text (its document `doc`) has the draft's outside step to take back. */
export function hasOutsideStep(key: string, doc: unknown): boolean {
  return steps.get(key)?.doc === doc;
}

/** Undo in the text: true when it took back the draft's outside step (its text still the document `doc`). */
export function takeOutsideStep(key: string, doc: unknown): boolean {
  const step = steps.get(key);
  if (!step) return false;
  steps.delete(key);
  const took = step.doc === doc && step.undo();
  controllerFor(key)?.stepBetween();
  return took;
}

/** The draft's editor went: a step from before never comes back with it. */
export function dropOutsideStep(key: string): void {
  steps.delete(key);
}
