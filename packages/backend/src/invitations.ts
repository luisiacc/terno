// Plan 464: the calendar invitations in a conversation, as the reader's cards show them, and answering one by iTIP email
// (RFC 5546 REPLY, RFC 6047) where the account's mail is the place an answer goes (`answerRoute`).

import {
  answerRoute,
  buildReply,
  ICS_MAX_BYTES,
  icsStamp,
  invitationRevisions,
  invitationView,
  isCalendarPart,
  parseInvitation,
  PARTSTAT_OF,
  shownEvent,
  stampMs,
  type AttachmentInfo,
  type IcsAttendee,
  type IcsEvent,
  type IcsInvitation,
  type InvitationAnswer,
  type InvitationRecord,
  type InvitationView,
  type MessageDetail,
} from "@terno/core";
import { RpcError } from "@terno/core/rpc";
import { L, tIn, type Localized } from "@terno/i18n";
import type { ImapAccountConfig } from "@terno/mail";
import { attachmentData, type MailStore, type ModelDelta } from "@terno/store";
import { mailLocale } from "./mail-locale";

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
  calendar?(p: { accountId: number; ics: string; method: "REQUEST" | "CANCEL"; answer: InvitationAnswer | "needsAction" | null; messageId: number }): Promise<void>;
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
  answer: InvitationAnswer;
}

interface Loaded {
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

  async answer(p: InvitationAnswerParams): Promise<InvitationView> {
    // twice at most: a second pass only when another answer landed between this one's read and its send
    for (let attempt = 0; ; attempt++) {
      const loaded = (await this.load(p.threadId)).find((l) => l.view.messageId === p.messageId);
      if (!loaded) throw new RpcError("NOT_FOUND", L("invitation.refused.unreadable"));
      const { view, message, invitation } = loaded;
      // what the user saw is what is answered: a changed part or revision is looked at again first
      if (view.attachmentId !== p.attachmentId || view.uid !== p.uid || view.recurrenceId !== p.recurrenceId || view.sequence !== p.sequence || view.stamp !== p.stamp) {
        throw new RpcError("STALE", L("invitation.refused.changed"), { reason: "changed" });
      }
      if (!view.canAnswer) throw new RpcError("BAD_REQUEST", refusal(view));
      // picking the answer already sent (and on its way or gone) does nothing
      if (view.answer === p.answer && view.delivery !== null && view.delivery !== "failed") return view;
      const event = shownEvent(invitation)!;
      const attendee = event.attendees.find((a) => a.email === view.you?.toLowerCase())!;
      const record = (await this.host.store.invitations.get(message.accountId, [{ uid: invitation.uid, recurrenceId: event.recurrenceId ?? "" }]))[0] ?? null;
      try {
        await this.send(message, invitation, event, attendee, p.answer, view, record);
      } catch (error) {
        const reason = error instanceof RpcError && error.code === "STALE" ? (error.details as { reason?: string } | undefined)?.reason : undefined;
        if (reason === "answerRaced" && attempt === 0) continue;
        if (reason !== "answerSent") throw error;
      }
      const after = (await this.load(p.threadId)).find((l) => l.view.messageId === p.messageId);
      return after?.view ?? view;
    }
  }

  private async send(message: MessageDetail, invitation: IcsInvitation, event: IcsEvent, attendee: IcsAttendee, answer: InvitationAnswer, view: InvitationView, record: InvitationRecord | null): Promise<void> {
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

  private async load(threadId: number): Promise<Loaded[]> {
    const store = this.host.store;
    const thread = await store.threads.get(threadId, { bodyFormat: "parts" });
    if (!thread) return [];
    // never Spam's (the owner's rule: nothing in Spam is offered anything); the newest first, within the cap
    const candidates = thread.messages
      .filter((m) => !m.isSpam && m.attachments.some(isCalendarPart))
      .sort((a, b) => b.date - a.date || b.id - a.id);
    const parsed: { message: MessageDetail; part: AttachmentInfo; invitation: IcsInvitation }[] = [];
    const texts = new Map<IcsInvitation, string>();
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
      }
      for (const f of found) seen.push({ accountId: message.accountId, invitation: f.invitation });
      // Google sends the invitation twice (the inline part and invite.ics): the same scheduling message is one card;
      // parts that differ (two events, two instances, two revisions) leave which one an answer means unclear: none
      if (whole && found.length && found.every((f) => schedulingKey(f.invitation) === schedulingKey(found[0]!.invitation))) parsed.push({ message, ...found[0]! });
    }
    if (!seen.length) return [];

    const byAccount = new Map<number, typeof parsed>(seen.map((x) => [x.accountId, []]));
    for (const p of parsed) byAccount.get(p.message.accountId)!.push(p);
    const records = new Map<string, InvitationRecord>();
    const routes = new Map<number, { email: string; route: ReturnType<typeof answerRoute> }>();
    for (const [accountId, items] of byAccount) {
      const account = await store.accounts.get(accountId);
      if (!account) continue;
      const imapHost = account.kind === "imap" ? ((await store.accounts.config<ImapAccountConfig>(accountId))?.config.imap?.host ?? null) : null;
      routes.set(accountId, { email: account.email, route: answerRoute(account.kind, imapHost) });
      // what this read shows is seen: an older invitation opened after it knows it's older
      await store.invitations.noteSeen(accountId, seen.filter((x) => x.accountId === accountId).flatMap((x) => invitationRevisions(x.invitation)));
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
        answerOp,
        prevAnswerOp,
        now,
      });
      if (view) out.push({ view, message: p.message, invitation: p.invitation });
    }
    // the conversation's order: oldest first
    out.sort((a, b) => a.message.date - b.message.date || a.message.id - b.message.id);
    await this.followInCalendar(out, texts);
    return out;
  }

  /**
   * Plan 475 stage 1: on a plain IMAP account (where the answer is an email), its Terno calendar follows each invitation
   * read, oldest first: accepted or maybe, the event is there; a revision updates it; a cancellation cancels it. Mail in
   * Trash or your own copies say nothing; an answer whose send failed leaves the event unanswered (the organizer never
   * heard it), never makes one. Every read does it (answering reads
   * again), so a crash between the answer and the calendar is put right by the next read. A failure here never fails the
   * reader's cards.
   */
  private async followInCalendar(out: readonly Loaded[], texts: ReadonlyMap<IcsInvitation, string>): Promise<void> {
    const calendar = this.host.calendar?.bind(this.host);
    if (!calendar) return;
    for (const l of out) {
      const ics = texts.get(l.invitation);
      if (!ics || l.view.route !== "email" || l.message.isTrash === true || l.message.isSent || l.message.isDraft === true) continue;
      try {
        await calendar({ accountId: l.message.accountId, ics, method: l.view.method, answer: l.view.delivery === "failed" ? "needsAction" : l.view.answer, messageId: l.message.id });
      } catch (error) {
        this.host.log?.("warn", "an invitation couldn't reach the calendar", error instanceof Error ? error.message : error);
      }
    }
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

