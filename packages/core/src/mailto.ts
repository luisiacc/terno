import { formatAddressList, isValidEmail, MAX_RECIPIENTS, parseAddressList } from "./address";
import { isMailtoUrl, MAILTO_BODY_MAX, MAILTO_SUBJECT_MAX, type MailtoDraft } from "./mail-link";

/**
 * A mailto URI's one address, subject and body (RFC 6068), empty where it gives none, or null when it isn't one address.
 * Only these three: the cc, bcc and other headers a URI may carry are never used (plans 96, 284).
 */
export function mailtoLink(uri: string): { to: string; subject: string; body: string } | null {
  // a fragment is no part of a mailto (an encoded %23 is a "#" in what it says)
  const m = /^mailto:([^?#]*)(?:\?([^#]*))?(?:#.*)?$/i.exec(uri.trim());
  if (!m) return null;
  let to: string;
  const params = new Map<string, string>();
  try {
    to = decodeURIComponent(m[1]!).trim();
    for (const pair of (m[2] ?? "").split("&")) {
      const eq = pair.indexOf("=");
      if (eq <= 0) continue;
      const key = decodeURIComponent(pair.slice(0, eq)).toLowerCase();
      // a "+" is a plus (tokens use it); a space comes as %20
      if (!params.has(key)) params.set(key, decodeURIComponent(pair.slice(eq + 1)));
    }
  } catch {
    return null;
  }
  // one recipient, no extra headers smuggled in the address part, nobody else in a "to" field
  if (!to || /[,;\s]/.test(to) || !isValidEmail(to) || params.has("to")) return null;
  const subject = (params.get("subject") ?? "").replace(/[\r\n]+/g, " ").trim().slice(0, 998);
  return { to, subject, body: (params.get("body") ?? "").slice(0, 10_000) };
}

/**
 * Plan 313: a mailto URI (RFC 6068) as a new message's fields, for a link clicked in another app while Terno is the
 * default email app: To (the addresses before `?` and every `to=`), Cc, Bcc, the first subject and body. A bare
 * `mailto:` is an empty message. Every other header (attachment, from, in-reply-to…) is ignored: a link never attaches a
 * file, picks the sender or threads into a conversation. Unlike `mailtoLink`, any number of recipients, and an unfinished
 * one stays in its field as if typed. Null when it isn't a mailto, its escapes are broken, or it holds more than a draft
 * can (recipients, an entry's length, the subject, the body): nothing is cut, so nobody is quietly left out.
 */
export function mailtoDraft(uri: string): MailtoDraft | null {
  if (!isMailtoUrl(uri)) return null;
  // a fragment is no part of a mailto (an encoded %23 is a "#" in what it says)
  const m = /^mailto:([^?#]*)(?:\?([^#]*))?(?:#.*)?$/is.exec(uri);
  if (!m) return null;
  const lists: Record<"to" | "cc" | "bcc", string[]> = { to: [], cc: [], bcc: [] };
  let subject: string | undefined, body: string | undefined;
  try {
    if (m[1]) lists.to.push(decodeURIComponent(m[1]));
    for (const pair of (m[2] ?? "").split("&")) {
      const eq = pair.indexOf("=");
      if (eq <= 0) continue;
      // a "+" is a plus (RFC 6068); a space comes as %20
      const key = decodeURIComponent(pair.slice(0, eq)).toLowerCase();
      const value = decodeURIComponent(pair.slice(eq + 1));
      if (key === "to" || key === "cc" || key === "bcc") lists[key].push(value);
      else if (key === "subject") subject ??= value;
      else if (key === "body") body ??= value;
    }
  } catch {
    return null;
  }
  // a field's text as the composer would hold it typed: one line, each entry read and written back; null past a draft's bounds
  const field = (parts: readonly string[]): string | null => {
    // past what a draft's bounds could hold, refused before it's read (main reads it: a long hostile list can't hold it up)
    const text = parts.join(",");
    if (text.length > FIELD_TEXT_MAX || (text.match(/[,;]/g)?.length ?? 0) > MAX_RECIPIENTS * 4) return null;
    const list = parts.flatMap((p) => parseAddressList(oneLine(p))).filter((a) => a.email);
    return list.length <= MAX_RECIPIENTS && list.every((a) => a.name.length <= 300 && a.email.length <= 320) ? formatAddressList(list) : null;
  };
  const to = field(lists.to), cc = field(lists.cc), bcc = field(lists.bcc);
  const subjectLine = oneLine(subject ?? "").trim();
  // eslint-disable-next-line no-control-regex
  const text = (body ?? "").replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "");
  if (to === null || cc === null || bcc === null || subjectLine.length > MAILTO_SUBJECT_MAX || text.length > MAILTO_BODY_MAX) return null;
  return { to, cc, bcc, subject: subjectLine, body: text };
}

/** every recipient a draft holds, each at its longest (a name, an address, the punctuation between) */
const FIELD_TEXT_MAX = MAX_RECIPIENTS * (300 + 320 + 8);

// eslint-disable-next-line no-control-regex
const oneLine = (s: string) => s.replace(/[\u0000-\u001f\u007f]+/g, " ");
