import { formatNumber, t } from "@terno/i18n";

export interface LabelledThread {
  from: string;
  unread: boolean;
  messageCount: number;
  subject: string;
  /** as the row shows it (listDate) */
  date: string;
  snippet: string;
  /** plan 427: what the row's star and paperclip show */
  starred?: boolean;
  hasAttachments?: boolean;
}

/**
 * What a screen reader says for a conversation row, in the row's own order (plan 188, the web's thread row): the sender,
 * then what the dot shows ("unread") and the count with its word ("3 messages", never a bare 3), then the subject, the
 * date and the preview; what the star and the paperclip show (plan 427) after the count and the date. A phone row is one
 * control, so this is its whole name.
 */
export function threadLabel(x: LabelledThread): string {
  const parts = [x.from];
  if (x.unread) parts.push(t("list.row.unread"));
  if (x.messageCount > 1) parts.push(`${formatNumber(x.messageCount)} ${t("list.row.messagesWord", { count: x.messageCount })}`);
  if (x.starred) parts.push(t("list.row.starred"));
  parts.push(x.subject, x.date);
  if (x.hasAttachments) parts.push(t("list.row.attachments"));
  if (x.snippet) parts.push(x.snippet);
  return parts.join(", ");
}
