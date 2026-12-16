import { isCalendarPart, type InvitationAnswer, type InvitationView, type MessageDetail } from "@terno/core";
import { t } from "@terno/i18n";
import type { Cell } from "./autosaved-list";
import { eventWhen, type EventWhen } from "./invitation-time";
import type { RpcLike } from "./rpc";

/**
 * Plans 464 and 467: an invitation's line above its message, for every host (moved from the web for the phone). What a
 * line says is `invitationLine`'s; when a conversation's invitations are read is the engine's (`invitations`). The host
 * keeps what's shown in a cell it draws from (the web's zustand store, the phone's `cell`) and says what the engine has
 * to say (`sent`, `error`).
 */

type Placed = Pick<MessageDetail, "id" | "attachments" | "isTrash" | "isSpam">;
type Shown = Pick<MessageDetail, "from" | "attachments" | "isSpam" | "isTrash">;

/** What would make the backend say differently of a message: its calendar parts and its place. Null: it has none. */
export function invitationKey(m: Placed): string | null {
  const parts = m.attachments.filter(isCalendarPart);
  if (!parts.length) return null;
  return `${m.id}:${parts.map((a) => `${a.id}/${a.assetId ?? ""}`).join(",")}:${m.isTrash ? "t" : ""}${m.isSpam ? "s" : ""}`;
}

/**
 * The same for a whole conversation: the backend reads every message's parts together, so a folded one changing (a
 * cancellation's part arriving) changes what the open one says (plan 467, Codex's critique 5). Null: none has a part.
 */
export function conversationInvitationKey(messages: readonly Placed[]): string | null {
  const keys = messages.map(invitationKey).filter((k): k is string => k !== null);
  return keys.length ? keys.join("|") : null;
}

/** an invitation's place in what's pending: its conversation, message and part */
export const pendingKey = (threadId: number, v: Pick<InvitationView, "messageId" | "attachmentId">) => `${threadId}:${v.messageId}:${v.attachmentId}`;

export interface InvitationLine {
  when: EventWhen | null;
  /** Accept, Maybe and Decline are offered */
  canAnswer: boolean;
  /** the answer that shows: the one just picked, else the backend's */
  answer: InvitationAnswer | null;
  /** in place of the answers: it was updated or cancelled since this email */
  overtaken: string | null;
  /** one line each under it */
  notes: string[];
}

const OVERTAKEN = { updated: "invitation.status.updated", wasCancelled: "invitation.status.wasCancelled" } as const;

/**
 * Whether a view shows a line, and what it says (the owner's review of plan 464): to a guest where email is the answer
 * (or a connected calendar, plan 475 §6.1, which only ever shows an answerable one), when it's answerable, overtaken since this email (which the body can't know), or with an answer that didn't surely go
 * (never lost to a later state). Every other state its email says itself, and Gmail and Outlook hold the invitation in
 * their calendars. `sender`: the message's From address; `picked`: an answer on its way from this screen.
 */
export function invitationLine(v: InvitationView, message: Shown, picked: InvitationAnswer | null = null, now = Date.now()): InvitationLine | null {
  // the message as it is now, not as the last read found it (Codex's critique 6): a part it no longer has shows nothing
  // (Codex's code review, 3), Spam shows nothing, and Trash only an answer that didn't surely go (review, 5)
  if (!message.attachments.some((a) => a.id === v.attachmentId && isCalendarPart(a))) return null;
  const overtaken = !message.isTrash && (v.status === "updated" || v.status === "wasCancelled");
  const unsure = v.delivery === "failed" || v.delivery === "uncertain";
  if (message.isSpam || v.you === null) return null;
  // Gmail and Outlook hold the invitation in their calendars: a line only where Terno answers there (plan 475 §6.1)
  if (v.route !== "email" && !(v.canAnswer && v.status === "open")) return null;
  const canAnswer = v.canAnswer && !message.isTrash;
  if (!((canAnswer && v.status === "open") || overtaken || unsure)) return null;
  const sender = message.from.email;
  const org = v.organizer;
  const notes = [
    // the answer goes to the organizer, who isn't always who sent the email (an assistant, a shared calendar): said first
    canAnswer && org && org.email.toLowerCase() !== sender.toLowerCase() && t("invitation.answerTo", { who: org.name ? `${org.name} (${org.email})` : org.email }),
    !v.answer && v.earlierAnswer && t("invitation.earlier"),
    // with no answers left to pick, a failure says what happened without asking to pick again
    v.delivery && v.delivery !== "sent" && !picked && t(canAnswer || v.delivery === "sending" ? `invitation.delivery.${v.delivery}` : `invitation.delivery.${v.delivery}Closed`),
  ].filter((n): n is string => !!n);
  return { when: eventWhen(v.start, v.end, now), canAnswer, answer: picked ?? v.answer, overtaken: overtaken ? t(OVERTAKEN[v.status as keyof typeof OVERTAKEN]) : null, notes };
}

export interface InvitationsState {
  /** what's shown, by conversation */
  byThread: ReadonlyMap<number, readonly InvitationView[]>;
  /** answers on their way, by `pendingKey`: shown at once, and the invitation takes no other until they settle */
  pending: ReadonlyMap<string, InvitationAnswer>;
}

export const NO_INVITATIONS: InvitationsState = { byThread: new Map(), pending: new Map() };

export interface InvitationsHost {
  rpc: RpcLike;
  /** a reconnection (the web's): every conversation kept is read again. The phone's engine is in the app, never away. */
  onAttach?: (listener: () => void) => () => void;
  /** what's shown */
  state: Cell<InvitationsState>;
  /** an answer went on its way to `name` */
  sent: (answer: InvitationAnswer, name: string) => void;
  error: (message: string) => void;
}

export interface Invitations {
  /**
   * A conversation with a calendar part shows (or a message with one unfolds, or their parts or place changed): it's read,
   * once however many ask in the same render, and kept up to date until every watcher lets go (the returned function).
   */
  watch(threadId: number): () => void;
  /** Answers a line as it shows (nothing while another answer to it is on its way); the backend refuses when the invitation changed under it. */
  answer(threadId: number, view: InvitationView, answer: InvitationAnswer): Promise<void>;
  /** Forgets every conversation and stops listening. */
  stop(): void;
}

interface Entry {
  views: readonly InvitationView[] | null;
  /** screens showing it: only these are read again after a send or a reconnection (Codex's code review, 1) */
  watchers: number;
  /** a read asked for this render, not yet gone: a later ask joins it */
  queued: boolean;
  loading: boolean;
  /** asked again while a read was in flight: one more when it ends */
  again: boolean;
  /** bumped by an answer's view: a read that began before it is older than what shows */
  version: number;
}

/** how many conversations are kept: the most recently shown, and every one on screen */
const KEEP = 12;

/**
 * Read whenever a message with a calendar part shows (one `invitations.read` a conversation, however many of its messages
 * ask in the same render), so a conversation opened again shows what's kept at once and then what's true now; again when
 * a message's parts or place change, and while it's on screen when a send a line waits on moves on (the `op` event), on
 * a reconnection, and after an answer. A read notes the revisions it finds, so none is made for a conversation no one is
 * looking at. One read in flight a conversation, the newest asked for last: never on a timer, never for the list.
 */
export function invitations(host: InvitationsHost): Invitations {
  const entries = new Map<number, Entry>();
  const pending = new Map<string, InvitationAnswer>();
  const offs: (() => void)[] = [];
  let listening = false;
  let stopped = false;

  const publish = () => {
    const byThread = new Map<number, readonly InvitationView[]>();
    for (const [id, e] of entries) if (e.views) byThread.set(id, e.views);
    host.state.set({ byThread, pending: new Map(pending) });
  };

  const listen = () => {
    if (listening) return;
    listening = true;
    offs.push(
      host.rpc.on("op", (op) => {
        if (op.kind !== "send") return;
        // a read in flight may come back without the op it would have named: it reads once more after
        for (const [threadId, e] of entries) if (e.watchers > 0 && (e.loading || e.views?.some((v) => v.opId === op.id))) refresh(threadId);
      }),
    );
    // back from a disconnection: what settled meanwhile (the lines on screen stay mounted, so nothing else asks)
    if (host.onAttach) offs.push(host.onAttach(() => entries.forEach((e, threadId) => e.watchers > 0 && refresh(threadId))));
  };

  /** now, or once the read in flight ends (so the last one published is the newest) */
  const refresh = (threadId: number) => {
    const e = entries.get(threadId);
    if (!e || stopped || e.queued) return;
    if (e.loading) {
      e.again = true;
      return;
    }
    e.loading = true;
    e.queued = true;
    // the other messages of the same render ask before it goes, and join it
    queueMicrotask(() => void load(threadId, e));
  };

  const load = async (threadId: number, e: Entry) => {
    e.queued = false;
    // stopped, or let go, before it went (Codex's code review, 1): no read
    if (stopped || entries.get(threadId) !== e) {
      e.loading = false;
      return;
    }
    e.again = false;
    const version = e.version;
    try {
      const views = await host.rpc.call("invitations.read", { threadId });
      if (stopped || entries.get(threadId) !== e) return;
      // an answer's view came back while this read was out: it's newer (the read after the answer says the rest)
      if (e.version !== version) {
        e.again = true;
        return;
      }
      e.views = views;
      publish();
    } catch {
      // the line stays as it was (or absent: the file is still there to open); the next showing reads again
    } finally {
      e.loading = false;
      // the newest asked for, if it's still on screen: one that isn't is read when it shows again
      if (e.again && e.watchers > 0 && entries.get(threadId) === e) refresh(threadId);
    }
  };

  const replace = (threadId: number, view: InvitationView) => {
    const e = entries.get(threadId);
    if (!e?.views) return;
    e.version++;
    e.views = e.views.map((v) => (v.messageId === view.messageId && v.attachmentId === view.attachmentId ? view : v));
    publish();
  };

  return {
    watch(threadId) {
      if (stopped) return () => {};
      listen();
      let e = entries.get(threadId);
      if (e) entries.delete(threadId);
      else e = { views: null, watchers: 0, queued: false, loading: false, again: false, version: 0 };
      e.watchers++;
      // the most recently shown is the last let go, and none on screen is
      entries.set(threadId, e);
      for (const [id, other] of entries) {
        if (entries.size <= KEEP) break;
        if (other.watchers === 0) entries.delete(id);
      }
      refresh(threadId);
      const watched = e;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        watched.watchers--;
      };
    },
    async answer(threadId, v, answer) {
      const key = pendingKey(threadId, v);
      if (stopped || pending.has(key)) return;
      pending.set(key, answer);
      publish();
      try {
        const now = await host.rpc.call("invitations.answer", { threadId, messageId: v.messageId, attachmentId: v.attachmentId, uid: v.uid, recurrenceId: v.recurrenceId, sequence: v.sequence, stamp: v.stamp, answer });
        // stopped meanwhile (the phone switched mailbox): nothing of it is said in the next one (Codex's critique 2)
        if (stopped) return;
        replace(threadId, now);
        if (now.delivery === "sending" || now.delivery === "sent") host.sent(answer, v.organizer?.name || v.organizer?.email || "");
      } catch (error) {
        if (!stopped) host.error(error instanceof Error ? error.message : String(error));
      } finally {
        pending.delete(key);
        if (!stopped) {
          publish();
          // a send that settled before the line knew its op, or a read that crossed the answer, is caught (left: when it shows again)
          if ((entries.get(threadId)?.watchers ?? 0) > 0) refresh(threadId);
        }
      }
    },
    stop() {
      stopped = true;
      for (const off of offs.splice(0)) off();
      entries.clear();
      pending.clear();
      host.state.set(NO_INVITATIONS);
    },
  };
}
