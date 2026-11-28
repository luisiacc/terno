import { waitingCutoff, withoutQuotes, type MessageDetail, type ThreadDetail, type ThreadSummary } from "@terno/core";
import { localTime, type Session } from "./session";

/** A message's body past this is cut (with a mark). */
export const MAX_BODY = 20_000;

export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr|h\d)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Plan 185: where a message lives (a conversation outside Spam can hold a message in it). */
export function placeOf(thread: ThreadDetail["thread"], m: Pick<MessageDetail, "isSpam" | "isTrash">): "inbox" | "archive" | "spam" | "trash" {
  if (thread.inTrash || m.isTrash) return "trash";
  if (thread.inSpam || m.isSpam) return "spam";
  return thread.inInbox ? "inbox" : "archive";
}

const person = (name: string, email: string) => (name && name !== email ? `${name} <${email}>` : email);

/**
 * Plan 299: a page of conversations, compact. `with` is the other party (the newest sender who isn't the user), the
 * snippet the newest message's first lines, whoever wrote it; `waitingOnYou` is Terno's Waiting. What's false or empty
 * is left out, and links are get_thread's (every message there carries one): they were an eighth of a page.
 */
export async function summarize(session: Session, items: readonly ThreadSummary[], o: { brief?: boolean } = {}) {
  const b = await session.bootstrap();
  const accounts = new Map(b.accounts.map((a) => [a.id, a.email]));
  const categories = new Map(b.categories.map((c) => [c.id, c.name]));
  // Terno's Waiting, as its filter has it (Codex code review #13: its window too)
  const waitingFrom = waitingCutoff(b.now ?? Date.now());
  return items.map((t) => {
    // plan 185 (Codex review #2): a conversation outside Spam with a message in it may show that message's sender and
    // lines in its summary; those stay out (get_thread reads the rest)
    const mixed = t.hasSpam === true && !t.inSpam && !t.inTrash;
    const names = t.categoryIds.map((id) => categories.get(id)).filter(Boolean);
    return {
      threadId: t.id,
      account: accounts.get(t.accountId),
      ...(mixed ? { note: "Part of this conversation is in Spam: get_thread reads the rest." } : { with: person(t.fromName, t.fromEmail), ...(o.brief ? {} : { snippet: t.snippet }) }),
      subject: t.subject,
      date: localTime(t.lastDate),
      messages: t.messageCount,
      ...(t.unread ? { unread: true } : {}),
      ...(t.starred ? { starred: true } : {}),
      ...(t.hasAttachments ? { attachments: true } : {}),
      ...(t.waitingSince != null && t.waitingSince >= waitingFrom ? { waitingOnYou: true } : {}),
      ...(names.length ? { categories: names } : {}),
      // plan 64: a search looks everywhere; where each result lives
      place: t.inTrash ? "trash" : t.inSpam ? "spam" : t.inInbox === undefined ? undefined : t.inInbox ? "inbox" : "archive",
    };
  });
}

/**
 * Plan 299: a message's own words. What a reply quotes is in the earlier messages, which are read with it, so a message
 * after the first shown leaves its quoted history out (a forward stays: what it carries is in no other message here).
 */
export function bodyOf(m: MessageDetail, o: { first: boolean; full: boolean }): { body: string; quotedLeftOut?: true } {
  const text = m.bodyText ?? (m.bodyHtml ? htmlToText(m.bodyHtml) : m.snippet);
  const own = o.full || o.first ? text : withoutQuotes(text);
  const body = own.length > MAX_BODY ? `${own.slice(0, MAX_BODY)}\n…[truncated]` : own;
  return own !== text.trim() && own !== text ? { body, quotedLeftOut: true } : { body };
}
