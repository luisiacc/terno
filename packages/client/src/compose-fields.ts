import { senderChoices, isNativeRef } from "@terno/core";
import { sameSender, attachmentMessageBudget, personKey, type AttachmentRef, formatAddressList, forwardQuote, forwardSubject, type ForwardWording, parseAddressList, repairAddress, repairAddresses, type Account, type Address, type MessageDetail, type ThreadDetail } from "@terno/core";
import type { DraftMode } from "@terno/core/rpc";
import { formatList, t } from "@terno/i18n";
import type { DraftFields } from "./draft-fields";
import { fullDate } from "./format";

/**
 * The fields of a reply, reply-all, forward or new message, and converting a
 * draft between modes. Pure (no DOM, no backend): unit-tested on its own.
 */

/** every host has one (the phone by expo-crypto's polyfill); this package has no DOM or Node types */
const uuid = (): string => (globalThis as unknown as { crypto: { randomUUID(): string } }).crypto.randomUUID();

/** An address may be offered by several mailboxes. Its account still owns the draft and files. */
export function senders(accounts: readonly Account[]) {
  const options = accounts.flatMap((a) => [
    { id: a.id, email: a.email, name: a.displayName, sendAs: null, value: String(a.id) },
    ...senderChoices(a).map((s) => ({ id: a.id, email: s.email, name: s.name, sendAs: s.ref, value: String(a.id) + ":" + s.ref })),
  ]);
  const owners = new Map(accounts.map((a) => [a.id, a.email]));
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const { email } of options) {
    const key = email.toLowerCase();
    if (seen.has(key)) duplicates.add(key);
    seen.add(key);
  }
  return options.map((a) => {
    const via = a.sendAs && duplicates.has(a.email.toLowerCase()) ? owners.get(a.id)! : null;
    const email = isNativeRef(a.sendAs) ? t("smtpSender.route", { email: a.email }) : a.email;
    const label = via ? `${email} · ${via}` : email;
    return { ...a, via, label, fullLabel: a.name && a.name !== a.email ? `${a.name} · ${label}` : label };
  });
}

type DraftSender = Pick<DraftFields, "accountId" | "sendAs">;
export const sameDraftSender = (a: DraftSender, b: DraftSender) => a.accountId === b.accountId && sameSender(a.sendAs, b.sendAs);

export const ownAddresses = (accounts: readonly Account[]) => accounts.flatMap((a) => [a.email, ...senderChoices(a).map((s) => s.email)]);

/** Never use personKey for authorization. Dots and plus tags may have separate Gmail identities. */
export function replySender(account: Account, message?: MessageDetail): string | undefined {
  const aliases = senderChoices(account);
  if (message && (aliases?.length || account.defaultSender)) {
    const addresses = message.isSent ? [message.from] : [...message.to, ...message.cc];
    const seen = new Set(addresses.map((a) => a.email.toLowerCase()));
    const hits = (aliases ?? []).filter((a) => seen.has(a.email.toLowerCase()));
    if (hits.length + Number(seen.has(account.email.toLowerCase())) === 1) return hits[0]?.ref;
  }
  // A local preference survives a revocation. The composer shows the unavailable sender until explicitly replaced.
  if (account.defaultSender) return sameSender(account.defaultSender, account.email) ? undefined : account.defaultSender;
  return aliases.find((a) => a.isDefault)?.ref;
}

export function preparedSender(detail: ThreadDetail, accounts: readonly Account[]): string | undefined {
  const account = accounts.find((a) => a.id === detail.thread.accountId);
  return account && replySender(account, answered(detail, identitiesIn(detail, ownAddresses(accounts))));
}

/** Is an address mine? */
export type Mine = (email: string) => boolean;

/**
 * My identities in a conversation (plan 34): every account's address, and
 * the From of every message of mine in it (a Gmail send-as alias, another
 * identity), `me+tag@` and Gmail's dotted spellings included.
 */
export function identitiesIn(detail: ThreadDetail, accounts: readonly string[]): Mine {
  const keys = new Set(accounts.map(personKey));
  for (const m of detail.messages) if (m.isSent && m.from.email) keys.add(personKey(m.from.email));
  return (email) => keys.has(personKey(email));
}

const asMine = (mine: Mine | string | readonly string[] | undefined, detail: ThreadDetail): Mine =>
  typeof mine === "function" ? mine : identitiesIn(detail, mine === undefined ? [] : typeof mine === "string" ? [mine] : mine);

/**
 * The message a reply answers: the last one someone else sent (not marked
 * sent, and not from one of my identities), or the last one. Recipients, the
 * quote and the threading all answer this one (Codex review 4).
 */
export function answered(detail: ThreadDetail, mine?: Mine | string | readonly string[]): MessageDetail {
  const isMine = asMine(mine, detail);
  return [...detail.messages].reverse().find((m) => !m.isSent && !isMine(m.from.email)) ?? detail.messages[detail.messages.length - 1]!;
}

/**
 * The quote a reply carries, or the block a forward carries. Its header is
 * written in the language of the moment, date included; from then on it is
 * the draft's text and never changes.
 */
export function quoteFor(mode: Exclude<DraftMode, "new">, detail: ThreadDetail, mine?: Mine | string | readonly string[]): string {
  const last = answered(detail, mine);
  const text = last.bodyText ?? last.snippet;
  const date = fullDate(last.date);
  if (mode === "forward") return forwardQuote({ from: last.from, to: last.to, subject: last.subject, date: last.date, text }, WORDING);
  return `${t("compose.quote.attribution", { date, name: last.from.name || last.from.email })}\n${text.split("\n").map((l) => `> ${l}`).join("\n")}`;
}

/**
 * Who a reply goes to (auto: Terno filled them in), plans 27 and 29:
 * - the sender, or every Reply-To address that isn't mine (plan 27: a Reply-To naming only me leaves To empty);
 * - my own message (or one from my alias): its To again (a note to myself: to me);
 * - reply-all adds its To and Cc in Cc;
 * - never me (any identity), never twice (any case), never a Bcc; addresses repaired as other clients mangle them.
 */
export function autoRecipients(mode: Exclude<DraftMode, "new">, detail: ThreadDetail, mine: Mine | string | readonly string[]): { to: Address[]; cc: Address[] } {
  if (mode === "forward") return { to: [], cc: [] };
  const isMine = asMine(mine, detail);
  const last = answered(detail, isMine);
  const from = repairAddress(last.from);
  const others = (list: readonly Address[], split = true) => repairAddresses(list, { split }).filter((a) => !isMine(a.email));
  const own = last.isSent || isMine(from.email);
  let to = own ? others(last.to) : last.replyTo?.length ? others(last.replyTo, false) : [from];
  // answering myself with nobody else on it: to me, as written
  if (!to.length && own) to = repairAddresses(last.to).slice(0, 1);
  if (!to.length && own) to = [from];
  const taken = new Set(to.map((a) => a.email.toLowerCase()));
  const cc = mode === "replyAll" ? others([...last.to, ...last.cc]).filter((a) => !taken.has(a.email.toLowerCase())) : [];
  return { to, cc };
}

/**
 * Would Reply all reach someone Reply doesn't? Its To is Reply's, so that's anyone in its Cc. (Plan 173, Codex review: my
 * own message to two, or several Reply-To addresses, reach the same people either way, so Reply is all there is.)
 */
export function reachesSeveral(detail: ThreadDetail, mine: Mine | string | readonly string[]): boolean {
  if (detail.messages.length === 0) return false;
  return autoRecipients("replyAll", detail, mine).cc.length > 0;
}

/**
 * Plan 353: the people Reply all would put in Cc that this reply leaves out: on the message it answers, and not on the
 * draft yet in any field (typed in by hand counts). Never Reply's own To (taken out of To by hand, they stay out, Codex's
 * plan review). Nobody for anything but a Reply, or one whose message is gone from the conversation.
 */
export function replyAllAdds(d: Pick<DraftFields, "mode" | "toText" | "ccText" | "bccText" | "inReplyToMessageId">, detail: ThreadDetail, identities: readonly string[]): Address[] {
  if (d.mode !== "reply" || detail.messages.length === 0) return [];
  const source = d.inReplyToMessageId === null ? undefined : detail.messages.find((m) => m.id === d.inReplyToMessageId);
  if (d.inReplyToMessageId !== null && !source) return [];
  // my identities from the whole conversation (an alias seen only in a later message of mine), the people from its message
  const { cc } = autoRecipients("replyAll", source ? { ...detail, messages: [source] } : detail, identitiesIn(detail, identities));
  const on = new Set([d.toText, d.ccText, d.bccText].flatMap((text) => parseAddressList(text)).map((a) => a.email.toLowerCase()));
  return cc.filter((a) => !on.has(a.email.toLowerCase()));
}

/** The first names a reply goes to, for "Reply to Ana" ("Ana and Ben" with several): who autoRecipients puts in To. */
export function replyName(detail: ThreadDetail, mine: Mine | string | readonly string[]): string {
  return formatList(autoRecipients("reply", detail, mine).to.map((a) => (a.name || a.email).split(/\s+/)[0]!));
}

/** The composer's words for a forward (plan 116: the backend's forwards write the same, in a given locale). */
const WORDING: ForwardWording = { message: (key: "compose.quote.forwarded" | "compose.prefix.forward", params: Record<string, string>) => t(key, params as never), date: fullDate } as ForwardWording;

/** A prefix already on the subject ("RE:"): kept, never doubled (a forward's: core's forwardSubject). */
const REPLIED = /^re:/i;

/** A reply's or a forward's subject; the prefix Terno adds follows the language ("Re:", "Fwd:"). */
export function subjectFor(mode: DraftMode, subject: string): string {
  if (mode === "forward") return forwardSubject(subject, WORDING);
  if (mode === "new") return "";
  return REPLIED.test(subject) ? subject : t("compose.prefix.reply", { subject });
}

/** A fresh reply/forward draft for a conversation. */
/** `identities`: every account's address (plan 34: none of them is replied to); the draft's account's alone by default. */
/** `forwardRefs`: the original's files a forward carries (plan 60: those confirmed on this device); every stored part by default. */
export function replyFields(mode: Exclude<DraftMode, "new">, detail: ThreadDetail, account: Account, opts: { quoteInBody?: boolean; identities?: readonly string[]; forwardRefs?: readonly AttachmentRef[]; sourceId?: number } = {}): DraftFields {
  const mine = identitiesIn(detail, [...ownAddresses([account]), ...(opts.identities ?? [])]);
  const source = opts.sourceId === undefined ? undefined : detail.messages.find((message) => message.id === opts.sourceId);
  const sourceDetail = source ? { ...detail, messages: [source] } : detail;
  const { to, cc } = autoRecipients(mode, sourceDetail, mine);
  const quote = quoteFor(mode, sourceDetail, mine);
  const last = answered(sourceDetail, mine);
  const sendAs = replySender(account, mode === "forward" ? undefined : last);
  return {
    accountId: account.id,
    ...(sendAs && { sendAs }),
    threadId: detail.thread.id,
    mode,
    toText: formatAddressList(to),
    ccText: formatAddressList(cc),
    bccText: "",
    auto: { to: to.map((a) => a.email), cc: cc.map((a) => a.email), bcc: [] },
    subject: subjectFor(mode, detail.thread.subject),
    subjectEdited: false,
    // the floating composer shows the quote inside the text; the inline one keeps it apart
    bodyText: opts.quoteInBody ? `\n\n${quote}` : "",
    bodyHtml: "",
    attachments: mode === "forward" ? [...(opts.forwardRefs ?? storedRefs(last))] : [],
    quotedText: opts.quoteInBody ? "" : quote,
    includeQuote: !opts.quoteInBody,
    replyContext: mode === "forward" ? null : { subject: detail.thread.subject, sourceId: last.id, sourceAccountId: last.accountId, rfcMessageId: last.rfcMessageId, contextId: uuid() },
    inReplyToMessageId: mode === "forward" ? null : last.id,
    forwardOfMessageId: mode === "forward" ? last.id : null,
    forwardExcluded: mode === "forward" ? [] : null,
    uiState: "open",
  };
}

/**
 * Plan 446 §3.6 (plan 448: shared with the phone): a reply Ask writes goes to the one person it resolved. One whose email
 * sends replies elsewhere (Reply-To) or to more is the user's to look at first: who it goes to, else null.
 */
export function askAudienceMismatch(d: Pick<DraftFields, "toText" | "ccText">, person: { email: string } | undefined): string | null {
  const went = [...parseAddressList(d.toText), ...parseAddressList(d.ccText)];
  const meant = person?.email.toLowerCase();
  return went.length === 1 && went[0]!.email.toLowerCase() === meant ? null : formatAddressList(went) || "?";
}

export function newFields(accountId: number, account?: Account): DraftFields {
  const sendAs = account?.id === accountId ? replySender(account) : undefined;
  return { accountId, ...(sendAs && { sendAs }), threadId: null, mode: "new", toText: "", ccText: "", bccText: "", auto: { to: [], cc: [], bcc: [] }, subject: "", subjectEdited: false, bodyText: "", bodyHtml: "", quotedText: "", includeQuote: false, inReplyToMessageId: null, forwardOfMessageId: null, uiState: "open" };
}


/** Authored refs win; forwarding the same immutable asset never adds a duplicate part. */
export function mergeAttachmentRefs(current: readonly AttachmentRef[], incoming: readonly AttachmentRef[]): AttachmentRef[] {
  const refs = new Map<string, AttachmentRef>();
  for (const ref of [...current, ...incoming]) if (!refs.has(ref.assetId)) refs.set(ref.assetId, ref);
  return [...refs.values()];
}

/** The parts of a message whose bytes are on this device, as refs. */
export function storedRefs(m: MessageDetail): AttachmentRef[] {
  return m.attachments.filter((a) => a.assetId).map((a) => ({ assetId: a.assetId!, filename: a.filename, mime: a.mime, size: a.size, contentId: a.contentId ?? null }));
}

/** A forward's files belong to the original's account: another From can't carry them (`refs`: the files it would carry). */
export function forwardAccountMismatch(accountId: number, detail: ThreadDetail, identities: readonly string[] = [], refs?: readonly AttachmentRef[]): boolean {
  return accountId !== detail.thread.accountId && (refs ?? storedRefs(answered(detail, identities))).length > 0;
}

/**
 * A draft turned into another mode (r → a, a → f, …), keeping what the user
 * wrote: the body, every recipient they typed, and a subject they edited.
 * Only what Terno filled in (auto recipients, subject, quote, threading) is
 * recomputed for the new mode. `sourceId`: the message it now answers, when the
 * person chose one (plan 158); otherwise a reply stays on the one it answers.
 */
export function convertFields(d: DraftFields, mode: Exclude<DraftMode, "new">, detail: ThreadDetail, account: Account, identities: readonly string[] = [], forwardRefs?: readonly AttachmentRef[], sourceId?: number): DraftFields {
  if (mode === "forward" && forwardAccountMismatch(d.accountId, detail, identities, forwardRefs)) return d;
  const continuing = sourceId === undefined && mode !== "forward" && d.mode !== "forward" && d.mode !== "new" && d.inReplyToMessageId !== null;
  if (continuing && !detail.messages.some((message) => message.id === d.inReplyToMessageId)) return d;
  const source = sourceId ?? (continuing ? d.inReplyToMessageId! : undefined);
  const fresh = replyFields(mode, detail, account, { identities, forwardRefs, ...(source !== undefined ? { sourceId: source } : {}) });
  const attachments = mergeAttachmentRefs(d.attachments ?? [], mode === "forward" ? fresh.attachments ?? [] : []);
  if (!attachmentMessageBudget("", undefined, attachments)) return d;
  const lower = (e: string) => e.toLowerCase();
  // what the user typed, field by field (Terno's own entries in that field excluded)
  const typed = (text: string, auto: readonly string[]) => {
    const mine = new Set(auto.map(lower));
    return parseAddressList(text).filter((a) => !mine.has(lower(a.email)));
  };
  const typedTo = typed(d.toText, d.auto.to);
  const typedCc = typed(d.ccText, d.auto.cc);
  const typedBcc = typed(d.bccText, d.auto.bcc);
  // Terno's recipients for the new mode, minus anyone the user already put in any field
  const taken = new Set([...typedTo, ...typedCc, ...typedBcc].map((a) => lower(a.email)));
  const autoTo = parseAddressList(fresh.toText).filter((a) => !taken.has(lower(a.email)));
  for (const a of autoTo) taken.add(lower(a.email));
  const autoCc = parseAddressList(fresh.ccText).filter((a) => !taken.has(lower(a.email)));
  return {
    ...d,
    attachments,
    mode,
    toText: formatAddressList([...typedTo, ...autoTo]),
    ccText: formatAddressList([...typedCc, ...autoCc]),
    bccText: formatAddressList(typedBcc),
    auto: { to: autoTo.map((a) => a.email), cc: autoCc.map((a) => a.email), bcc: [] },
    subject: d.subjectEdited ? d.subject : continuing ? d.subject : fresh.subject,
    quotedText: fresh.quotedText,
    includeQuote: fresh.includeQuote,
    replyContext: sourceId === undefined && mode !== "forward" && d.mode !== "forward" && d.mode !== "new" ? d.replyContext : fresh.replyContext,
    inReplyToMessageId: sourceId === undefined && mode !== "forward" && d.mode !== "forward" && d.mode !== "new" ? d.inReplyToMessageId : fresh.inReplyToMessageId,
    forwardOfMessageId: fresh.forwardOfMessageId,
    forwardExcluded: mode !== "forward" ? null : d.mode === "forward" && d.forwardOfMessageId === fresh.forwardOfMessageId ? (d.forwardExcluded ?? []) : [],
    uiState: "open",
    // plan 210 (iteration 4): a hand-off is a forward's: turned into a reply, it hands nothing on (its Undo brings it back)
    ...(mode !== "forward" && { handoff: null }),
  };
}

