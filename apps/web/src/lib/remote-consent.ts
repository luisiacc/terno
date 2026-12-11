import { remoteAllowed as remoteAllowedBy } from "@terno/client/remote-consent";
import { create } from "zustand";

/**
 * "Cargar contenido", per message, for the session: the reader and printing
 * read the same answer, so a print never loads what the reader didn't.
 */
export const useRemoteConsent = create<{ allowed: ReadonlySet<number> }>(() => ({ allowed: new Set() }));

export function allowRemoteFor(messageId: number): void {
  const { allowed } = useRemoteConsent.getState();
  if (!allowed.has(messageId)) useRemoteConsent.setState({ allowed: new Set(allowed).add(messageId) });
}

export function remoteAllowed(messageId: number, settings: { remoteImages: "ask" | "always"; spam?: boolean }, allowed: ReadonlySet<number> = useRemoteConsent.getState().allowed): boolean {
  return remoteAllowedBy(messageId, settings, allowed);
}
