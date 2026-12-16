// Plan 464: the calendar invitations in a conversation, as the reader's cards show them, and answering one by iTIP email
// (RFC 5546 REPLY, RFC 6047) where the account's mail is the place an answer goes (`answerRoute`).

import {
  answerRoute,
  buildReply,
  ICS_MAX_BYTES,
  icsStamp,
  invitationRevision,
  invitationRevisions,
  invitationView,
  isCalendarPart,
  parseInvitation,
  PARTSTAT_OF,
  recurrenceInstant,
  shownEvent,
  stampMs,
  type AttachmentInfo,
  type IcsAttendee,
  type IcsEvent,
  type IcsInvitation,
  type InvitationAnswer,
  type InvitationRecord,
  type InvitationResult,
  type InvitationView,
  type MessageDetail,
} from "@terno/core";
import type { RemoteAnswer } from "./calendar/remote";
import { RpcError } from "@terno/core/rpc";
import { L, tIn, type Localized } from "@terno/i18n";
import type { ImapAccountConfig } from "@terno/mail";
import { attachmentData, type MailStore, type ModelDelta } from "@terno/store";
import { mailLocale } from "./mail-locale";

/** Conversations whose calendar work may wait at once (plan 475): past it the longest waiting is let go (its next read puts it right). */
export const FOLLOW_WAITING_MAX = 64;

/** Calendar parts read per conversation at most, whatever they hold (the newest messages first). */
export const INVITATION_PARTS_MAX = 20;

export interface InvitationsHost {
  store: MailStore;
  now(): number;
  yieldTo(): Promise<void>;
  language(): Promise<string>;
  /** after a send is queued: what any send does next (filing, the windows told, the worker woken) */
  queued(deltas: ModelDelta[], threadId: number): void;
  /** plan 475: a plain IMAP account's invitation, for its Terno calendar to follow (nothing while Calendar is off) */
  calendar?: {
    /** Calendar is on (off, nothing is read for it) */
    enabled(): Promise<boolean>;
    follow(p: { accountId: number; ics: string; method: "REQUEST" | "CANCEL"; answer: InvitationAnswer | "needsAction" | null; answeredInstance: boolean; organizer: string | null; messageId: number }): Promise<void>;
    /** stage 6: a guest's REPLY to an event this account organizes (their answer, when it's theirs to give) */
    reply(p: { accountId: number; ics: string; from: string }): Promise<void>;
    /** stage 2: an invitation read on an account whose calendar is connected: its calendar now (nothing if it isn't) */
    kick?(accountId: number): void;
    /** §6.1: the account's invitations are answered in its connected calendar (Google's) */
    answering?(accountId: number): Promise<boolean>;
    /** and what its copy there says was answered (null: no copy yet, or no answer) */
    answerOf?(accountId: number, uid: string, occurrenceMs: number | null): Promise<InvitationAnswer | null>;
    /** answers there (the calendar tells the organizer); throws what went wrong in plain words */
    answer?(accountId: number, a: RemoteAnswer): Promise<void>;
  };
  log?(level: "warn", message: string, detail?: unknown): void;
}

export interface InvitationAnswerParams {
  threadId: number;
  messageId: number;
  attachmentId: number;
  uid: string;
  recurrenceId: string | null;
  sequence: number;
  stamp: string;
  expectedRevision?: string;
  answer: InvitationAnswer;
}

/** Plan 475 stage 6: a guest's REPLY read in a conversation, for the calendar to weigh. */
interface GuestReply {
  accountId: number;
  ics: string;
  /** who sent it (lower case): the guest it may answer for */
  from: string;
}

interface Loaded {
  record: InvitationRecord | null;
  view: InvitationView;
  message: MessageDetail;
  invitation: IcsInvitation;
}

const decoder = new TextDecoder("utf-8", { fatal: false });

function base64Bytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** What makes two calendar parts the same scheduling message: method, event and each component's instance and revision. */
const schedulingKey = (inv: IcsInvitation) => [inv.method, inv.uid, ...inv.events.map((e) => `${e.recurrenceId ?? ""}\n${e.sequence}\n${e.stamp}`)].join("\n\n");

export class Invitations {
  constructor(private readonly host: InvitationsHost) {}

  /** The cards of a conversation's invitations, newest message last (the conversation's order). */
  async read(threadId: number): Promise<InvitationView[]> {
    return (await this.load(threadId)).map((l) => l.view);
  }

  /** Reading for an agent never marks a revision seen, syncs an account or follows a cancellation. */
  async preview(threadId: number): Promise<InvitationView[]> {
    return (await this.readCards(threadId, true)).out.map((l) => l.view);
  }

  async answer(p: InvitationAnswerParams, authorize?: () => Promise<void>): Promise<InvitationResult> {
    // twice at most: a second pass only when another answer landed between this one's read and its send
    for (let attempt = 0; ; attempt++) {
      const loaded = (await this.load(p.threadId)).find((l) => l.view.messageId === p.messageId);
      if (!loaded) throw new RpcError("NOT_FOUND", L("invitation.refused.unreadable"));
      const { view, message, invitation } = loaded;
      // what the user saw is what is answered: a changed part or revision is looked at again first
      if ((p.expectedRevision !== undefined && invitationRevision(p.threadId, view) !== p.expectedRevision) ||
          view.attachmentId !== p.attachmentId || view.uid !== p.uid || view.recurrenceId !== p.recurrenceId || view.sequence !== p.sequence || view.stamp !== p.stamp) {
        throw new RpcError("STALE", L("invitation.refused.changed"), { reason: "changed" });
      }
      if (!view.canAnswer) throw new RpcError("BAD_REQUEST", refusal(view));
      // picking the answer already sent (and on its way or gone) does nothing
      if (view.answer === p.answer && view.delivery !== null && view.delivery !== "failed") {
        return { ...view, outcome: view.delivery === "uncertain" ? "unconfirmed" : "unchanged" };
      }
      const event = shownEvent(invitation)!;
      const attendee = event.attendees.find((a) => a.email === view.you?.toLowerCase())!;
      if (view.route !== "email") {
        // plan 475 §6.1: answered in the account's connected calendar, which tells the organizer (no email from here)
        const calendar = this.host.calendar;
        if (!calendar?.answer) throw new RpcError("BAD_REQUEST", refusal(view));
        const occurrenceMs = event.recurrenceId === null ? null : recurrenceInstant(event, invitation.zones);
        if (event.recurrenceId !== null && occurrenceMs === null) throw new RpcError("BAD_REQUEST", L("invitation.refused.cantAnswer"));
        const messageId = (await this.host.store.providerStore(message.accountId).providerIds([message.id])).get(message.id) ?? null;
        await calendar.answer(message.accountId, { uid: invitation.uid, occurrenceMs, you: view.you!, answer: p.answer, messageId,
          ...(authorize && { beforeSend: async (current) => {
            await authorize();
            if ((current === "needs-action" ? null : current) !== view.answer) throw new RpcError("STALE", L("invitation.refused.changed"));
          } }),
        });
        return this.afterAnswer(p, view, "submitted");
      }
      try {
        await this.send(message, invitation, event, attendee, p.answer, view, loaded.record, authorize);
      } catch (error) {
        const reason = error instanceof RpcError && error.code === "STALE" ? (error.details as { reason?: string } | undefined)?.reason : undefined;
        if (reason === "answerRaced" && !p.expectedRevision && attempt === 0) continue;
        if (reason !== "answerSent") throw error;
        return this.afterAnswer(p, view, "unchanged");
      }
      return this.afterAnswer(p, view, "queued");
    }
  }

  private async afterAnswer(p: InvitationAnswerParams, view: InvitationView, outcome: InvitationResult["outcome"]): Promise<InvitationResult> {
    // A failed readback cannot undo an accepted request. Keep its outcome distinct from the local card.
    const cards = await this.load(p.threadId).catch(() => []);
    const after = cards.find((l) => l.view.messageId === p.messageId)?.view;
    if (after?.delivery === "failed") outcome = "failed";
    if (after?.delivery === "uncertain") outcome = "unconfirmed";
    return { ...(after ?? view), outcome };
  }

  private async send(message: MessageDetail, invitation: IcsInvitation, event: IcsEvent, attendee: IcsAttendee, answer: InvitationAnswer, view: InvitationView, record: InvitationRecord | null, authorize?: () => Promise<void>): Promise<void> {
    const store = this.host.store;
    const now = this.host.now();
    // each REPLY's DTSTAMP after the last one (it counts seconds), so the organizer keeps the newest (RFC 5546 §2.1.5)
    const last = record?.replyStamp ? stampMs(record.replyStamp) : null;
    const at = last !== null && last + 1000 > now ? last + 1000 : now;
    const ics = buildReply(invitation, event, attendee, PARTSTAT_OF[answer], at);
    const account = await store.accounts.get(message.accountId);
    if (!account) throw new RpcError("NOT_FOUND", L("errors.accountGone"));
    const { locale, catalog } = await mailLocale(this.host);
    const title = view.title ?? tIn(locale, catalog, "invitation.untitled");
    const name = account.senderName || account.displayName || account.email;
    if (authorize) await authorize();
    const queued = await store.compose.queueSend({
      accountId: message.accountId,
      to: [{ name: view.organizer!.name ?? "", email: view.organizer!.email }],
      cc: [],
      bcc: [],
      subject: tIn(locale, catalog, `invitation.subject.${answer}`, { title }),
      bodyText: tIn(locale, catalog, `invitation.body.${answer}`, { name }),
      inReplyToMessageId: message.id,
      recordReply: false,
      invitation: {
        ics,
        answer: { uid: invitation.uid, recurrenceId: event.recurrenceId ?? "", sequence: event.sequence, stamp: event.stamp, answer, replyStamp: icsStamp(at), expectReplyStamp: record?.replyStamp ?? null },
      },
      now,
    });
    this.host.queued(queued.deltas, queued.threadId);
  }

  /** A conversation's cards; a plain IMAP account's queued for its calendar to follow. */
  private async load(threadId: number): Promise<Loaded[]> {
    const { out, replies } = await this.readCards(threadId);
    // plan 475 stage 2: a provider's calendar changed with this invitation (one connected is read now; others: nothing)
    if (this.host.calendar?.kick) for (const accountId of new Set(out.map((l) => l.message.accountId))) this.host.calendar.kick(accountId);
    // (only plain IMAP accounts answer by email: no other conversation is ever queued; a guest's answer goes to the
    // calendar, which keeps only those to its own IMAP accounts' events)
    if (out.some((l) => l.view.route === "email") || (replies.length && (await this.repliesToImap(replies)))) this.follow(threadId);
    return out;
  }

  /** Some of these answers came to a plain IMAP account (a Gmail or Outlook conversation is never queued). */
  private async repliesToImap(replies: readonly GuestReply[]): Promise<boolean> {
    for (const accountId of new Set(replies.map((r) => r.accountId))) if ((await this.host.store.accounts.get(accountId))?.kind === "imap") return true;
    return false;
  }

  /** A conversation's cards, and the text of each one's calendar part. */
  private async readCards(threadId: number, preview = false): Promise<{ out: Loaded[]; texts: ReadonlyMap<IcsInvitation, string>; replies: GuestReply[] }> {
    const store = this.host.store;
    const thread = await store.threads.get(threadId, { bodyFormat: "parts" });
    if (!thread) return { out: [], texts: new Map(), replies: [] };
    // never Spam's (the owner's rule: nothing in Spam is offered anything); the newest first, within the cap
    const candidates = thread.messages
      .filter((m) => !m.isSpam && m.attachments.some(isCalendarPart))
      .sort((a, b) => b.date - a.date || b.id - a.id);
    const parsed: { message: MessageDetail; part: AttachmentInfo; invitation: IcsInvitation }[] = [];
    const texts = new Map<IcsInvitation, string>();
    // plan 475 stage 6: guests' answers to the user's own events (never a copy in Sent, Trash's or Spam's)
    const replies: GuestReply[] = [];
    // every request and cancellation read, a card's or not: what Terno has seen of each event
    const seen: { accountId: number; invitation: IcsInvitation }[] = [];
    let tried = 0;
    for (const message of candidates) {
      if (tried >= INVITATION_PARTS_MAX) break;
      const found: { part: AttachmentInfo; invitation: IcsInvitation }[] = [];
      const parts = message.attachments.filter(isCalendarPart);
      // a message the cap cuts short could hold a part that differs: no card for it (what was read is still seen)
      const whole = tried + parts.length <= INVITATION_PARTS_MAX;
      for (const part of parts) {
        if (tried++ >= INVITATION_PARTS_MAX) break;
        const read = await this.readPart(message.accountId, part);
        const invitation = read?.invitation ?? null;
        if (read) texts.set(read.invitation, read.text);
        // (a REPLY, yours in Sent or a guest's, is no revision of the event: it never makes the invitation look updated)
        if (invitation && (invitation.method === "REQUEST" || invitation.method === "CANCEL")) found.push({ part, invitation });
        else if (invitation?.method === "REPLY" && read && !message.isSent && message.isDraft !== true && message.isTrash !== true && message.from?.email) replies.push({ accountId: message.accountId, ics: read.text, from: message.from.email.toLowerCase() });
      }
      for (const f of found) seen.push({ accountId: message.accountId, invitation: f.invitation });
      // Google sends the invitation twice (the inline part and invite.ics): the same scheduling message is one card;
      // parts that differ (two events, two instances, two revisions) leave which one an answer means unclear: none
      if (whole && found.length && found.every((f) => schedulingKey(f.invitation) === schedulingKey(found[0]!.invitation))) parsed.push({ message, ...found[0]! });
    }
    if (!seen.length) return { out: [], texts: new Map(), replies };

    const byAccount = new Map<number, typeof parsed>(seen.map((x) => [x.accountId, []]));
    for (const p of parsed) byAccount.get(p.message.accountId)!.push(p);
    const records = new Map<string, InvitationRecord>();
    const previews = new Map<number, ReturnType<typeof invitationRevisions>>();
    const routes = new Map<number, { email: string; route: ReturnType<typeof answerRoute>; viaCalendar: boolean }>();
    for (const [accountId, items] of byAccount) {
      const account = await store.accounts.get(accountId);
      if (!account) continue;
      const imapHost = account.kind === "imap" ? ((await store.accounts.config<ImapAccountConfig>(accountId))?.config.imap?.host ?? null) : null;
      const route = answerRoute(account.kind, imapHost);
      // plan 475 §6.1: a connected Google calendar is where this account's invitations are answered
      const viaCalendar = route !== "email" && (await this.host.calendar?.answering?.(accountId)) === true;
      routes.set(accountId, { email: account.email, route, viaCalendar });
      // what this read shows is seen: an older invitation opened after it knows it's older
      const revisions = seen.filter((x) => x.accountId === accountId).flatMap((x) => invitationRevisions(x.invitation));
      if (preview) previews.set(accountId, revisions);
      else await store.invitations.noteSeen(accountId, revisions);
      const keys = items.flatMap((p) => {
        const e = shownEvent(p.invitation) ?? p.invitation.events[0]!;
        return [{ uid: p.invitation.uid, recurrenceId: e.recurrenceId ?? "" }, { uid: p.invitation.uid, recurrenceId: "" }];
      });
      for (const r of await store.invitations.get(accountId, keys)) records.set(`${accountId}\n${r.uid}\n${r.recurrenceId}`, r);
    }

    const now = this.host.now();
    const out: Loaded[] = [];
    for (const p of parsed) {
      const account = routes.get(p.message.accountId);
      if (!account) continue;
      const e = shownEvent(p.invitation) ?? p.invitation.events[0]!;
      const record = records.get(`${p.message.accountId}\n${p.invitation.uid}\n${e.recurrenceId ?? ""}`) ?? null;
      const seriesRecord = e.recurrenceId === null ? null : (records.get(`${p.message.accountId}\n${p.invitation.uid}\n`) ?? null);
      const opState = async (id: string | null | undefined) => {
        const op = id ? await store.ops.get(id) : null;
        return op ? (op.state as "queued" | "running" | "succeeded" | "failed" | "unknown") : null;
      };
      const answerOp = await opState(record?.opId);
      const prevAnswerOp = await opState(record?.prevOpId);
      const calendar = account.viaCalendar && this.host.calendar?.answerOf
        ? { answer: await this.host.calendar.answerOf(p.message.accountId, p.invitation.uid, e.recurrenceId === null ? null : recurrenceInstant(e, p.invitation.zones)) }
        : null;
      const view = invitationView({
        messageId: p.message.id,
        attachmentId: p.part.id,
        invitation: p.invitation,
        accountEmail: account.email,
        route: account.route,
        inTrash: p.message.isTrash === true,
        ownCopy: p.message.isSent || p.message.isDraft === true,
        record,
        seriesRecord,
        preview: previews.get(p.message.accountId),
        calendar,
        answerOp,
        prevAnswerOp,
        now,
      });
      if (view) out.push({ view, record, message: p.message, invitation: p.invitation });
    }
    // the conversation's order: oldest first
    out.sort((a, b) => a.message.date - b.message.date || a.message.id - b.message.id);
    return { out, texts, replies };
  }

  /**
   * Plan 475 stage 1: on a plain IMAP account (where the answer is an email), its Terno calendar follows each invitation
   * read, in the background: the cards never wait for it (Astra round 3 #6). What waits is the conversation, once
   * however often it's read (Astra round 4 #3), and its invitations are read again when its turn comes, so the calendar
   * gets the answer standing then, never one a later answer replaced (Astra round 4 #2). A read during that turn queues
   * it again. Stopping lets go of what waits and finishes the turn under way (Astra round 4 #11).
   */
  private readonly waiting = new Set<number>();
  private draining: Promise<void> | null = null;
  private closed = false;

  private follow(threadId: number): void {
    if (!this.host.calendar || this.closed) return;
    this.waiting.delete(threadId);
    this.waiting.add(threadId);
    if (this.waiting.size > FOLLOW_WAITING_MAX) this.waiting.delete(this.waiting.values().next().value!);
    this.drain();
  }

  private drain(): void {
    if (this.draining || this.closed || !this.waiting.size) return;
    this.draining = this.drainNow().finally(() => {
      this.draining = null;
      this.drain();
    });
  }

  private async drainNow(): Promise<void> {
    const calendar = this.host.calendar!;
    while (!this.closed && this.waiting.size) {
      const threadId = this.waiting.values().next().value!;
      this.waiting.delete(threadId);
      try {
        // off: nothing waits (turning it on reads nothing back; the next read of each conversation does)
        if (!(await calendar.enabled())) {
          this.waiting.clear();
          return;
        }
        const { out, texts, replies } = await this.readCards(threadId);
        for (const r of replies) {
          if (this.closed) return;
          try {
            await calendar.reply(r);
          } catch (error) {
            if (!this.closed) this.host.log?.("warn", "a guest's answer couldn't reach the calendar", error instanceof Error ? error.message : error);
          }
        }
        for (const w of calendarWork(out, texts)) {
          if (this.closed) return;
          // one that can't be written (too big for the calendar, say) leaves the others to be (Astra round 5 #2)
          try {
            await calendar.follow(w);
          } catch (error) {
            if (!this.closed) this.host.log?.("warn", "an invitation couldn't reach the calendar", error instanceof Error ? error.message : error);
          }
        }
      } catch (error) {
        if (!this.closed) this.host.log?.("warn", "an invitation couldn't reach the calendar", error instanceof Error ? error.message : error);
      }
    }
  }

  /** The calendar's work for the invitations read so far, done (tests). */
  async followed(): Promise<void> {
    while (this.draining) await this.draining;
  }

  /** The backend is stopping: nothing more is queued, and the conversation under way finishes before the store closes. */
  async close(): Promise<void> {
    this.closed = true;
    this.waiting.clear();
    await this.followed();
  }

  /** A stored calendar part's invitation and its text; null when it isn't stored yet, is over the cap, or doesn't parse. */
  private async readPart(accountId: number, part: AttachmentInfo): Promise<{ invitation: IcsInvitation; text: string } | null> {
    if (!part.assetId || part.size > ICS_MAX_BYTES) return null;
    try {
      const b64 = await attachmentData(this.host.store, accountId, { assetId: part.assetId, filename: part.filename, mime: part.mime, size: part.size, contentId: part.contentId ?? null }, () => this.host.yieldTo());
      const text = decoder.decode(base64Bytes(b64));
      const invitation = parseInvitation(text);
      return invitation ? { invitation, text } : null;
    } catch {
      return null;
    }
  }
}

/**
 * What a conversation's cards ask of the calendar: only a card that is this event's newest known word and is to you
 * (open, or the cancellation itself: never an older revision, one you aren't invited to, your own copy, Trash or Spam);
 * a cancellation only from a named organizer, and never one addressed to others alone (Astra round 4 #1). An answer
 * whose send failed counts as the answer standing before it, else none.
 */
function calendarWork(loaded: readonly Loaded[], texts: ReadonlyMap<IcsInvitation, string>) {
  return loaded.flatMap((l) => {
    const ics = texts.get(l.invitation);
    const v = l.view;
    if (!ics || v.route !== "email" || (v.status !== "open" && v.status !== "cancelled") || l.message.isTrash === true || l.message.isSent || l.message.isDraft === true) return [];
    // (either form of cancellation: METHOD:CANCEL, or a request whose STATUS is CANCELLED: Astra round 5 #7)
    if (v.status === "cancelled" && (!v.organizer || (v.you === null && l.invitation.events.some((e) => e.attendees.length > 0)))) return [];
    const answer = v.answer ?? (v.delivery === "failed" ? ("needsAction" as const) : null);
    return [{ accountId: l.message.accountId, ics, method: v.method, answer, answeredInstance: v.recurrenceId !== null, organizer: v.organizer?.email ?? null, messageId: l.message.id }];
  });
}

/** Why a card has no answers, as a refusal says it. */
function refusal(view: InvitationView): Localized {
  switch (view.status) {
    case "cancelled":
    case "wasCancelled":
      return L("invitation.status.wasCancelled");
    case "updated":
      return L("invitation.status.updated");
    case "ended":
      return L("invitation.status.ended");
    case "notInvited":
      return L("invitation.status.notInvited");
    default:
      return L("invitation.refused.cantAnswer");
  }
}

