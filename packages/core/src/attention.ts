/**
 * Plan 41: what deserves the user's attention outside the window. The Dock's
 * number, and which new mail is worth a system notification and how a burst
 * of it is worded. Pure: the backend decides when, main and the page show.
 */
import { getLocale, t } from "@terno/i18n";
import { codeExpiry, codeFresh, groupCode } from "./codes";
import { addressKey, automatedLevel } from "./people";
import { leadScreen, type FirstScreen } from "./first-screen";
import type { Counts } from "./types";

/** The Dock badge: nothing at 0, the number up to 9,999, then "9999+" (five digits cover the icon). */
export function badgeText(count: number): string {
  if (!Number.isFinite(count) || count <= 0) return "";
  return count > 9999 ? "9999+" : String(Math.floor(count));
}

/**
 * Plan 207: the number on the Dock (the web: the app's icon), the sidebar's one number: What matters' when it opens
 * first and is shown (`today` present), else the Inbox's unread. While What matters' number is still coming (null:
 * plan 17's backfill) the badge keeps `last`, so it never shows the Inbox's and then jumps.
 */
export function badgeCount(on: boolean, firstScreen: FirstScreen | null | undefined, counts: Pick<Counts, "inboxUnread" | "today">, last: number): number {
  if (!on) return 0;
  if (leadScreen(firstScreen, counts.today !== undefined) === "inbox") return counts.inboxUnread;
  return counts.today ?? last;
}

/** A message only counts as just arrived if it is this recent (backfill and old mail moved in are not news). */
export const ARRIVAL_WINDOW_MS = 24 * 60 * 60 * 1000;

/** A newly inserted message as the store reads it back after its ingest (`store.sync.arrivals`). */
export interface ArrivalRow {
  id: number;
  threadId: number;
  accountId: number;
  date: number;
  fromName: string;
  fromEmail: string;
  subject: string;
  snippet: string;
  isRead: boolean;
  isSent: boolean;
  isDraft: boolean;
  /** the message and its conversation are both in the Inbox (a filter's archive takes either out) */
  inInbox: boolean;
  isTrash: boolean;
  isSpam: boolean;
  listId: string | null;
  isBulk: boolean;
  /** Gmail's label ids as stored (JSON text), null elsewhere */
  gmailLabels: string | null;
  /** the sender is one of your addresses */
  own: boolean;
  /** you have written to the sender */
  written: boolean;
  /** its conversation has mail of yours in it (a reply to you, or in a thread you joined) */
  yourConversation: boolean;
  /** its body is still to come (a filter that reads bodies hasn't seen it yet) */
  bodyPending: boolean;
  /** plan 335: the verification code the store found in it (plans 72, 261), null for none */
  code: string | null;
}

/** Still news when looked at: recent, someone else's, unread, in the Inbox (not spam, trash or a filter's archive). */
export function stillNew(m: ArrivalRow, now: number): boolean {
  if (m.date < now - ARRIVAL_WINDOW_MS) return false;
  if (m.isSent || m.isDraft || m.own) return false;
  return !m.isRead && m.inInbox && !m.isTrash && !m.isSpam;
}

/**
 * Plan 335: still news and carrying a code that is still offered: said at once in a notification of its own, with Copy,
 * whatever the rule for mail (a code comes from no-reply addresses, and What matters never counts it, plan 243).
 */
export function codeArrival(m: ArrivalRow, now: number): m is ArrivalRow & { code: string } {
  return m.code !== null && codeFresh(m.date, now) && stillNew(m, now);
}

const GMAIL_STRONG = ["CATEGORY_PROMOTIONS", "CATEGORY_SOCIAL", "CATEGORY_FORUMS"];

/**
 * Why a message is important, or null (plan 41 §8.3):
 * - "written": someone you have written to, and not a machine (plan 17's automated level 0 or 1);
 * - "reply": a person (level 0, or 1 and written to) in a conversation you took part in;
 * - "gmail": Gmail marked it Important, it isn't list mail and it isn't in Promotions, Social or
 *   Forums. Bulk headers don't count against it: a security code says Auto-Submitted.
 * A stranger's first mail is important only when Gmail says so.
 */
export function importance(m: Pick<ArrivalRow, "fromEmail" | "listId" | "isBulk" | "gmailLabels" | "isSpam" | "written" | "yourConversation">): "written" | "reply" | "gmail" | null {
  if (m.isSpam) return null;
  // plan 278: notifications keep their own rule: a sending service's Message-ID decides nothing here
  const level = automatedLevel({ from_email: m.fromEmail, list_id: m.listId, is_bulk: m.isBulk ? 1 : 0, gmail_labels: m.gmailLabels, is_spam: 0, rfc_message_id: null });
  if (m.written && level <= 1) return "written";
  if (m.yourConversation && level === 0) return "reply";
  const labels = m.gmailLabels;
  if (labels?.includes('"IMPORTANT"') && !m.listId && !GMAIL_STRONG.some((l) => labels.includes(`"${l}"`))) return "gmail";
  return null;
}

/** A notification, structured: main and the page word it in the user's language (noticeText). */
export interface MailNotice {
  /** the same burst keeps the same id (the web's tag: two tabs replace each other's) */
  id: string;
  /** important messages it stands for */
  count: number;
  /** what a click opens; null: the Inbox (several conversations) */
  threadId: number | null;
  /** distinct senders, newest first, at most NOTICE_SENDERS */
  senders: string[];
  senderCount: number;
  /** the newest message's */
  subject: string;
  /** only for a single message */
  snippet: string;
  /** plan 87: what it says: reminders that came due, plan 142: promises that came due, plan 335: a code (absent: new mail) */
  kind?: "reminder" | "followup" | "brief" | "code" | "event";
  /** plan 238: new mail all in one account: a click on an account out of the all-accounts Inbox opens its own */
  accountId?: number;
  /** plan 335, a code's: the message it came in */
  messageId?: number;
  /** plan 335, a code's: when it stops being offered (the notification goes then) */
  expiresAt?: number;
  /** plan 335, a code's digits to show; redaction takes them away (desktop main gets them for Copy beside the notice) */
  code?: string;
  /** plan 475, an event alert's: when the (first) event starts, and whether it's all day (no time to say) */
  startsAt?: number;
  allDay?: boolean;
}

/** Plan 475: an event alert's notice names no thread and opens Calendar (the brief's -1 idiom) */
export const EVENT_NOTICE_THREAD = -3;

/** Plan 475: events whose alert came due, in one notice: the first's title (redaction empties it) and when it starts. */
export function eventNotice(rows: readonly { title: string; startMs: number; allDay: boolean }[], id: string): MailNotice | null {
  const sorted = [...rows].sort((a, b) => a.startMs - b.startMs);
  const first = sorted[0];
  if (!first) return null;
  return { id, kind: "event", count: sorted.length, threadId: EVENT_NOTICE_THREAD, senders: [], senderCount: 0, subject: clip(first.title, MAX_FIELD), snippet: "", startsAt: first.startMs, allDay: first.allDay };
}

export const NOTICE_SENDERS = 3;
export const NOTICE_SNIPPET = 140;
const MAX_FIELD = 300;

const clip = (s: string, n: number) => {
  const flat = s.replace(/\s+/g, " ").trim();
  return flat.length > n ? `${flat.slice(0, n - 1).trimEnd()}…` : flat;
};
const senderOf = (m: Pick<ArrivalRow, "fromName" | "fromEmail">) => clip(m.fromName || m.fromEmail, MAX_FIELD);

/** "Show sender and subject" off: nothing about the mail leaves the backend but how many there are (plan 335: nor a code's digits). */
export function redact(n: MailNotice): MailNotice {
  const { code: _digits, ...rest } = n;
  return { ...rest, senders: [], subject: "", snippet: "" };
}

/** Plan 335: a code's own notice (one message: its sender, and the digits, which `redact` takes away). */
export function codeNotice(m: ArrivalRow & { code: string }): MailNotice {
  return {
    id: `code-${m.id}`,
    kind: "code",
    count: 1,
    threadId: m.threadId,
    senders: [senderOf(m)],
    senderCount: 1,
    subject: "",
    snippet: "",
    accountId: m.accountId,
    messageId: m.id,
    expiresAt: codeExpiry(m.date),
    code: m.code,
  };
}

/** Plan 87: one notice for the reminders that came due together (soonest first in, the latest due leads); null for none. */
export function reminderNotice(rows: readonly { threadId: number; dueAt: number; fromName: string; fromEmail: string; subject: string }[], id: string): MailNotice | null {
  if (rows.length === 0) return null;
  const sorted = [...rows].sort((a, b) => b.dueAt - a.dueAt || b.threadId - a.threadId);
  const senders: string[] = [];
  const seen = new Set<string>();
  for (const r of sorted) {
    const key = addressKey(r.fromEmail) || r.fromName;
    if (seen.has(key)) continue;
    seen.add(key);
    if (senders.length < NOTICE_SENDERS) senders.push(senderOf(r));
  }
  return { id, kind: "reminder", count: sorted.length, threadId: sorted.length === 1 ? sorted[0]!.threadId : null, senders, senderCount: Math.max(1, seen.size), subject: clip(sorted[0]!.subject, MAX_FIELD), snippet: "" };
}

/**
 * Plan 142 revision 7: promises that came due: one says who and what ("You told Tom you'd send the contract"), carried in
 * `snippet`, which redaction empties. Several together count rows, not threads: two on one thread are two.
 */
/** Plan 350: a follow-up notice for several conversations names no thread and opens Follow-ups (the brief's -1 idiom) */
export const FOLLOWUPS_NOTICE_THREAD = -2;

export function followupNotice(rows: readonly { threadId: number; text: string; personName: string | null; subject: string }[], id: string): MailNotice | null {
  const first = rows[0];
  if (!first) return null;
  const threads = new Set(rows.map((r) => r.threadId));
  return { id, kind: "followup", count: rows.length, threadId: threads.size === 1 ? first.threadId : FOLLOWUPS_NOTICE_THREAD, senders: first.personName ? [clip(first.personName, MAX_FIELD)] : [], senderCount: 1, subject: clip(first.subject, MAX_FIELD), snippet: rows.length === 1 ? clip(first.text, NOTICE_SNIPPET) : "" };
}

/** One notice for a burst of important messages (any order in, newest first out); null for none. */
export function summarize(rows: readonly ArrivalRow[], id: string): MailNotice | null {
  if (rows.length === 0) return null;
  const sorted = [...rows].sort((a, b) => b.date - a.date || b.id - a.id);
  const newest = sorted[0]!;
  const accounts = new Set(sorted.map((m) => m.accountId));
  const threads = new Set(sorted.map((m) => m.threadId));
  const seen = new Set<string>();
  const senders: string[] = [];
  for (const m of sorted) {
    const key = addressKey(m.fromEmail) || m.fromName;
    if (seen.has(key)) continue;
    seen.add(key);
    if (senders.length < NOTICE_SENDERS) senders.push(senderOf(m));
  }
  return {
    id,
    count: sorted.length,
    // one conversation opens it; one sender's mail in several opens the Inbox, as several senders' does (plan 381, Astra's
    // review, 13: a tap opened, and a phone grouped, the newest conversation for all of them); the words still name the sender
    threadId: threads.size === 1 ? newest.threadId : null,
    senders,
    senderCount: seen.size,
    subject: clip(newest.subject, MAX_FIELD),
    snippet: sorted.length === 1 ? clip(newest.snippet, NOTICE_SNIPPET) : "",
    ...(accounts.size === 1 ? { accountId: newest.accountId } : {}),
  };
}

/**
 * How a notice reads: one message is its sender, subject and opening words;
 * several from one sender, "3 new messages" and the newest subject; several
 * senders, "5 new messages" and who they're from.
 */
export function noticeText(n: MailNotice): { title: string; subtitle: string; body: string } {
  // plan 87: "Reminder", who and what; several: how many and from whom
  if (n.kind === "reminder") {
    const title = n.count <= 1 ? t("notify.reminder") : t("notify.reminders", { count: n.count });
    if (n.senders.length === 0) return { title, subtitle: "", body: "" };
    if (n.count <= 1) return { title, subtitle: n.senders[0] ?? "", body: n.subject || t("common.noSubject") };
    const [a = "", b = ""] = n.senders;
    const from = n.senderCount <= 1 ? a : n.senderCount === 2 ? t("notify.from.two", { a, b }) : t("notify.from.many", { a, b, count: n.senderCount - 2 });
    return { title, subtitle: "", body: from };
  }
  // plan 335 (the owner's pick of three, seen live): the digits lead, spaced 3+3 (4+4 for eight, plan 452) to read (Copy takes them without), then
  // whose code it is; redacted, only that a code came
  if (n.kind === "code") {
    if (!n.code) return { title: t("notify.code"), subtitle: "", body: "" };
    const sender = n.senders[0];
    return { title: groupCode(n.code), subtitle: sender ? t("notify.codeFrom", { sender }) : t("notify.code"), body: "" };
  }
  // plan 475: the event and when it starts; several, how many and the first; redacted, only that it's time
  if (n.kind === "event") {
    const when = n.allDay || n.startsAt === undefined ? t("notify.eventAllDay") : t("notify.eventAt", { time: new Intl.DateTimeFormat(getLocale(), { hour: "numeric", minute: "2-digit" }).format(n.startsAt) });
    if (n.count > 1) return { title: t("notify.events", { count: n.count }), subtitle: n.subject ? `${n.subject} · ${when}` : "", body: "" };
    return { title: n.subject || t("notify.event"), subtitle: when, body: "" };
  }
  // plan 145: how many, and never who or what
  if (n.kind === "brief") return { title: t("notify.brief", { count: n.count }), subtitle: "", body: "" };
  // plan 142: a promise that came due; with "Show sender and subject" off, that one is
  if (n.kind === "followup") {
    if (n.count > 1) return { title: t("notify.followups", { count: n.count }), subtitle: "", body: "" };
    if (!n.subject && !n.snippet) return { title: t("notify.followup"), subtitle: "", body: "" };
    return { title: n.senders[0] ? t("followup.promise", { name: n.senders[0], text: n.snippet }) : t("followup.promiseNoName", { text: n.snippet }), subtitle: n.subject, body: "" };
  }
  // redacted: only how many
  if (n.senders.length === 0) return { title: n.count <= 1 ? t("notify.new") : t("notify.count", { count: n.count }), subtitle: "", body: "" };
  const subject = n.subject || t("common.noSubject");
  if (n.count <= 1) return { title: n.senders[0] ?? "", subtitle: subject, body: n.snippet };
  if (n.senderCount <= 1) return { title: n.senders[0] ?? "", subtitle: t("notify.count", { count: n.count }), body: subject };
  const [a = "", b = ""] = n.senders;
  const from = n.senderCount === 2 ? t("notify.from.two", { a, b }) : t("notify.from.many", { a, b, count: n.senderCount - 2 });
  return { title: t("notify.count", { count: n.count }), subtitle: "", body: from };
}
