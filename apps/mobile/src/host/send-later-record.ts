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
  /** the send ops whose end was said (plan 449, Codex review 3), the newest last, at most OPS_KEPT */
  opsSaid: string[];
}
const OPS_KEPT = 200;
let held: Held | null = null;
const listeners = new Set<() => void>();

function read(): Held {
  if (held) return held;
  try {
    const f = file();
    const j = f.exists ? (JSON.parse(f.textSync()) as Record<string, unknown>) : {};
    held = { unlessReply: j.unlessReply === true, tipShown: j.tipShown === true, opsSaid: Array.isArray(j.opsSaid) ? j.opsSaid.filter((x): x is string => typeof x === "string").slice(-OPS_KEPT) : [] };
  } catch {
    held = { unlessReply: false, tipShown: false, opsSaid: [] };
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
  /** a send op's end said on this phone, once ever (scheduled-failures' OpsSaid) */
  opsSaid: {
    has: (id: string): boolean => read().opsSaid.includes(id),
    add(id: string): void {
      if (!read().opsSaid.includes(id)) write({ ...read(), opsSaid: [...read().opsSaid, id].slice(-OPS_KEPT) });
    },
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
};
