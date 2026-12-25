import { formatAddressList, hasRecipient, isValidEmail, parseAddressList, signatureBlock, signatureImageHash, type Address, type AttachmentRef, type DraftChecks, type DraftSignature, type ForwardExcludedEntry, type Handoff } from "@terno/core";
import type { Draft, DraftAddress, DraftMode, ReplyContext } from "@terno/core/rpc";
import { t } from "@terno/i18n";
import { emailDocument, GAP, textToHtml } from "@terno/richtext/quote";

/**
 * A draft's content as every composer holds it (plan 397 §4: the desktop's `DraftFields`, moved for the phone), and the
 * pure rules over it: what's saved for its recipients, what's sent, whether anything was written.
 */

/** Per field, the addresses Terno put there (anything else in that field the user typed). */
export interface AutoRecipients {
  to: string[];
  cc: string[];
  bcc: string[];
}
export const NO_AUTO: AutoRecipients = { to: [], cc: [], bcc: [] };

export interface DraftFields {
  sendAs?: string | null;
  showSourceContext?: boolean;
  attachments?: AttachmentRef[];
  accountId: number;
  threadId: number | null;
  mode: DraftMode;
  /** recipients as typed (comma-separated); `auto` remembers, per field, which addresses Terno filled in there */
  toText: string;
  ccText: string;
  bccText: string;
  auto: AutoRecipients;
  subject: string;
  subjectEdited: boolean;
  /** the written part's plain text (always the alternative of bodyHtml when there is one) */
  bodyText: string;
  /** the written part as mail HTML ('' = a plain draft, opened as its text) */
  bodyHtml: string;
  quotedText: string;
  includeQuote: boolean;
  replyContext?: ReplyContext | null;
  inReplyToMessageId: number | null;
  forwardOfMessageId: number | null;
  uiState: "open" | "collapsed";
  /** plan 210 (iteration 4): Hand to…'s hand-off, saved with the forward (only a forward keeps one) */
  handoff?: Handoff | null;
  /** plan 351: its own signature choice (another, none, or its own copy); null follows its account's default */
  signature?: DraftSignature | null;
  /** plan 433: what its before-you-send line was told already (×, Read it) */
  checks?: DraftChecks | null;
  /** plan 545: original forward parts the user removed (`null`: pre-migration legacy forward, fail closed) */
  forwardExcluded?: ForwardExcludedEntry[] | null;
}

/** A stored draft's fields, as a composer holds them (recipients as text, Terno's own remembered per field) */
export function draftFields(d: Draft): DraftFields {
  const text = (list: DraftAddress[]) => formatAddressList(list.map(({ name, email }) => ({ name, email })));
  const auto = (list: DraftAddress[]) => list.filter((a) => a.auto).map((a) => a.email);
  return {
    accountId: d.accountId,
    ...(d.sendAs && { sendAs: d.sendAs }),
    threadId: d.threadId,
    showSourceContext: d.showSourceContext ?? false,
    mode: d.mode,
    toText: text(d.to),
    ccText: text(d.cc),
    bccText: text(d.bcc),
    auto: { to: auto(d.to), cc: auto(d.cc), bcc: auto(d.bcc) },
    subject: d.subject,
    subjectEdited: d.subjectEdited,
    bodyText: d.bodyText,
    bodyHtml: d.bodyHtml ?? "",
    attachments: d.attachments ?? [],
    quotedText: d.quotedText,
    includeQuote: d.includeQuote,
    replyContext: d.replyContext ?? null,
    inReplyToMessageId: d.inReplyToMessageId,
    forwardOfMessageId: d.forwardOfMessageId,
    uiState: d.uiState,
    handoff: d.handoff ?? null,
    signature: d.signature ?? null,
    checks: d.checks ?? null,
    forwardExcluded: d.mode === "forward" ? (d.forwardExcluded ?? null) : null,
  };
}

/**
 * Recipients as typed, for saving: everything, unfinished addresses too
 * ("bob@" must survive a reload), `auto` on the ones Terno filled in.
 */
export function recipients(text: string, auto: readonly string[]): DraftAddress[] {
  const autoSet = new Set(auto.map((e) => e.toLowerCase()));
  return parseAddressList(text).map((a) => (autoSet.has(a.email.toLowerCase()) ? { ...a, auto: true as const } : a));
}

/** Recipients for sending: valid addresses only (a send is refused while anything typed isn't one). */
export function validRecipients(text: string): Address[] {
  return parseAddressList(text).filter((a) => isValidEmail(a.email));
}

/** What is sent: what the user wrote, the draft's signature (its text), then the quoted original when it is kept. */
export function sendBody(d: Pick<DraftFields, "bodyText" | "quotedText" | "includeQuote">, signature = ""): string {
  const parts = [d.bodyText.replace(/\s+$/, ""), signatureBlock(signature)].filter(Boolean);
  const body = parts.join("\n\n");
  return d.includeQuote && d.quotedText ? `${body}\n\n${d.quotedText}` : body;
}

/**
 * sendBody's HTML twin (plan 16): the written part's mail HTML (trailing empty lines dropped), the signature's HTML
 * (plan 351: under no visible "-- ": the text part keeps that), the quote. Moved from the desktop for the phone (plan 385).
 */
export function sendHtml(bodyHtml: string, d: Pick<DraftFields, "quotedText" | "includeQuote">, signatureHtml = "", quotedHtml?: string): string {
  const body = bodyHtml.replace(/(<div><br><\/div>)+$/, "");
  const sig = signatureHtml.replace(/(<div><br><\/div>)+$/, "");
  let html = [body, sig && `<div>${sig}</div>`].filter(Boolean).join(GAP);
  if (d.includeQuote && d.quotedText) html += (html ? GAP : "") + (quotedHtml ?? textToHtml(d.quotedText));
  return emailDocument(html);
}

/**
 * Nothing the user put in the fields: no text, no subject of theirs, no file, no signature chosen, only the addresses
 * Terno filled in. (A composer adds what it alone knows: a send in flight, files a stored revision still owns.)
 */
export function nothingTyped(d: Pick<DraftFields, "bodyText" | "bodyHtml" | "subjectEdited" | "attachments" | "signature" | "auto" | "toText" | "ccText" | "bccText" | "forwardExcluded">): boolean {
  // plan 351 (Codex critique 1): a signature chosen (none too) or edited is the user's work; the account's default isn't
  // plan 351 (Gemini review): the pictures a send made the draft's files of aren't something written
  // plan 545: removing an original forward attachment is also authored work (collapsing shouldn't silently discard it)
  const files = (d.attachments ?? []).filter((a) => signatureImageHash(a.contentId ?? "") === null);
  if (d.bodyText.trim() || /<img\b/i.test(d.bodyHtml) || d.subjectEdited || files.length || d.signature || (d.forwardExcluded?.length ?? 0) > 0) return false;
  return (["to", "cc", "bcc"] as const).every((field) => {
    const auto = d.auto[field].map((email) => email.toLowerCase());
    return parseAddressList(d[`${field}Text`]).every((a) => auto.includes(a.email.toLowerCase()));
  });
}

/** The first entry in a field that isn't an email address, as typed */
export function firstInvalid(text: string): string | null {
  const bad = parseAddressList(text).find((a) => !isValidEmail(a.email));
  return bad ? bad.email || bad.name : null;
}

/** Why it can't be sent as it is (something typed that isn't an address, or nobody to send it to), and where */
export function recipientProblem(d: Pick<DraftFields, "toText" | "ccText" | "bccText">): { field: "to" | "cc" | "bcc"; message: string } | null {
  const bad = (["to", "cc", "bcc"] as const).map((field) => ({ field, entry: firstInvalid(d[`${field}Text`]) })).find((b) => b.entry !== null);
  if (bad) return { field: bad.field, message: t("compose.invalidRecipient", { entry: bad.entry! }) };
  // plan 392: anyone in To, Cc or Bcc (Bcc alone goes); nobody anywhere is said at To
  return hasRecipient({ to: validRecipients(d.toText), cc: validRecipients(d.ccText), bcc: validRecipients(d.bccText) }) ? null : { field: "to", message: t("compose.noRecipient") };
}
