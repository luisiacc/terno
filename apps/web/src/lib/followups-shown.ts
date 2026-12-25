import { create } from "zustand";
import { readStorage, writeStorage } from "~/lib/storage";

/**
 * Plan 296: whether the reader shows a conversation's follow-up cards, one choice for every conversation (as the summary's
 * disclosure is), kept across launches. Hiding changes nothing about the follow-ups themselves.
 */
const KEY = "terno:followupsShown";

const stored = (): boolean => readStorage(KEY) !== "hidden";

export const useFollowupsShown = create<{ shown: boolean }>(() => ({ shown: stored() }));

// another window's choice (a web tab taking the mailbox over keeps the page it had): this one follows (Codex code review)
globalThis.addEventListener?.("storage", (e: StorageEvent) => {
  if (e.key === KEY) useFollowupsShown.setState({ shown: stored() });
});

export function setFollowupsShown(shown: boolean): void {
  useFollowupsShown.setState({ shown });
  writeStorage(KEY, shown ? "shown" : "hidden");
}
