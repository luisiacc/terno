import { sameSender, signatureImageCid, signatureImageHash, signatureImages, signatureKind, SIGNATURE_IMAGES_PER, type Account, type AttachmentRef, type DraftSignature, type Signature } from "@terno/core";
import { linksIn, spelledHref } from "@terno/richtext/links";
import { IMAGE_STYLE, SIGNATURE_PICTURE_WIDTH } from "@terno/richtext/quote";

/** Plan 351 (moved for the phone, plan 397 §4): which signature a draft goes out with. */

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

export function resolveSignature(d: { sendAs?: string | null; signature?: DraftSignature | null; accountId: number; mode: "new" | "reply" | "replyAll" | "forward" }, accounts: readonly Account[], list: readonly Signature[] | null): ResolvedSignature | null {
  const choice = d.signature ?? null;
  if (choice && choice.html !== undefined && choice.text !== undefined) return { id: choice.id, html: choice.html, text: choice.text, images: signatureImages(choice.html), edited: true };
  let id: string | null;
  if (choice) id = choice.id;
  else {
    const account = accounts.find((a) => a.id === d.accountId);
    const mode = signatureKind(d.mode);
    id = d.sendAs ? account?.aliasSignatures?.find((s) => sameSender(s.email, d.sendAs) && s.mode === mode)?.id ?? null
      : account ? (mode === "new" ? account.signatureNew : account.signatureReply) : null;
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

// ── a signature as text and pictures (plan 385 §5)

/** One of a signature's pictures: its stored bytes' hash, and the width its <img> gives it (none: its own). */
export interface SignaturePicture {
  hash: string;
  width: number | null;
}

/** What the phone edits of a signature: its text, then its pictures, each on its own line (Astra's review of plan 385, 2). */
export interface TextAndPictures {
  text: string;
  pictures: SignaturePicture[];
}

export { SIGNATURE_PICTURE_WIDTH };

/** The width a picture is given, as the desktop's editor gives it: a wide one shows 240 px wide, a small one at its own. */
export const pictureWidth = (natural: number): number | null => (natural > SIGNATURE_PICTURE_WIDTH ? SIGNATURE_PICTURE_WIDTH : null);

/** A picture on its own line, as the desktop's editor writes it (`@terno/richtext` html.ts): the two round-trip. */
export function pictureHtml(p: SignaturePicture): string {
  return `<div><img src="cid:${signatureImageCid(p.hash)}" alt=""${p.width ? ` width="${p.width}"` : ""} style="${IMAGE_STYLE}"></div>`;
}

const STYLE = IMAGE_STYLE.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** the last line of an HTML, when it is a picture of ours alone, as `pictureHtml` writes it */
const LAST_PICTURE = new RegExp(`<div><img src="cid:terno-sig-([0-9a-f]{32})@terno" alt=""(?: width="([1-9][0-9]{0,4})")? style="${STYLE}"></div>$`);

/** A signature's HTML split into what's above its last pictures and those pictures (each alone on its line). */
function splitPictures(html: string): { textHtml: string; pictures: SignaturePicture[] } {
  const pictures: SignaturePicture[] = [];
  let rest = html;
  for (let m = LAST_PICTURE.exec(rest); m; m = LAST_PICTURE.exec(rest)) {
    pictures.unshift({ hash: m[1]!, width: m[2] ? Number(m[2]) : null });
    rest = rest.slice(0, m.index);
  }
  return { textHtml: rest, pictures };
}

/**
 * A signature as the phone can edit it: text in plain lines (as `editableAsText` allows) with pictures on their own lines
 * under it. Null for anything else (formatting, a picture beside text or linked, one with words of its own): shown, kept,
 * and edited on the desktop.
 */
export function textAndPictures(s: Pick<Signature, "html" | "text">): TextAndPictures | null {
  const { textHtml, pictures } = splitPictures(s.html);
  return editableAsText({ html: textHtml }) ? { text: s.text, pictures } : null;
}

const samePictures = (a: readonly SignaturePicture[], b: readonly SignaturePicture[]) => a.length === b.length && a.every((p, i) => p.hash === b[i]!.hash && p.width === b[i]!.width);

/**
 * The HTML a phone edit saves (Astra's review of plan 385, 2): what it was opened with while nothing changed (a new name
 * never rewrites a signature, a desktop one with formatting included); else its text's lines (kept as they were while the
 * text is), then its pictures.
 */
export function textAndPicturesHtml(v: TextAndPictures, opened: { text: string; html: string } | null): string {
  if (!opened) return plainSignatureHtml(v.text) + v.pictures.map(pictureHtml).join("");
  const was = textAndPictures(opened);
  if (!was) return opened.text === v.text && !v.pictures.length ? opened.html : plainSignatureHtml(v.text) + v.pictures.map(pictureHtml).join("");
  if (was.text === v.text && samePictures(was.pictures, v.pictures)) return opened.html;
  const textHtml = was.text === v.text ? splitPictures(opened.html).textHtml : plainSignatureHtml(v.text);
  return textHtml + v.pictures.map(pictureHtml).join("");
}

/**
 * The pictures a signature's HTML shows, in order, each time it shows them (a logo twice is two, as the reader sees it:
 * Astra's code review of plan 385 §5, 7), with the width its <img> gives (any signature's). Bytes are read and sent
 * once a picture (`signatureImages`).
 */
export function picturesIn(html: string): SignaturePicture[] {
  const out: SignaturePicture[] = [];
  for (const m of html.matchAll(/<img\b[^>]*>/gi)) {
    const hash = signatureImageHash(/\bsrc\s*=\s*["']?cid:([^"'\s>]+)/i.exec(m[0])?.[1] ?? "");
    if (!hash) continue;
    const width = /\bwidth\s*=\s*["']?([1-9][0-9]{0,4})["'\s>]/i.exec(m[0])?.[1];
    out.push({ hash, width: width ? Number(width) : null });
  }
  return out;
}

/** Whether another picture can go in: a signature holds SIGNATURE_IMAGES_PER different ones (the same twice counts once). */
export const roomForPicture = (pictures: readonly SignaturePicture[], hash?: string): boolean => (hash !== undefined && pictures.some((p) => p.hash === hash)) || new Set(pictures.map((p) => p.hash)).size < SIGNATURE_IMAGES_PER;
