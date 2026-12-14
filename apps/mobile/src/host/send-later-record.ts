import { File, Paths } from "expo-file-system";
import { fileUrl, pathOf } from "./expo";

/**
 * Plan 449 (Codex 11): the composer's "Don't send if they reply", remembered on this phone as the desktop's switch is
 * (plan 435), off until turned on, in the app's own Documents (never synced), as send-later.json. Apart from any one
 * scheduled send's condition, which is that send's own.
 */
const file = () => new File(fileUrl(`${pathOf(Paths.document.uri)}/send-later.json`));

let held: boolean | null = null;
const listeners = new Set<() => void>();

export const sendLaterRecord = {
  unlessReply(): boolean {
    if (held !== null) return held;
    try {
      const f = file();
      held = f.exists && (JSON.parse(f.textSync()) as { unlessReply?: unknown }).unlessReply === true;
    } catch {
      held = false;
    }
    return held;
  },
  /** shown at once; one that can't be written is back to what it was next launch, at most */
  setUnlessReply(on: boolean): void {
    if (sendLaterRecord.unlessReply() === on) return;
    held = on;
    for (const l of listeners) l();
    try {
      file().writeSync(JSON.stringify({ unlessReply: on }));
    } catch {
      // as it was, next launch
    }
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
};
