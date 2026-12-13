import { File, Paths } from "expo-file-system";
import { feedbackOf, type Feedback } from "../lib/feedback";
import { fileUrl, pathOf } from "./expo";

/** Plan 437: this phone's sounds and haptics, in the app's own Documents (never synced: it's this phone's), as feedback.json */
const file = () => new File(fileUrl(`${pathOf(Paths.document.uri)}/feedback.json`));

/** read once a launch, synchronously (a haptic asks on its frame); what's changed is held too, so a file that can't be written still counts for this launch */
let held: Feedback | null = null;
const listeners = new Set<() => void>();

export const feedbackRecord = {
  get(): Feedback {
    if (held) return held;
    try {
      const f = file();
      held = feedbackOf(f.exists ? f.textSync() : null);
    } catch {
      held = feedbackOf(null);
    }
    return held;
  },
  /** a change from Settings, shown at once; written only when it changes something. One that can't be written is back to what it was next launch, at most. */
  change(change: Partial<Feedback>): void {
    const now = feedbackRecord.get();
    const next = { ...now, ...change };
    if ((Object.keys(next) as (keyof Feedback)[]).every((k) => next[k] === now[k])) return;
    held = next;
    for (const l of listeners) l();
    // synchronous (a few bytes): writes can't overlap and a failure is caught here (`write` is a promise: Astra's plan
    // review, 3); a torn file reads as the defaults
    try {
      file().writeSync(JSON.stringify(next));
    } catch {
      // as it was, next launch
    }
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
};
