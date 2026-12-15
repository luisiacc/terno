import { cell } from "@terno/client/autosaved-list";
import { invitations, NO_INVITATIONS, type Invitations, type InvitationsState } from "@terno/client/invitations";
import type { RpcLike } from "@terno/client/rpc";
import type { InvitationAnswer, InvitationView } from "@terno/core";
import { t } from "@terno/i18n";
import { useEffect, useSyncExternalStore } from "react";
import { snack } from "../ui/snack-store";

/**
 * Plan 466: the phone as a host of the shared invitations engine (`@terno/client/invitations`: when a conversation's
 * invitations are read, and what a line says). One engine, the open mailbox's client's: asking for another client's stops
 * the last one, and so does a mailbox switch (`stopInvitations`), so nothing of one mailbox shows or is said in another,
 * not even an answer that settles after (Codex's critique 2). Its engine runs in the app, so there's no reconnection.
 */
interface Held {
  client: object | null;
  state: InvitationsState;
}

const held = cell<Held>({ client: null, state: NO_INVITATIONS });
let engine: { client: object; it: Invitations } | null = null;

function engineOf(client: RpcLike): Invitations {
  if (engine?.client === client) return engine.it;
  engine?.it.stop();
  const it = invitations({
    rpc: client,
    state: { get: () => (held.get().client === client ? held.get().state : NO_INVITATIONS), set: (state) => held.set({ client, state }) },
    sent: (answer, name) => snack.show(t(`invitation.sent.${answer}`, { name })),
    error: (message) => void snack.error(message),
  });
  engine = { client, it };
  return it;
}

/** The mailbox is switching: the open one's invitations go, and an answer still on its way says nothing after. */
export function stopInvitations(): void {
  engine?.it.stop();
  engine = null;
  held.set({ client: null, state: NO_INVITATIONS });
}

/** What `client`'s engine shows: nothing of another mailbox's. */
export function useInvitations(client: object): InvitationsState {
  const now = useSyncExternalStore(held.subscribe, held.get);
  return now.client === client ? now.state : NO_INVITATIONS;
}

/**
 * A conversation's invitations read while it's really open and in front (`active`: never a long press's preview, nor the
 * reader loaded under one, Codex's critique 3), again each time it comes back into view (another screen may have read a
 * cancellation meanwhile: critique 4), and when a key changes. The conversation watches with its messages' key (any
 * calendar part or place changing, critique 5: `conversationInvitationKey`), each line with its own message's
 * (`invitationKey`), so a message unfolded reads again (Codex's code review, 2). Reads asked in one render are one.
 */
export function useInvitationsRead(client: RpcLike, threadId: number, key: string | null, active: boolean): void {
  useEffect(() => (key && active ? engineOf(client).watch(threadId) : undefined), [client, threadId, key, active]);
}

export const answerInvitation = (client: RpcLike, threadId: number, v: InvitationView, answer: InvitationAnswer): Promise<void> => engineOf(client).answer(threadId, v, answer);
