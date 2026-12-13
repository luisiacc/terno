import { askedFileText, parseAddressList, pickSentFile, readFileAsk, type AttachmentRef, type FileAsk, type MessageDetail, type SentFileChoice, type SentFilePart, type SentFiles, type ThreadDetail } from "@terno/core";
import { t } from "@terno/i18n";
import { useEffect, useMemo } from "react";
import { create } from "zustand";
import { withoutTrailingQuote } from "@terno/reader/quote-html";
import { client } from "~/rpc/connection";
import { useThreads } from "~/state/threads";
import { attachStoredFiles } from "./attachments";
import { setDraftChecks, type LocalDraft } from "./drafts";

/**
 * Plan 434: "Can you send me the proposal again?" A reply to it offers the one file the user sent the asker, as one
 * line in the composer. The ask is read once per opened reply (and again only when the source's text changes, never per
 * keystroke); the files are one backend look, made only when there's an ask, kept for that draft.
 */

/** How many messages from other conversations one look brings (the replied-in conversation's always come). */
export const SENT_FILES_LIMIT = 50;
/** drafts whose look is kept: the replies opened lately */
const KEPT = 16;

type Look = { status: "loading" } | { status: "done"; sent: SentFiles[] };

interface OfferState {
  /** per look key (draft, account, source): what the backend answered */
  looks: Record<string, Look>;
}

export const useSentFileOffers = create<OfferState>(() => ({ looks: {} }));

const lookKey = (draftKey: string, accountId: number, source: number) => `${draftKey}|${accountId}|${source}`;

/** the newest `KEPT` entries, `key` made the newest */
function keep<T>(map: Record<string, T>, key: string, value: T): Record<string, T> {
  const next = { ...map };
  delete next[key];
  next[key] = value;
  const keys = Object.keys(next);
  for (const old of keys.slice(0, Math.max(0, keys.length - KEPT))) delete next[old];
  return next;
}

function look(draftKey: string, accountId: number, source: number, threadId: number): void {
  const key = lookKey(draftKey, accountId, source);
  if (useSentFileOffers.getState().looks[key]) return;
  useSentFileOffers.setState((s) => ({ looks: keep(s.looks, key, { status: "loading" }) }));
  // a look that fails offers nothing (a suggestion, never an error) and isn't kept: the reply's next opening looks again
  void client.call("attachments.sentFiles", { accountId, replyTo: source, threadId, limit: SENT_FILES_LIMIT }).then(
    ({ sent }) => useSentFileOffers.setState((s) => (s.looks[key] ? { looks: { ...s.looks, [key]: { status: "done", sent } } } : s)),
    () => useSentFileOffers.setState((s) => {
      if (!s.looks[key]) return s;
      const looks = { ...s.looks };
      delete looks[key];
      return { looks };
    }),
  );
}

/** One message's files read again (after its bytes were asked of the mail server), kept for the look it came from. */
async function readAgain(draftKey: string, accountId: number, offer: SentFileOffer): Promise<SentFiles | undefined> {
  const { sent } = await client.call("attachments.sentFiles", { accountId, replyTo: offer.source, threadId: offer.threadId, only: offer.choice.message.messageId, limit: 1 }).catch(() => ({ sent: [] as SentFiles[] }));
  const fresh = sent[0];
  if (!fresh) return undefined;
  const key = lookKey(draftKey, accountId, offer.source);
  useSentFileOffers.setState((s) => {
    const was = s.looks[key];
    if (was?.status !== "done") return s;
    return { looks: { ...s.looks, [key]: { status: "done", sent: was.sent.map((m) => (m.messageId === fresh.messageId ? fresh : m)) } } };
  });
  return fresh;
}

/**
 * The ask in what the asker wrote, or null. A text made from HTML has its quoted history flattened in (a blockquote
 * reads as the asker's words), so an ask found there is read again from the HTML without its trailing history, the
 * way the reader folds it (Codex code review). The HTML is parsed only when the text asks.
 */
export function readAsk(text: string | null, html: string | null): FileAsk | null {
  if (text === null) return null;
  const ask = readFileAsk(askedFileText(text));
  if (!ask || !html) return ask;
  const own = withoutTrailingQuote(html);
  return own === null ? ask : readFileAsk(askedFileText(htmlLines(own)));
}

/** An HTML fragment's text, a line per block (sentences don't run into each other). */
function htmlLines(html: string): string {
  const { body } = new DOMParser().parseFromString(`<!doctype html><body>${html}`, "text/html");
  for (const el of body.querySelectorAll("br, p, div, li, tr, h1, h2, h3, h4, h5, h6, blockquote, pre")) el.after("\n");
  return body.textContent ?? "";
}

/** Whether the message a reply answers can ask for a file: someone else's, not Spam, Trash or a list's. */
function canAsk(detail: ThreadDetail, source: MessageDetail): boolean {
  return !source.isSent && !source.isSpam && !source.isTrash && !detail.thread.inSpam && !detail.thread.inTrash && !source.listId && !source.isDraft;
}

/** Everyone the draft goes to, folded. */
export function draftRecipients(d: Pick<LocalDraft, "toText" | "ccText" | "bccText">): string[] {
  return [...new Set([d.toText, d.ccText, d.bccText].flatMap((text) => parseAddressList(text).map((a) => a.email.trim().toLowerCase())).filter(Boolean))];
}

/** The file may go only to people who had it: everyone on the draft was a recipient of the message that carried it. */
export const reachesOnlyThoseWhoHadIt = (d: Pick<LocalDraft, "toText" | "ccText" | "bccText">, choice: SentFileChoice): boolean => {
  const to = draftRecipients(d);
  return to.length > 0 && to.every((a) => choice.message.recipients.includes(a));
};

const sameFile = (a: Pick<AttachmentRef, "filename" | "size" | "assetId">, f: SentFilePart) => (!!f.assetId && a.assetId === f.assetId) || (a.filename === f.filename && a.size === f.size);

export interface SentFileOffer {
  choice: SentFileChoice;
  /** the asker, as the line names them: their first name, else their address */
  name: string;
  /** the message the reply answers */
  source: number;
  threadId: number;
}

/**
 * The line's offer for a reply open in the reader (`threadId`: the conversation shown), or null. Nothing is asked of the
 * backend unless the source asks for a file; the recipients, the files on the draft and a dismissal are read as they
 * change.
 */
export function useSentFileOffer(d: LocalDraft | undefined, threadId: number | null, shown = true): SentFileOffer | null {
  // an open reply only: a collapsed one, or one under review (recovery), starts nothing (Codex code review)
  const replying = shown && !!d && d.uiState === "open" && (d.mode === "reply" || d.mode === "replyAll") && !d.sending && !d.recovery && d.inReplyToMessageId != null;
  const detail = useThreads((s) => (replying && threadId !== null ? s.details.get(threadId) : undefined));
  const sourceId = replying ? d!.inReplyToMessageId! : null;
  const source = detail?.messages.find((m) => m.id === sourceId);
  // the body's own text: a preview flattens quoted history into what looks like a new ask (Codex code review)
  const asking = !!source && !!detail && canAsk(detail, source);
  const text = asking ? source.bodyText : null, html = asking ? source.bodyHtml ?? null : null;
  // read again only when the source's own words change (a body arriving after its headers)
  const ask = useMemo(() => readAsk(text, html), [text, html]);
  const draftKey = d?.key ?? null, accountId = d?.accountId ?? null, asked = source?.id ?? null;
  const key = draftKey !== null && accountId !== null && asked !== null ? lookKey(draftKey, accountId, asked) : null;
  const found = useSentFileOffers((s) => (key ? s.looks[key] : undefined));
  // the owner: × keeps it away for this draft, kept with the draft (plan 433's checks), so a restart doesn't bring it back
  const dismissed = asked !== null && !!d?.checks?.sentFile?.includes(asked);
  const wanted = !!ask;
  // one look per draft, account and source: typing starts nothing
  useEffect(() => {
    if (wanted && draftKey !== null && accountId !== null && asked !== null && threadId !== null) look(draftKey, accountId, asked, threadId);
  }, [wanted, draftKey, accountId, asked, threadId]);
  const attachments = d?.attachments;
  const choice = useMemo(() => {
    if (!ask || found?.status !== "done" || threadId === null) return null;
    return pickSentFile(ask, found.sent, threadId, { has: (f) => (attachments ?? []).some((a) => sameFile(a, f)) });
  }, [ask, found, threadId, attachments]);
  const to = d?.toText ?? "", cc = d?.ccText ?? "", bcc = d?.bccText ?? "";
  const allowed = useMemo(() => !!choice && reachesOnlyThoseWhoHadIt({ toText: to, ccText: cc, bccText: bcc }, choice), [choice, to, cc, bcc]);
  if (!choice || !allowed || dismissed || !source || threadId === null) return null;
  const name = (source.from.name || "").trim().split(/\s+/)[0] || source.from.email;
  return { choice, name, source: source.id, threadId };
}

/** × : saved with the draft for the message whose ask it answered (false: the draft can't change now, e.g. sending) */
export function dismissSentFile(draftKey: string, source: number): boolean {
  return setDraftChecks(draftKey, { sentFile: [source] });
}

/** The same part found again after its message's files were read again (row ids change): by what it is, and its place among twins. */
export function findPartAgain(parts: readonly SentFilePart[], before: readonly SentFilePart[], part: SentFilePart): SentFilePart | undefined {
  const twin = (a: SentFilePart) => a.filename === part.filename && a.mime === part.mime && a.size === part.size && (a.contentId ?? null) === (part.contentId ?? null);
  const place = before.filter(twin).indexOf(before.find((a) => a.id === part.id) ?? part);
  return parts.filter(twin)[Math.max(0, place)];
}

/**
 * Attach: the file joins the draft as an attached file does. Bytes not on this device yet are asked of the user's own
 * mail server first (the message's capture again), and the part read again. True when it joined.
 */
export function attachSentFile(draftKey: string, offer: SentFileOffer): Promise<boolean> {
  const { choice } = offer;
  return attachStoredFiles(
    draftKey,
    async (draft) => {
      let part: SentFilePart | undefined = choice.file;
      if (!part.assetId) {
        await client.call("attachments.retry", { accountId: draft.accountId, messageId: choice.message.messageId }).catch(() => {});
        const fresh = await readAgain(draftKey, draft.accountId, offer);
        part = findPartAgain(fresh?.files ?? [], choice.message.files, choice.file);
        if (!part?.assetId) throw new Error(t("compose.sentFile.fetchFailed", { name: choice.file.filename }));
      }
      const assetId = part.assetId;
      // what the device keeps is still this file (as forward checks its original's)
      const info = await client.call("attachments.info", { accountId: draft.accountId, assetId }).catch(() => null);
      if (!info || info.filename !== part.filename || info.mime !== part.mime || info.size !== part.size || (info.contentId ?? null) !== (part.contentId ?? null)) throw new Error(t("attachments.unavailable"));
      return [{ assetId, filename: part.filename, mime: part.mime, size: part.size, contentId: part.contentId ?? null }];
    },
    // still a reply to the same message, to people who all had the file
    (live) => (live.mode === "reply" || live.mode === "replyAll") && live.inReplyToMessageId === offer.source && reachesOnlyThoseWhoHadIt(live, choice),
  );
}

/**
 * After the name was clicked on a file not on this device (its bytes asked of the mail server): the message's files read
 * again, so the next click opens what came.
 */
export async function refreshSentFile(draftKey: string, accountId: number, offer: SentFileOffer): Promise<void> {
  if (!offer.choice.file.assetId) await readAgain(draftKey, accountId, offer);
}

/** Tests: everything forgotten. */
export function resetSentFileOffers(): void {
  useSentFileOffers.setState({ looks: {} }, true);
}
