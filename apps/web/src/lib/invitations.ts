import { conversationInvitationKey, invitations, NO_INVITATIONS, type InvitationsState } from "@terno/client/invitations";
import type { InvitationAnswer, InvitationView, MessageDetail } from "@terno/core";
import { t } from "@terno/i18n";
import { useEffect } from "react";
import { create } from "zustand";
import { snack } from "~/lib/snack";
import { client } from "~/rpc/connection";

/**
 * Plans 464 and 466: the invitation lines of the conversations open in this window, on the shared engine
 * (`@terno/client/invitations`, which says when a conversation is read and what a line says): this host keeps what's
 * shown in a zustand store, says what the engine has to say in the snack, and reads again on a reconnection.
 */
export const useInvitations = create<InvitationsState>(() => NO_INVITATIONS);

const engine = invitations({
  rpc: client,
  // the client's method reads `this` (Codex's critique 8)
  onAttach: (listener) => client.onAttach(listener),
  state: { get: () => useInvitations.getState(), set: (next) => useInvitations.setState(next, true) },
  sent: (answer, name) => snack(t(`invitation.sent.${answer}`, { name })),
  error: (message) => snack.error(message),
});

/** A conversation with a calendar part shows (or one of its messages' parts or places changed): it's read, once for all. */
export const needInvitations = (threadId: number): void => engine.need(threadId);

/** A conversation's reader: its invitations read as it shows, and again when any message's calendar parts or place change. */
export function useInvitationsRead(threadId: number, messages: readonly Pick<MessageDetail, "id" | "attachments" | "isTrash" | "isSpam">[]): void {
  const key = conversationInvitationKey(messages);
  useEffect(() => {
    if (key) needInvitations(threadId);
  }, [threadId, key]);
}

export const answerInvitation = (threadId: number, v: InvitationView, answer: InvitationAnswer): Promise<void> => engine.answer(threadId, v, answer);
