import { isCalendarPart, type InvitationAnswer, type InvitationView, type MessageDetail } from "@terno/core";
import { t } from "@terno/i18n";
import { create } from "zustand";
import { snack } from "~/lib/snack";
import { client } from "~/rpc/connection";

/**
 * Plan 460: the invitation cards of the conversations open in this window. Read on open (one `invitations.read` a
 * conversation, however many of its messages carry a calendar part), again when a message of it changes what the
 * backend would say (a new part, a move to or from Trash), and when a send it shows the progress of moves on (the `op`
 * event): never on a timer and never for the list. A bounded few conversations are kept, so going back is instant.
 */

interface Entry {
  /** what each message asked for, by its parts and place: the views answer these */
  asked: Set<string>;
  views: readonly InvitationView[] | null;
  loading: boolean;
  /** a message asked for something the read in flight didn't */
  again: boolean;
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
    for (const [threadId, e] of entries) if (e.views?.some((v) => v.opId === op.id)) void load(threadId);
  });
  // another backend (a reconnect): what was read may not hold
  client.onAttach(() => {
    for (const e of entries.values()) e.asked.clear();
  });
}

/** A message with a calendar part is on screen: its conversation's cards are read, once for all its messages. */
export function needInvitations(threadId: number, key: string): void {
  listen();
  let e = entries.get(threadId);
  if (e?.asked.has(key)) {
    // the most recently shown is the last let go
    entries.delete(threadId);
    entries.set(threadId, e);
    return;
  }
  if (!e) {
    e = { asked: new Set(), views: null, loading: false, again: false };
    entries.set(threadId, e);
    for (const id of entries.keys()) {
      if (entries.size <= KEEP) break;
      if (id !== threadId) entries.delete(id);
    }
  }
  e.asked.add(key);
  if (e.loading) {
    e.again = true;
    return;
  }
  // the other messages of the same render ask before it goes
  e.loading = true;
  queueMicrotask(() => void load(threadId));
}

async function load(threadId: number): Promise<void> {
  const e = entries.get(threadId);
  if (!e) return;
  e.loading = true;
  e.again = false;
  try {
    const views = await client.call("invitations.read", { threadId });
    if (entries.get(threadId) !== e) return;
    e.views = views;
    publish();
  } catch {
    // the card stays as it was (or absent): the file tile is still there to open
  } finally {
    e.loading = false;
    if (e.again && entries.get(threadId) === e) void load(threadId);
  }
}

function replace(threadId: number, view: InvitationView): void {
  const e = entries.get(threadId);
  if (!e?.views) return;
  e.views = e.views.map((v) => (v.messageId === view.messageId && v.attachmentId === view.attachmentId ? view : v));
  publish();
}

/** Answers the card as it shows: the backend refuses when the invitation changed under it, and the card is read again. */
export async function answerInvitation(threadId: number, v: InvitationView, answer: InvitationAnswer): Promise<void> {
  try {
    const now = await client.call("invitations.answer", { threadId, messageId: v.messageId, attachmentId: v.attachmentId, uid: v.uid, recurrenceId: v.recurrenceId, sequence: v.sequence, stamp: v.stamp, answer });
    replace(threadId, now);
    if (now.delivery === "sending" || now.delivery === "sent") snack(t(`invitation.sent.${answer}`, { name: v.organizer?.name || v.organizer?.email || "" }));
  } catch (error) {
    snack.error(error instanceof Error ? error.message : String(error));
    void load(threadId);
  }
}

/** For tests: forget every conversation read. */
export function resetInvitations(): void {
  entries.clear();
  useInvitations.setState({ byThread: new Map() });
}
