// Plan 464: a calendar invitation in an email, as the reader's card shows it, and whether (and how) it can be answered.

import { isValidEmail } from "./address";
import type { IcsEvent, IcsInvitation, IcsTime } from "./ics";
import { stampMs } from "./itip";
import type { AccountKind } from "./types";

export type InvitationAnswer = "accepted" | "tentative" | "declined";
export const INVITATION_ANSWERS: readonly InvitationAnswer[] = ["accepted", "tentative", "declined"];
export const PARTSTAT_OF: Readonly<Record<InvitationAnswer, "ACCEPTED" | "TENTATIVE" | "DECLINED">> = { accepted: "ACCEPTED", tentative: "TENTATIVE", declined: "DECLINED" };

/** A stored answer as the store reads it: anything else is no answer (plan 267: the store checks, the column lists nothing). */
export function invitationAnswerOf(v: unknown): InvitationAnswer | null {
  return v === "accepted" || v === "tentative" || v === "declined" ? v : null;
}

/**
 * Where an account's answer goes. "email" answers by iTIP mail; Gmail and Microsoft mailboxes keep the invitation on
 * their own calendar, which an emailed REPLY doesn't update (plan 464, "What answering means"), so they answer only
 * there: from Terno once that calendar is connected (plan 475 §6.1, Google's so far).
 */
export type InvitationRoute = "email" | "google-calendar" | "outlook-calendar";

const GOOGLE_IMAP = new Set(["imap.gmail.com", "imap.googlemail.com"]);
const MICROSOFT_IMAP = new Set(["outlook.office365.com", "imap-mail.outlook.com", "outlook.office.com", "imap.outlook.com"]);

export function answerRoute(kind: AccountKind, imapHost: string | null): InvitationRoute {
  if (kind === "gmail") return "google-calendar";
  if (kind === "outlook") return "outlook-calendar";
  const host = (imapHost ?? "").trim().toLowerCase().replace(/\.$/, "");
  if (GOOGLE_IMAP.has(host)) return "google-calendar";
  if (MICROSOFT_IMAP.has(host)) return "outlook-calendar";
  return "email";
}

/** What the card says about the invitation (one line under its details), beside whether it can be answered. */
export type InvitationStatus =
  /** a request to you: answerable when the route is email */
  | "open"
  /** a newer revision of this event was seen */
  | "updated"
  /** this message is the cancellation */
  | "cancelled"
  /** a cancellation of this event (or its series) was seen */
  | "wasCancelled"
  | "ended"
  /** you aren't among its attendees */
  | "notInvited"
  /** you organized it, or this is your own sent copy or draft */
  | "organizer"
  /** it can't be answered as written: not one organizer address, or several instances and no series */
  | "unanswerable"
  /** in Trash: details only */
  | "trash";

export type InvitationDelivery = "sending" | "sent" | "failed" | "uncertain";

export type InvitationResult = InvitationView & { outcome: "queued" | "submitted" | "unchanged" | "failed" | "unconfirmed" };

export interface InvitationView {
  messageId: number;
  attachmentId: number;
  method: "REQUEST" | "CANCEL";
  uid: string;
  /** the instance answered (its RECURRENCE-ID key), null for the series or a single event */
  recurrenceId: string | null;
  sequence: number;
  /** the request's DTSTAMP, as written */
  stamp: string;
  title: string | null;
  start: IcsTime | null;
  end: IcsTime | null;
  repeats: IcsEvent["repeats"];
  location: string | null;
  organizer: { name: string | null; email: string } | null;
  /** the attendee address that is the account's (decoded, lower case; the REPLY keeps the invitation's own spelling) */
  you: string | null;
  status: InvitationStatus;
  route: InvitationRoute;
  canAnswer: boolean;
  /** the answer to this revision (yours in Terno, else the invitation's own PARTSTAT for you) */
  answer: InvitationAnswer | null;
  /** an answer Terno sent to an earlier revision of it */
  earlierAnswer: InvitationAnswer | null;
  /** how the answer sent from Terno is getting on (null: none sent to this revision) */
  delivery: InvitationDelivery | null;
  opId: string | null;
}

/** Two FNV-1a passes over the text: a fixed-length fingerprint (64 bits), whatever the event holds. */
export function invitationFingerprint(text: string): string {
  let a = 0x811c9dc5;
  let b = 0x050c5d1f;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b ^ c, 0x01000193 + 0x9e3779b1) >>> 0;
  }
  return a.toString(16).padStart(8, "0") + b.toString(16).padStart(8, "0");
}

/** The exact card an agent saw, including the answer, which can change without a new SEQUENCE. */
export function invitationRevision(threadId: number, card: InvitationView): string {
  return invitationFingerprint(JSON.stringify([threadId, card]));
}

/** An event's revision (RFC 5546 §2.1.5): SEQUENCE first, DTSTAMP the tie-breaker. Negative when `a` is older. */
export function compareRevision(a: { sequence: number; stamp: string }, b: { sequence: number; stamp: string }): number {
  if (a.sequence !== b.sequence) return a.sequence - b.sequence;
  return a.stamp < b.stamp ? -1 : a.stamp > b.stamp ? 1 : 0;
}

/** What Terno knows of one event (an account's, by UID and RECURRENCE-ID): the store's `invitation_events` row. */
export interface InvitationRecord {
  accountId: number;
  uid: string;
  /** "" the series */
  recurrenceId: string;
  seenSequence: number;
  seenStamp: string;
  /** the newest message seen for it is a cancellation */
  cancelled: boolean;
  answer: InvitationAnswer | null;
  answerSequence: number | null;
  answerStamp: string | null;
  /** the last REPLY's own DTSTAMP (each one later than the one before) */
  replyStamp: string | null;
  answeredAt: number | null;
  opId: string | null;
  /** the answer that stands behind the latest one (whose send hadn't failed when the latest was sent) */
  prevAnswer: InvitationAnswer | null;
  prevAnswerSequence: number | null;
  prevAnswerStamp: string | null;
  prevOpId: string | null;
}

/** The event (component) a card is about: the series when there is one, else its one instance; null when it's several instances and no series. */
export function shownEvent(inv: IcsInvitation): IcsEvent | null {
  const master = inv.events.find((e) => e.recurrenceId === null);
  if (master) return master;
  return inv.events.length === 1 ? inv.events[0]! : null;
}

/**
 * An instance whose RECURRENCE-ID names a zone the invitation doesn't define: its REPLY must name the instance as the
 * organizer wrote it, and a REPLY defines every zone it names (RFC 5546 §3.2.3), so it can't be answered correctly.
 */
function undefinedInstanceZone(inv: IcsInvitation, e: IcsEvent): boolean {
  const rid = e.component.props.find((p) => p.name === "RECURRENCE-ID");
  return !!rid && (rid.params.TZID ?? []).some((id) => !inv.zones.has(id));
}

/** The revisions an invitation tells of, for `noteSeen`: one per component (a cancellation of several instances names each). */
export function invitationRevisions(inv: IcsInvitation): { uid: string; recurrenceId: string; sequence: number; stamp: string; cancelled: boolean }[] {
  const cancel = inv.method === "CANCEL";
  // a revision without a real UTC DTSTAMP can't be ordered: it's never recorded (it would overtake a real one)
  return inv.events.filter((e) => isUtcStamp(e.stamp)).map((e) => ({ uid: inv.uid, recurrenceId: e.recurrenceId ?? "", sequence: e.sequence, stamp: e.stamp, cancelled: cancel || e.status === "CANCELLED" }));
}

/** The latest instant an event can be over by (its end, else its start); null when it never ends (it repeats) or has no time. */
export function eventOverAt(e: Pick<IcsEvent, "start" | "end" | "repeats">): number | null {
  if (e.repeats) return null;
  const t = e.end ?? e.start;
  if (!t) return null;
  switch (t.kind) {
    case "instant":
      return t.ms;
    case "date": {
      const [y, m, d] = t.date.split("-").map(Number);
      // the day's end on the reader's clock (`end` of a date is exclusive: its midnight)
      return new Date(y!, m! - 1, d!).getTime() + (e.end ? 0 : 86_400_000);
    }
    case "floating": {
      const w = new Date(t.wall);
      return new Date(w.getUTCFullYear(), w.getUTCMonth(), w.getUTCDate(), w.getUTCHours(), w.getUTCMinutes(), w.getUTCSeconds()).getTime();
    }
    case "unresolved":
      // past in every zone: the wall time where clocks are furthest behind UTC (UTC−12), with room to spare
      return t.wall + 14 * 3_600_000;
  }
}

export interface ViewInput {
  messageId: number;
  attachmentId: number;
  invitation: IcsInvitation;
  /** the account's own address */
  accountEmail: string;
  route: InvitationRoute;
  /** where the message is */
  inTrash: boolean;
  /** the account's own copy: a draft, or a message it sent */
  ownCopy: boolean;
  /** the store's rows for this invitation's event: its key's, and the series' (for a cancellation of all of it) */
  record: InvitationRecord | null;
  seriesRecord: InvitationRecord | null;
  /** Revisions found while previewing a thread without recording them. */
  preview?: readonly { uid: string; recurrenceId: string; sequence: number; stamp: string; cancelled: boolean }[];
  /**
   * plan 475 §6.1: the account's Google or Outlook calendar is connected, so an answer is made there (the route's own place), and
   * its copy's answer is the one shown (null: it has none yet). Absent: not connected.
   */
  calendar?: { answer: InvitationAnswer | null } | null;
  /** the state of the op that sent `record.answer`, null when there is none or it's gone */
  answerOp: OpStateLike;
  /** and of the one that sent `record.prevAnswer` */
  prevAnswerOp: OpStateLike;
  now: number;
}

type OpStateLike = "queued" | "running" | "succeeded" | "failed" | "unknown" | null;

/** A DTSTAMP as RFC 5546 requires it on a request: a UTC date-time that exists (`stampMs` reads only real ones). */
export const isUtcStamp = (stamp: string): boolean => stampMs(stamp) !== null;

const ANSWER_OF: Readonly<Record<string, InvitationAnswer>> = { ACCEPTED: "accepted", TENTATIVE: "tentative", DECLINED: "declined" };

/** The card for one message's invitation; null when it isn't one a card is for (a method other than REQUEST or CANCEL). */
export function invitationView(i: ViewInput): InvitationView | null {
  const inv = i.invitation;
  if (inv.method !== "REQUEST" && inv.method !== "CANCEL") return null;
  const event = shownEvent(inv) ?? inv.events[0]!;
  const me = i.accountEmail.trim().toLowerCase();
  const attendee = event.attendees.find((a) => a.email === me) ?? null;
  const organizerEmail = event.organizer?.email ?? null;
  const organizer = organizerEmail && event.organizer ? { name: event.organizer.name, email: organizerEmail } : null;
  const revision = { sequence: event.sequence, stamp: event.stamp };
  const rec = i.record;
  const series = i.seriesRecord;
  const newer = (r: InvitationRecord | null) => !!r && compareRevision({ sequence: r.seenSequence, stamp: r.seenStamp }, revision) > 0;
  const cancelledSince = (r: InvitationRecord | null) => !!r && r.cancelled && compareRevision({ sequence: r.seenSequence, stamp: r.seenStamp }, revision) >= 0;
  const seen = (key: string) => {
    let newest: NonNullable<ViewInput["preview"]>[number] | undefined;
    for (const r of i.preview ?? []) {
      if (r.uid !== inv.uid || r.recurrenceId !== key) continue;
      const order = newest ? compareRevision(r, newest) : 1;
      if (order > 0 || (order === 0 && r.cancelled)) newest = r;
    }
    return newest;
  };
  const newerInThread = seen(event.recurrenceId ?? "");
  const cancelledInThread = (r: typeof newerInThread) => r?.cancelled && compareRevision(r, revision) >= 0;
  const over = eventOverAt(event);

  let status: InvitationStatus;
  if (inv.method === "CANCEL" || event.status === "CANCELLED") status = "cancelled";
  else if (i.ownCopy || organizerEmail === me) status = "organizer";
  else if (i.inTrash) status = "trash";
  else if (cancelledSince(rec) || cancelledInThread(newerInThread) || (event.recurrenceId !== null && (cancelledSince(series) || cancelledInThread(seen(""))))) status = "wasCancelled";
  else if (newer(rec) || (newerInThread && compareRevision(newerInThread, revision) > 0)) status = "updated";
  else if (!attendee) status = "notInvited";
  // (RFC 5546 §3.2.2: a request has a DTSTART and a UTC DTSTAMP; without them its revision and its REPLY are guesses)
  else if (!shownEvent(inv) || event.organizers !== 1 || !organizerEmail || !isValidEmail(organizerEmail) || !event.start || !isUtcStamp(event.stamp) || undefinedInstanceZone(inv, event)) status = "unanswerable";
  else if (over !== null && over <= i.now) status = "ended";
  else status = "open";

  // the answer: Terno's to this revision (the latest one whose send didn't fail), else the invitation's own word for you,
  // unless you answered an earlier revision from Terno (a reschedule repeats your old PARTSTAT: you're asked again)
  let answer: InvitationAnswer | null = null;
  let earlierAnswer: InvitationAnswer | null = null;
  let delivery: InvitationDelivery | null = null;
  let opId: string | null = null;
  const stands = (a: InvitationAnswer | null, sequence: number | null, stamp: string | null, op: OpStateLike) =>
    a && sequence !== null && stamp !== null && op !== "failed" ? { answer: a, order: compareRevision({ sequence, stamp }, revision) } : null;
  if (rec?.answer && rec.answerSequence !== null && rec.answerStamp !== null && compareRevision({ sequence: rec.answerSequence, stamp: rec.answerStamp }, revision) === 0) {
    delivery = i.answerOp === "queued" || i.answerOp === "running" ? "sending" : i.answerOp === "failed" ? "failed" : i.answerOp === "unknown" ? "uncertain" : "sent";
    opId = rec.opId;
  }
  const standing = rec ? (stands(rec.answer, rec.answerSequence, rec.answerStamp, i.answerOp) ?? stands(rec.prevAnswer, rec.prevAnswerSequence, rec.prevAnswerStamp, i.prevAnswerOp)) : null;
  if (standing?.order === 0) answer = standing.answer;
  else if (standing && standing.order < 0) earlierAnswer = standing.answer;
  if (!answer && !earlierAnswer && attendee) answer = ANSWER_OF[attendee.partstat] ?? null;
  // answered in the connected calendar: its copy says what you answered (an email's PARTSTAT is the organizer's word)
  const viaCalendar = i.route !== "email" && !!i.calendar;
  if (viaCalendar) {
    answer = i.calendar!.answer ?? (attendee ? (ANSWER_OF[attendee.partstat] ?? null) : null);
    earlierAnswer = null;
    delivery = null;
    opId = null;
  }

  return {
    messageId: i.messageId,
    attachmentId: i.attachmentId,
    method: inv.method,
    uid: inv.uid,
    recurrenceId: event.recurrenceId,
    sequence: event.sequence,
    stamp: event.stamp,
    title: event.summary,
    start: event.start,
    end: event.end,
    repeats: event.repeats,
    location: event.location,
    organizer,
    you: attendee?.email ?? null,
    status,
    route: i.route,
    canAnswer: status === "open" && (i.route === "email" || viaCalendar),
    answer,
    earlierAnswer: answer ? null : earlierAnswer,
    delivery,
    opId,
  };
}

/** A calendar part, by its attachment's type or name (an unnamed inline part is "attachment" with its type). */
export function isCalendarPart(a: { mime: string; filename: string }): boolean {
  const mime = a.mime.toLowerCase();
  return mime === "text/calendar" || mime === "application/ics" || /\.ics$/i.test(a.filename);
}
