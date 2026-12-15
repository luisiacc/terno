import { isCalendarPart, type InvitationAnswer, type InvitationView, type MessageDetail } from "@terno/core";
import { t } from "@terno/i18n";
import { create } from "zustand";
import { snack } from "~/lib/snack";
import { client } from "~/rpc/connection";

/**
 * Plan 464: the invitation cards of the conversations open in this window. Read whenever a message with a calendar part
 * shows (one `invitations.read` a conversation, however many of its messages carry one), so a conversation opened again
 * shows what's kept at once and then what's true now (a cancellation read elsewhere since, a send that settled); again
 * when a message's parts or place change (a part arriving, a move to or from Trash), when a send a card waits on moves on
 * (the `op` event), and after an answer. One read in flight a conversation, the newest asked for last: never on a timer,
 * never for the list. A bounded few conversations are kept.
 */

interface Entry {
  views: readonly InvitationView[] | null;
  loading: boolean;
  /** asked again while a read was in flight: one more when it ends */
  again: boolean;
  /** bumped by an answer's card: a read that began before it is older than what shows */
  version: number;
}

interface InvitationsState {
  byThread: ReadonlyMap<number, readonly InvitationView[]>;
}

export const useInvitations = create<InvitationsState>(() => ({ byThread: new Map() }));

const KEEP = 12;
const entries = new Map<number, Entry>();
let listening = false;

/** What a message would make the backend say differently: its calendar parts and its place. Null: it has none. */
export function invitationKey(m: Pick<MessageDetail, "id" | "attachments" | "isTrash" | "isSpam">): string | null {
  const parts = m.attachments.filter(isCalendarPart);
  if (!parts.length) return null;
  return `${m.id}:${parts.map((a) => `${a.id}/${a.assetId ?? ""}`).join(",")}:${m.isTrash ? "t" : ""}${m.isSpam ? "s" : ""}`;
}

function publish(): void {
  const byThread = new Map<number, readonly InvitationView[]>();
  for (const [id, e] of entries) if (e.views) byThread.set(id, e.views);
  useInvitations.setState({ byThread });
}

function listen(): void {
  if (listening) return;
  listening = true;
  // an answer's send moved on: its card says so (sent, failed, not sure)
  client.on("op", (op) => {
    if (op.kind !== "send") return;
    // a read in flight may come back without the op it would have named: it reads once more after
    for (const [threadId, e] of entries) if (e.loading || e.views?.some((v) => v.opId === op.id)) refresh(threadId);
  });
  // back from a disconnection: what settled meanwhile (the cards on screen stay mounted, so nothing else asks)
  client.onAttach(() => {
    for (const threadId of entries.keys()) refresh(threadId);
  });
}

/** A message with a calendar part shows (or its parts or place changed): its conversation is read, once for all its messages. */
export function needInvitations(threadId: number): void {
  listen();
  let e = entries.get(threadId);
  if (e) entries.delete(threadId);
  else e = { views: null, loading: false, again: false, version: 0 };
  // the most recently shown is the last let go
  entries.set(threadId, e);
  for (const id of entries.keys()) {
    if (entries.size <= KEEP) break;
    if (id !== threadId) entries.delete(id);
  }
  refresh(threadId);
}

/** Reads a conversation's cards: now, or once the read in flight ends (so the last answer published is the newest). */
function refresh(threadId: number): void {
  const e = entries.get(threadId);
  if (!e) return;
  if (e.loading) {
    e.again = true;
    return;
  }
  e.loading = true;
  // the other messages of the same render ask before it goes
  queueMicrotask(() => void load(threadId, e));
}

async function load(threadId: number, e: Entry): Promise<void> {
  e.again = false;
  const version = e.version;
  try {
    const views = await client.call("invitations.read", { threadId });
    if (entries.get(threadId) !== e) return;
    // an answer's card came back while this read was out: it's newer (the read after the answer says the rest)
    if (e.version !== version) {
      e.again = true;
      return;
    }
    e.views = views;
    publish();
  } catch {
    // the card stays as it was (or absent: the file tile is still there to open); the next showing reads again
  } finally {
    e.loading = false;
    if (e.again && entries.get(threadId) === e) refresh(threadId);
  }
}

function replace(threadId: number, view: InvitationView): void {
  const e = entries.get(threadId);
  if (!e?.views) return;
  e.version++;
  e.views = e.views.map((v) => (v.messageId === view.messageId && v.attachmentId === view.attachmentId ? view : v));
  publish();
}

/**
 * Answers the card as it shows: the backend refuses when the invitation changed under it. Either way the conversation is
 * read again after, so a send that settled before the card knew its op (or a read that crossed the answer) is caught.
 */
export async function answerInvitation(threadId: number, v: InvitationView, answer: InvitationAnswer): Promise<void> {
  try {
    const now = await client.call("invitations.answer", { threadId, messageId: v.messageId, attachmentId: v.attachmentId, uid: v.uid, recurrenceId: v.recurrenceId, sequence: v.sequence, stamp: v.stamp, answer });
    replace(threadId, now);
    if (now.delivery === "sending" || now.delivery === "sent") snack(t(`invitation.sent.${answer}`, { name: v.organizer?.name || v.organizer?.email || "" }));
  } catch (error) {
    snack.error(error instanceof Error ? error.message : String(error));
  } finally {
    refresh(threadId);
  }
}

/** For tests: forget every conversation read. */
export function resetInvitations(): void {
  entries.clear();
  useInvitations.setState({ byThread: new Map() });
}
