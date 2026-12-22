import { File, Paths } from "expo-file-system";
import { askRecordOf, type AskRecord } from "../lib/notify-ask";
import { fileUrl, pathOf } from "./expo";

/** Plans 381 and 540: what this phone answered about notifications, in the app's own Documents (never synced: it's this phone's) */
const file = () => new File(fileUrl(`${pathOf(Paths.document.uri)}/notify.json`));

/** read once a launch; what's noted is held here too, so a file that can't be written still counts for this launch */
let held: AskRecord | null = null;
const listeners = new Set<() => void>();

export const notifyRecord = {
  read(): AskRecord {
    if (held) return held;
    try {
      const f = file();
      held = askRecordOf(f.exists ? f.textSync() : null);
    } catch {
      held = askRecordOf(null);
    }
    return held;
  },
  /** one that can't be written asks again next launch, at most: never a failure the person sees */
  note(change: Partial<AskRecord>): void {
    held = { ...notifyRecord.read(), ...change };
    try {
      file().write(JSON.stringify(held));
    } catch {
      // asked again on a later launch
    }
    for (const l of listeners) l();
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
};
