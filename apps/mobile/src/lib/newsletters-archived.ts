import { useSyncExternalStore } from "react";

/**
 * Plan 466 (plan 312's `takenAway` on the phone): the newsletters archived from their page this session. The page leaves
 * one out while it's out of the Inbox, so it stays off after Back and in again; an Undo or a failure forgets it.
 */
let archived: ReadonlySet<number> = new Set();
const listeners = new Set<() => void>();
const publish = (next: ReadonlySet<number>) => {
  archived = next;
  for (const l of listeners) l();
};

export const newslettersArchived = {
  get: (): ReadonlySet<number> => archived,
  subscribe(l: () => void): () => void {
    listeners.add(l);
    return () => listeners.delete(l);
  },
  add(threadId: number): void {
    if (!archived.has(threadId)) publish(new Set(archived).add(threadId));
  },
  forget(threadId: number): void {
    if (!archived.has(threadId)) return;
    const next = new Set(archived);
    next.delete(threadId);
    publish(next);
  },
  /** another mailbox opened: its thread ids are another mailbox's (plan 379 §1) */
  clear(): void {
    if (archived.size) publish(new Set());
  },
};

export const useNewslettersArchived = (): ReadonlySet<number> => useSyncExternalStore(newslettersArchived.subscribe, newslettersArchived.get);
