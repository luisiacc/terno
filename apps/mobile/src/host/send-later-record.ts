import { File, Paths } from "expo-file-system";
import { fileUrl, pathOf } from "./expo";

/**
 * Plan 449 (Codex 11): the composer's "Don't send if they reply", remembered on this phone as the desktop's switch is
 * (plan 435), off until turned on, and whether "Hold Send to send it later" was shown (once), in the app's own Documents
 * (never synced), as send-later.json. Apart from any one scheduled send's condition, which is that send's own.
 */
const file = () => new File(fileUrl(`${pathOf(Paths.document.uri)}/send-later.json`));

interface Held {
  unlessReply: boolean;
  tipShown: boolean;
}
let held: Held | null = null;
const listeners = new Set<() => void>();

function read(): Held {
  if (held) return held;
  try {
    const f = file();
    const j = f.exists ? (JSON.parse(f.textSync()) as Record<string, unknown>) : {};
    held = { unlessReply: j.unlessReply === true, tipShown: j.tipShown === true };
  } catch {
    held = { unlessReply: false, tipShown: false };
  }
  return held;
}

/** shown at once; one that can't be written is back to what it was next launch, at most */
function write(next: Held): void {
  held = next;
  for (const l of listeners) l();
  try {
    file().writeSync(JSON.stringify(next));
  } catch {
    // as it was, next launch
  }
}

export const sendLaterRecord = {
  unlessReply: (): boolean => read().unlessReply,
  setUnlessReply(on: boolean): void {
    if (read().unlessReply !== on) write({ ...read(), unlessReply: on });
  },
  tipShown: (): boolean => read().tipShown,
  markTipShown(): void {
    if (!read().tipShown) write({ ...read(), tipShown: true });
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
};
