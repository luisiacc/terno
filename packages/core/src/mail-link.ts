/**
 * Plan 201: links to emails. A link names a message by its canonical Message-ID: the RFC 5322 `Message-ID` header,
 * trimmed, one `<` and `>` taken off, trimmed again, lower-cased. It comes from the message itself (every copy, every
 * account, every device and provider has the same), so any client derives the same id with these steps, and a server
 * can still be asked for it (Gmail's rfc822msgid:, IMAP's HEADER Message-ID). Ingestion stores Message-IDs this way.
 *
 * No imports: main and the preload read it too.
 */

export const MAIL_LINK_SCHEME = "terno";
const PREFIX = `${MAIL_LINK_SCHEME}://message/`;
/** RFC 5322's longest line: no real Message-ID is longer */
export const MESSAGE_ID_MAX = 998;

/** The canonical form of a Message-ID header (null when nothing is left). */
export function canonicalMessageId(header: string | null | undefined): string | null {
  if (!header) return null;
  const id = header.trim().replace(/^<|>$/g, "").trim();
  return id ? id.toLowerCase() : null;
}

/** A canonical id as a link may carry it: non-empty, bounded, already canonical, no control characters. */
export function isMailLinkId(id: unknown): id is string {
  // eslint-disable-next-line no-control-regex
  return typeof id === "string" && id.length > 0 && id.length <= MESSAGE_ID_MAX && canonicalMessageId(id) === id && !/[\u0000-\u001f\u007f]/.test(id);
}

/** `terno://message/<id>` for a message's Message-ID (any form), or null when it has none. */
export function mailLink(messageId: string | null | undefined): string | null {
  const id = canonicalMessageId(messageId);
  return id && isMailLinkId(id) ? PREFIX + encodeURIComponent(id) : null;
}

/** Plan 343: the link the page after paying for Pro opens: Terno comes forward on My Account. */
export const PRO_LINK = `${MAIL_LINK_SCHEME}://pro`;

/** Is this exactly Pro's link (the scheme and host in any case, at most a trailing slash, nothing after)? */
export function isProLink(url: unknown): boolean {
  return typeof url === "string" && url.length <= PRO_LINK.length + 1 && url.replace(/\/$/, "").toLowerCase() === PRO_LINK;
}

/** The canonical id a link names, or null for anything that isn't exactly a link to a message. */
export function parseMailLink(url: unknown): string | null {
  if (typeof url !== "string" || url.length > PREFIX.length + MESSAGE_ID_MAX * 12) return null;
  // the scheme and host in any case (an OS may hand them over either way); the id is percent-encoded, one segment
  if (url.slice(0, PREFIX.length).toLowerCase() !== PREFIX) return null;
  const encoded = url.slice(PREFIX.length).replace(/\/$/, "");
  if (!encoded || /[/?#]/.test(encoded)) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(encoded);
  } catch {
    return null;
  }
  const id = canonicalMessageId(decoded);
  return id && isMailLinkId(id) ? id : null;
}

/** Plan 313: the longest mailto URI taken from another app (a long body fits; anything past it is no link a person clicked). */
export const MAILTO_URI_MAX = 1024 * 1024;
/** Plan 313: the longest body a mailto may give a new message, and its subject's (RFC 5322's line) */
export const MAILTO_BODY_MAX = 100_000;
export const MAILTO_SUBJECT_MAX = 998;

/**
 * Plan 313: a mailto URI as another app hands it over: the scheme in any case, bounded, no raw control characters (an OS
 * sends them percent-encoded). Main reads what it says (`mailtoDraft`) before anything opens.
 */
export function isMailtoUrl(url: unknown): url is string {
  // eslint-disable-next-line no-control-regex
  return typeof url === "string" && url.length <= MAILTO_URI_MAX && url.slice(0, 7).toLowerCase() === "mailto:" && !/[\u0000-\u001f\u007f]/.test(url);
}

/** Plan 313: a new message's fields from a mailto, recipients as the composer holds them typed. */
export interface MailtoDraft {
  to: string;
  cc: string;
  bcc: string;
  subject: string;
  body: string;
}

/** Plan 313: the shape main sends, checked again by the preload (main read and bounded it). */
export function isMailtoDraft(d: unknown): d is MailtoDraft {
  if (typeof d !== "object" || d === null) return false;
  const v = d as Record<string, unknown>;
  const text = (x: unknown, max: number) => typeof x === "string" && x.length <= max;
  return text(v.to, MAILTO_URI_MAX) && text(v.cc, MAILTO_URI_MAX) && text(v.bcc, MAILTO_URI_MAX) && text(v.subject, MAILTO_SUBJECT_MAX) && text(v.body, MAILTO_BODY_MAX);
}

/**
 * What main asks a window to open (plan 41's notification: a conversation, null for the Inbox; plan 201: a link's message;
 * plan 313: a new message from a mailto another app handed over, null when Terno couldn't make one from it; plan 332:
 * Help → Send Feedback…, About's feedback form).
 */
export type OpenTarget =
  | { kind: "thread"; threadId: number | null; /** plan 238: the one account its mail is in */ accountId?: number }
  | { kind: "link"; id: string }
  | { kind: "mailto"; draft: MailtoDraft | null }
  | { kind: "feedback" }
  /** plan 343: the page after paying for Pro: My Account, where the purchase is confirmed */
  | { kind: "pro" };

/**
 * A notification click's conversation as the preload passes it on: a real one, or one of the notices that open a place
 * instead (-1 the brief, plan 145; -2 Follow-ups, plan 350; -3 an event, plan 475, opening Calendar). Anything else: null.
 * (The values are attention's and today's NOTICE_THREADs, kept literal here: the preload loads nothing heavier.)
 */
export function noticeThreadId(id: unknown): number | null {
  return Number.isSafeInteger(id) && ((id as number) > 0 || id === -1 || id === -2 || id === -3) ? (id as number) : null;
}
