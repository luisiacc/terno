import { signatureImageHash, signatureImages, signatureKind, type Account, type AttachmentRef, type DraftSignature, type Signature } from "@terno/core";
import { linksIn, spelledHref } from "@terno/richtext/links";

/** Plan 351 (moved for the phone, plan 377 §4): which signature a draft goes out with. */

/** What a draft is sent with: its own choice, else its account's default for its mode (§2.4). */
export interface ResolvedSignature {
  /** the signature it comes from (null: an edited copy of one deleted since, or none) */
  id: string | null;
  html: string;
  text: string;
  /** the pictures it names (hashes) */
  images: string[];
  /** edited for this message */
  edited: boolean;
}

export function resolveSignature(d: { signature?: DraftSignature | null; accountId: number; mode: "new" | "reply" | "replyAll" | "forward" }, accounts: readonly Account[], list: readonly Signature[] | null): ResolvedSignature | null {
  const choice = d.signature ?? null;
  if (choice && choice.html !== undefined && choice.text !== undefined) return { id: choice.id, html: choice.html, text: choice.text, images: signatureImages(choice.html), edited: true };
  let id: string | null;
  if (choice) id = choice.id;
  else {
    const account = accounts.find((a) => a.id === d.accountId);
    id = account ? (signatureKind(d.mode) === "new" ? account.signatureNew : account.signatureReply) : null;
  }
  // one deleted since resolves to none (§2.4: sending another one quietly would be worse)
  const s = id ? list?.find((x) => x.id === id) : undefined;
  return s ? { id: s.id, html: s.html, text: s.text, images: signatureImages(s.html), edited: false } : null;
}


/**
 * A choice from the Signature menu, as a draft edit: the pictures a send made the draft's files of (a send undone) go
 * with it, unless the new one names them too (plan 351, Codex code review 8: they'd hold From, unseen). Moved from the
 * web for the phone (plan 382).
 */
export function chooseSignature(d: { accountId: number; mode: "new" | "reply" | "replyAll" | "forward"; attachments?: readonly AttachmentRef[] }, id: string | null, accounts: readonly Account[], list: readonly Signature[] | null): { signature: DraftSignature; attachments?: AttachmentRef[] } {
  const signature = { id };
  const next = resolveSignature({ ...d, signature }, accounts, list);
  const files = d.attachments ?? [];
  const kept = files.filter((a) => {
    const hash = signatureImageHash(a.contentId ?? "");
    return hash === null || (next?.images.includes(hash) ?? false);
  });
  return kept.length !== files.length ? { signature, attachments: kept } : { signature };
}

const escape = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const unescape = (s: string): string => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&nbsp;/g, " ").replace(/&amp;/g, "&");

/**
 * Plan 382 (Neon's review, 1): a signature written as plain text (the phone's), as the HTML the desktop's editor writes for
 * plain lines: one `<div>` a line, an empty one `<div><br></div>`, nothing for nothing, and the links the editor makes
 * as it's typed (addresses, www., https://).
 */
export function plainSignatureHtml(text: string): string {
  if (!text.trim()) return "";
  return text
    .split(/\r\n|\r|\n/)
    .map((line) => {
      if (line === "") return "<div><br></div>";
      let out = "";
      let at = 0;
      for (const link of linksIn(line)) {
        out += escape(line.slice(at, link.start)) + `<a href="${escape(link.href)}">${escape(line.slice(link.start, link.end))}</a>`;
        at = link.end;
      }
      return `<div>${out}${escape(line.slice(at))}</div>`;
    })
    .join("");
}

/** only lines and breaks, with nothing on them */
const PLAIN_TAG = /^<\/?(?:div|p|br|span)\s*\/?>$/i;
/** a link with nothing but its address, around text only */
const LINK = /<a href="([^"]*)">([^<]*)<\/a>/gi;

/**
 * Plan 382: whether the phone can edit a signature as text without losing anything: its HTML is empty or only plain lines,
 * with links only where their text spells them (the editor's autolinks). Formatting, style, lists, quotes or pictures
 * keep it as it is: shown, kept, and edited on the desktop.
 */
export function editableAsText(s: Pick<Signature, "html">): boolean {
  if (!s.html.trim()) return true;
  let plainLinks = true;
  const rest = s.html.replace(LINK, (_whole, href: string, text: string) => {
    if (spelledHref(unescape(text)) !== unescape(href)) plainLinks = false;
    return text;
  });
  if (!plainLinks) return false;
  for (const m of rest.matchAll(/<[^>]*>/g)) if (!PLAIN_TAG.test(m[0])) return false;
  return true;
}

/**
 * Plan 382 (Astra's review, 1): the HTML an edit on the phone saves. The HTML it was opened with stays while its text is
 * what it was (a new name never rewrites a signature's or a snippet's formatting or pictures); only an edited text makes
 * new HTML, from the text.
 */
export function keptHtml(text: string, opened: { text: string; html: string } | null): string {
  return opened && opened.text === text ? opened.html : plainSignatureHtml(text);
}
