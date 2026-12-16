import { BRIEF_NOTICE_THREAD, EVENT_NOTICE_THREAD, FOLLOWUPS_NOTICE_THREAD, type MailNotice } from "@terno/core";

/**
 * Plan 381: where a notification opens, for any host. A conversation's notice opens it; one for several conversations
 * opens the Inbox (plan 238: of its one account, when it names one); the morning brief opens What matters (plan 145), and
 * promises of several conversations open Follow-ups (plan 350); an event's alert opens the Calendar (plan 475). The host decides how each is shown, and what to do when
 * one isn't offered (the web: the Inbox).
 */
export type NoticeTarget =
  | { to: "thread"; threadId: number; accountId?: number }
  | { to: "inbox"; accountId: number | null }
  | { to: "whatMatters" }
  | { to: "followups" }
  /** plan 475: an event's alert opens the Calendar on its day (local midnight or the moment it starts) */
  | { to: "calendar"; day?: number };

export function noticeTarget(n: Pick<MailNotice, "threadId" | "accountId" | "startsAt">): NoticeTarget {
  if (n.threadId === BRIEF_NOTICE_THREAD) return { to: "whatMatters" };
  if (n.threadId === EVENT_NOTICE_THREAD) return { to: "calendar", ...(n.startsAt !== undefined && { day: n.startsAt }) };
  if (n.threadId === FOLLOWUPS_NOTICE_THREAD) return { to: "followups" };
  if (n.threadId !== null && Number.isSafeInteger(n.threadId) && n.threadId > 0) return { to: "thread", threadId: n.threadId, ...(n.accountId !== undefined && { accountId: n.accountId }) };
  return { to: "inbox", accountId: n.accountId ?? null };
}
