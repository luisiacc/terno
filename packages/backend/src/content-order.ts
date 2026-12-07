import type { DatedRow, DigestItem, FollowupRow } from "@terno/core";

/**
 * Plan 320 (§7): the lists a prompt names, in an order every device shares: by what they say (dates, then the message's
 * key and the item), never by a local id or the order a store happened to keep them in. Two devices reading the same
 * mail then send the same request (Stage 0's vectors hold them to it).
 */
const text = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** open promises by their day, then when and in which message they were made */
export const byDueThenMade = (a: FollowupRow, b: FollowupRow): number => a.dueAt - b.dueAt || a.sentAt - b.sentAt || text(a.rfcMessageId ?? "", b.rfcMessageId ?? "") || a.item - b.item;

/** the newest promise first (the store's `openFor` order) */
export const madeNewestFirst = (a: FollowupRow, b: FollowupRow): number => b.sentAt - a.sentAt || text(b.rfcMessageId ?? "", a.rfcMessageId ?? "") || b.item - a.item;

/** the newest item first, one message's in their order, then by their words */
export const arrivedNewestFirst = (a: DatedRow, b: DatedRow): number => b.arrivedAt - a.arrivedAt || a.item - b.item || text(a.text, b.text) || text(a.quote, b.quote);

/** a digest's candidates, newest conversation first, then by sender and subject */
export const digestOrder = (a: DigestItem, b: DigestItem): number => b.lastDate - a.lastDate || text(a.fromEmail ?? "", b.fromEmail ?? "") || text(a.subject, b.subject) || b.messageCount - a.messageCount;
