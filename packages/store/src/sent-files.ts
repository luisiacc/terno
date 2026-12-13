import type { SentFilePart, SentFiles } from "@terno/core";
import { recipientList } from "./writing";

/**
 * Plan 434: what `attachments.sentFiles` reads, the same on every store. The messages an account sent the person a reply
 * answers, with their files, newest first, until the limit is met: at least the newest `SENT_FILES_SCAN` sent messages
 * are looked at (SQLite's window counts all sent mail, in pages; IndexedDB puts its unordered sent index in order once
 * and walks the newest that many with files), and the conversation replied in is always read whole.
 */
export const SENT_FILES_SCAN = 5000;
export const SENT_FILES_PAGE = 500;
/** messages from other conversations; the replied-in conversation's are kept past it */
export const SENT_FILES_MAX = 50;

/** The message a reply answers, as far as asking goes. */
export interface SentFilesSource {
  account_id: number;
  is_sent: number | null;
  is_draft: number | null;
  is_spam: number | null;
  is_trash: number | null;
  list_id: string | null;
  is_bulk: number | null;
  from_email: string | null;
}

/** Who asks, folded; null when the message can't ask for anything: mine, a draft, Spam, Trash, a list's or bulk mail. */
export function askerOf(m: SentFilesSource | undefined, accountId: number): string | null {
  if (!m || m.account_id !== accountId || m.is_sent || m.is_draft || m.is_spam || m.is_trash || m.list_id || m.is_bulk) return null;
  const email = (m.from_email ?? "").trim().toLowerCase();
  return email.includes("@") ? email : null;
}

/** A sent message, as far as its files go. */
export interface SentFilesRow {
  id: number;
  thread_id: number;
  account_id: number;
  date: number;
  is_sent: number | null;
  is_draft: number | null;
  is_spam: number | null;
  is_trash: number | null;
  has_attachments: number | null;
  sent_confirmed: number | null;
  provider_msg_id: string | null;
  to_json: string | null;
  cc_json: string | null;
  bcc_json: string | null;
}

/**
 * Sent for certain, with files: not a draft, Spam or Trash, and not a local copy still on its way (a queued or failed
 * send). Mail sent from another client counts (plan 204's `TRUSTED_SENT` would leave IMAP's out): it's the user's file.
 */
export const sentWithFiles = (m: SentFilesRow, accountId: number): boolean =>
  m.account_id === accountId && m.is_sent === 1 && !m.is_draft && !m.is_spam && !m.is_trash && m.has_attachments === 1 && (m.sent_confirmed === 1 || !String(m.provider_msg_id ?? "local:").startsWith("local:"));

/** Everyone it went to (To, Cc, Bcc), folded and once; null when a list is too long to read. */
export function sentRecipients(m: Pick<SentFilesRow, "to_json" | "cc_json" | "bcc_json">): string[] | null {
  const lists = [recipientList(m.to_json), recipientList(m.cc_json), recipientList(m.bcc_json)];
  if (lists.some((l) => l.tooLong)) return null;
  return [...new Set(lists.flatMap((l) => l.addresses))];
}

/** Whether a stored list's text holds the address, case folded (an address stored with capitals still counts). */
function mentions(json: string | null, asker: string): boolean {
  if (!json) return false;
  if (json.includes(asker)) return true;
  // only a list with capitals in it is folded
  return /[A-Z]/.test(json) && json.toLowerCase().includes(asker);
}

/** The row, when it qualifies and went to `asker`; its files come after. */
export function sentFilesOf(m: SentFilesRow, accountId: number, asker: string): Omit<SentFiles, "files"> | null {
  if (!sentWithFiles(m, accountId)) return null;
  // the address nowhere in the lists' text: nothing to parse (parsing every list is what a long walk would cost)
  if (!mentions(m.to_json, asker) && !mentions(m.cc_json, asker) && !mentions(m.bcc_json, asker)) return null;
  const recipients = sentRecipients(m);
  if (!recipients?.includes(asker)) return null;
  return { messageId: m.id, threadId: m.thread_id, date: m.date, recipients };
}

/** Newest first by (date, id), once each; the replied-in conversation's whole, the others' up to `limit`. */
export function rankSentFiles<T extends { messageId: number; threadId: number; date: number }>(found: readonly T[], threadId: number, limit: number): T[] {
  const seen = new Set<number>();
  let others = 0;
  const out: T[] = [];
  for (const m of [...found].sort((a, b) => b.date - a.date || b.messageId - a.messageId)) {
    if (seen.has(m.messageId)) continue;
    seen.add(m.messageId);
    if (m.threadId !== threadId) {
      if (others >= limit) continue;
      others++;
    }
    out.push(m);
  }
  return out;
}

/**
 * A part that can be offered: never a picture Terno placed in a text or a signature (attached again, its content id
 * would hide it from the chips and the send). A message with no other part takes no place under the limit.
 */
export const offerablePart = (contentId: string | null | undefined): boolean => !/^terno-(?:img|sig)-/.test(contentId ?? "");
/** the same rule in SQL, over an `attachments` row aliased `a` */
export const OFFERABLE_PART_SQL = "(a.content_id IS NULL OR (a.content_id NOT GLOB 'terno-img-*' AND a.content_id NOT GLOB 'terno-sig-*'))";

/** An attachment row as the store keeps it. */
export const sentPart = (a: { id: number; filename: string; mime: string; size: number; content_id?: string | null; asset_id?: string | null }): SentFilePart => ({
  id: a.id,
  filename: a.filename,
  mime: a.mime,
  size: a.size,
  contentId: a.content_id ?? null,
  ...(a.asset_id ? { assetId: a.asset_id } : {}),
});
