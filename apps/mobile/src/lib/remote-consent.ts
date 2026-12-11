import { remoteAllowed } from "@terno/client/remote-consent";
import { useSyncExternalStore } from "react";

/**
 * Plan 37 on the phone: a message's "Load images", for the session (the desktop's `useRemoteConsent`): the setting says
 * always (never in Spam), or this message was allowed.
 */
let allowed: ReadonlySet<number> = new Set();
const listeners = new Set<() => void>();

export function allowRemoteFor(messageId: number): void {
  if (allowed.has(messageId)) return;
  allowed = new Set(allowed).add(messageId);
  for (const l of listeners) l();
}

/** another mailbox opened: its message ids are another mailbox's (plan 379 §1) */
export function clearRemoteConsent(): void {
  if (allowed.size === 0) return;
  allowed = new Set();
  for (const l of listeners) l();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function useRemoteAllowed(messageId: number, settings: { remoteImages: "ask" | "always"; spam: boolean }): boolean {
  const set = useSyncExternalStore(subscribe, () => allowed);
  return remoteAllowed(messageId, settings, set);
}
