import { threadsChanged } from "@terno/client/query";
import { useMemo } from "react";
import { useRpc } from "./use-rpc";

/**
 * Plan 562: a conversation's drafts, scoped to `threadId` on the server instead of fetching every draft in the mailbox.
 * Watches both `"drafts"` and `threadsChanged([threadId])` so sends and source-message deletions (which emit `"changed"`,
 * never `"drafts"`) refresh the reader's drafts too.
 */
export function useReaderDrafts(threadId: number, active: boolean, again: number) {
  const { data, error } = useRpc("drafts.list", active ? { threadId } : null, ["drafts", threadsChanged([threadId])], again);
  const drafts = useMemo(() => (data ?? []).filter((d) => d.threadId === threadId).sort((a, b) => b.updatedAt - a.updatedAt), [data, threadId]);
  // the AI card prepares nothing until it knows whether there's a draft here (a list that couldn't be read says none)
  return { drafts, draftsRead: data !== undefined || error !== null, draftsError: error };
}
