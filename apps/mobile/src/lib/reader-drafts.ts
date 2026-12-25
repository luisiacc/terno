import { threadsChanged } from "@terno/client/query";
import type { ScheduledSnapshot } from "@terno/core/rpc";
import { useMemo, useState, useSyncExternalStore } from "react";
import { composer } from "./composer";
import { heldBackKey } from "./scheduled";
import { useRpc } from "./use-rpc";

/**
 * Plan 562: a conversation's drafts, scoped to `threadId` on the server instead of fetching every draft in the mailbox.
 * Watches `"drafts"`, `threadsChanged([threadId])` (sends and deleted/orphaned source messages emit `"changed"`, never
 * `"drafts"`), composer saves/closes (`composer.touched`), and scheduled-send transitions (`heldBackKey`, since a
 * cancel emits no `"drafts"` event — plan 449).
 */
export function useReaderDrafts(threadId: number, active: boolean, scheduledSnap: ScheduledSnapshot | undefined) {
  const touched = useSyncExternalStore(composer.subscribe, composer.touched);
  const key = heldBackKey(scheduledSnap);
  const [seen, setSeen] = useState({ key, n: 0 });
  const heldBack = seen.key === key ? seen.n : (setSeen({ key, n: seen.n + 1 }), seen.n + 1);
  const { data, error } = useRpc("drafts.list", active ? { threadId } : null, ["drafts", threadsChanged([threadId])], touched + heldBack);
  const drafts = useMemo(() => (data ?? []).filter((d) => d.threadId === threadId).sort((a, b) => b.updatedAt - a.updatedAt), [data, threadId]);
  // the AI card prepares nothing until it knows whether there's a draft here (a list that couldn't be read says none)
  return { drafts, draftsRead: data !== undefined || error !== null, draftsError: error };
}
