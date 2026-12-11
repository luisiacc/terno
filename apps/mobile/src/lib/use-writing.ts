import type { Watched } from "@terno/client/autosaved-list";
import { useSyncExternalStore } from "react";
import { useClient } from "../client-context";
import { useBoot } from "./boot";
import { setWritingAccounts, writingLists, type WritingLists } from "./writing";

/** Plan 382: this connection's snippets and signatures (`writingLists`), the signatures first from the bootstrap. */
export function useWriting(): WritingLists {
  const client = useClient();
  const boot = useBoot();
  const lists = writingLists(client);
  if (boot) {
    setWritingAccounts(boot.accounts);
    if (lists.signatureCells.list.get() === null && boot.signatures) lists.signatureCells.list.set(boot.signatures);
  }
  return lists;
}

/** A cell's value, drawn again when it changes */
export const useWatched = <T>(c: Watched<T>): T => useSyncExternalStore(c.subscribe, c.get);
