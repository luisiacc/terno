import { askedFileText, fileAskCandidates, pickSentFile, readFileAsk, type AiErrorKind, type AttachmentRef, type FileAsk, type MessageDetail, type SentFileChoice, type SentFilePart, type SentFiles, type ThreadDetail } from "@terno/core";
import { t } from "@terno/i18n";
import { useEffect, useMemo } from "react";
import { create } from "zustand";
import { ATTRIBUTION_WORD, HEADER_RULE, QUOTES, removeFrom, SIGNATURE, stripTrailingQuote, withoutTrailingQuote } from "@terno/reader/quote-html";
import { client } from "~/rpc/connection";
import { useApp } from "~/state/app";
import { useThreads } from "~/state/threads";
import { fileAskOffered } from "./ai";
import { attachStoredFiles } from "./attachments";
import { type LocalDraft } from "./drafts";
import { hideForDraft } from "./hide-for-draft";

/**
 * Plan 434: "Can you send me the proposal again?" A reply to it offers the one file the user sent the asker, as one
 * line in the composer. The ask is read once per opened reply (and again only when the source's text changes, never per
 * keystroke); the files are one backend look, made only when there's an ask, kept for that draft. Who the reply goes to
 * doesn't decide it (the owner, after the UI rating): adding someone keeps the offer, and attaching it warns no one.
 *
 * Plan 434's revision (the owner): where AI is offered for the draft's account, a small model reads the ask instead
 * (JEV under Pro), in any language: the look runs for every reply that can ask, and when it found files, one `ai.fileAsk`
 * with what the asker wrote and those files, kept with the look. No answer (the model unreachable) falls back to the rules.
 */

/** How many messages from other conversations one look brings (the replied-in conversation's always come). */
export const SENT_FILES_LIMIT = 50;
/** drafts whose look is kept: the replies opened lately */
const KEPT = 16;

/** The model's pick: the message, and the part as it was (found again by what it is after the message's files are read again). */
interface AiPick {
  messageId: number;
  part: SentFilePart;
  parts: readonly SentFilePart[];
}

/**
 * What the model said, for the text it read (a body arriving later asks again). `failed`: it couldn't answer (out of
 * reach, busy, paused, AI off meanwhile): the rules read the ask instead.
 */
type AiVerdict = { status: "loading"; text: string; token: number } | { status: "done"; text: string; pick: AiPick | null } | { status: "failed"; text: string };

/** `gen`: which look this is, so an answer for a look evicted and made again is never kept (Codex critique 7) */
type Look = { status: "loading"; gen: number } | { status: "done"; gen: number; sent: SentFiles[]; ai?: AiVerdict };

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

let gens = 0;

function look(draftKey: string, accountId: number, source: number, threadId: number): void {
  const key = lookKey(draftKey, accountId, source);
  if (useSentFileOffers.getState().looks[key]) return;
  const gen = ++gens;
  useSentFileOffers.setState((s) => ({ looks: keep(s.looks, key, { status: "loading", gen }) }));
  // a look that fails offers nothing (a suggestion, never an error) and isn't kept: the reply's next opening looks again
  void client.call("attachments.sentFiles", { accountId, replyTo: source, threadId, limit: SENT_FILES_LIMIT }).then(
    ({ sent }) => useSentFileOffers.setState((s) => (s.looks[key]?.gen === gen ? { looks: { ...s.looks, [key]: { status: "done", gen, sent } } } : s)),
    () => useSentFileOffers.setState((s) => {
      if (s.looks[key]?.gen !== gen) return s;
      const looks = { ...s.looks };
      delete looks[key];
      return { looks };
    }),
  );
}

/**
 * The model couldn't answer (no verdict on the ask itself): the rules read it instead. A call stopped (a key or the
 * provider changed, a setting moved) never gave one either (Codex code review, round 3).
 */
const NO_ANSWER: ReadonlySet<AiErrorKind | undefined> = new Set<AiErrorKind | undefined>(["rate_limited", "unavailable", "timeout", "blocked", "auth", "not_configured", "paused", "cancelled", undefined]);

let tokens = 0;

/**
 * Sets the look's verdict, only on the look that asked; an answer only on the call still awaited (`token`), so a late
 * answer for words since replaced never overwrites the newer one (Codex code review 6).
 */
function setVerdict(key: string, gen: number, ai: AiVerdict, token?: number): void {
  useSentFileOffers.setState((s) => {
    const was = s.looks[key];
    if (was?.status !== "done" || was.gen !== gen) return s;
    if (token !== undefined && (was.ai?.status !== "loading" || was.ai.token !== token)) return s;
    return { looks: { ...s.looks, [key]: { ...was, ai } } };
  });
}

/**
 * One `ai.fileAsk` for a look that found files: what the asker wrote and the files the model may choose among, by id.
 * Its "none", or an answer that isn't one, offers nothing; no answer at all lets the rules read the ask.
 */
function askModel(key: string, accountId: number, source: { id: number; date: number }, threadId: number, text: string): void {
  const found = useSentFileOffers.getState().looks[key];
  if (found?.status !== "done" || (found.ai && found.ai.text === text)) return;
  const { gen } = found;
  // what was sent after they wrote can't be what they ask for (Codex code review 10)
  const choices = fileAskCandidates(found.sent, threadId, { before: source.date });
  if (!choices.length) return;
  const token = ++tokens;
  setVerdict(key, gen, { status: "loading", text, token });
  const files = choices.map((c) => ({ messageId: c.message.messageId, partId: c.file.id }));
  void client.call("ai.fileAsk", { accountId, replyTo: source.id, threadId, asked: source.date, text, files }).then(
    ({ index }) => {
      const c = index === null ? undefined : choices[index];
      setVerdict(key, gen, { status: "done", text, pick: c ? { messageId: c.message.messageId, part: c.file, parts: c.message.files } : null }, token);
    },
    (error: unknown) => {
      const kind = (error as { details?: { aiErrorKind?: AiErrorKind } } | null)?.details?.aiErrorKind;
      setVerdict(key, gen, NO_ANSWER.has(kind) ? { status: "failed", text } : { status: "done", text, pick: null }, token);
    },
  );
}

/** The model's pick in the look as it is now: its message, and its part found again (row ids change on capture: Codex critique 8). */
function pickedNow(sent: readonly SentFiles[], pick: AiPick): SentFileChoice | null {
  const message = sent.find((m) => m.messageId === pick.messageId);
  const file = message && findPartAgain(message.files, pick.parts, pick.part);
  return message && file ? { message, file } : null;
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
    return { looks: { ...s.looks, [key]: { ...was, sent: was.sent.map((m) => (m.messageId === fresh.messageId ? fresh : m)) } } };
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

/** what the model never reads of an HTML message: what isn't text, and text hidden by markup */
const UNSEEN = "head, style, script, template, [hidden], [aria-hidden=true]";
/** text hidden by its style, as preheaders are (Codex code review 7, and round 2) */
function hiddenByStyle(el: HTMLElement): boolean {
  const s = el.style;
  const zero = (v: string) => /^0(?:\.0*)?(?:px|em|rem|%)?$/.test(v.trim());
  return s.display === "none" || s.visibility === "hidden" || zero(s.opacity) || zero(s.fontSize) || ((zero(s.maxHeight) || zero(s.height)) && s.overflow === "hidden");
}
/** Outlook's history starts here: it and all that follows it go, a bare forward's too (the reader keeps that whole) */
const OUTLOOK_HISTORY = "#appendonsend, #divRplyFwdMsg";

/**
 * What the asker wrote, for the model: their own words without the history they quote or their signature, at most 4,000
 * characters; null when there's nothing. Text is cut as the rules cut it. HTML (an HTML-only message included: Codex code
 * review 8) is folded as the reader folds it, in the same parse, then harder (Codex critique 5, code review 2 and 7):
 * hidden text out, every quote block out with the line that introduces it ("On Friday, Ana wrote:"), so a reply written
 * between quotes keeps its words, and Outlook's history from its divider on. An introducing line left with no quote
 * under it is where the text stops, as it is for the rules: what follows is history nothing marked (round 2).
 */
export function askerText(text: string | null, html: string | null): string | null {
  let own: string;
  if (html) {
    const { body } = new DOMParser().parseFromString(`<!doctype html><body>${html}`, "text/html");
    stripTrailingQuote(body);
    for (const el of body.querySelectorAll(UNSEEN)) el.remove();
    for (const el of body.querySelectorAll<HTMLElement>("[style]")) if (el.isConnected && hiddenByStyle(el)) el.remove();
    for (const el of body.querySelectorAll(QUOTES)) if (el.isConnected) withItsIntroduction(el).forEach((n) => n.remove());
    for (const el of body.querySelectorAll(SIGNATURE)) el.remove();
    const divider = body.querySelector(OUTLOOK_HISTORY);
    if (divider) removeFrom(divider, body);
    for (const el of body.querySelectorAll(BLOCKS)) el.after("\n");
    own = body.textContent ?? "";
  } else if (text !== null) own = text;
  else return null;
  const words = askedFileText(untilHistory(own)).trim().slice(0, 4000);
  return words || null;
}

const BLOCKS = "br, p, div, li, tr, h1, h2, h3, h4, h5, h6, blockquote, pre";
/** "On Friday, Ana <ana@…> wrote:" on a line of its own; "As Ana wrote: send it" is the asker's */
const isAttribution = (line: string) => line.trim().endsWith(":") && line.length <= 400 && ATTRIBUTION_WORD.test(line);

const BLOCK = new Set(["P", "DIV", "LI", "TR", "TABLE", "UL", "OL", "H1", "H2", "H3", "H4", "H5", "H6", "BLOCKQUOTE", "PRE"]);
const blank = (n: Node) => (n.nodeType === 3 && !n.textContent!.trim()) || n.nodeName === "BR";

/** The nodes of the last line before `end` among its siblings (back to a break or a block), going into a block that ends there. */
function lineBefore(end: ChildNode | null): ChildNode[] {
  let n = end;
  while (n && blank(n)) n = n.previousSibling;
  if (n && BLOCK.has(n.nodeName)) return n.lastChild ? lineBefore(n.lastChild) : [];
  const line: ChildNode[] = [];
  for (; n && n.nodeName !== "BR" && !BLOCK.has(n.nodeName); n = n.previousSibling) line.unshift(n);
  return line;
}

/**
 * A quote, and the line just above it that introduces it: only that line, though it shares a block with the ask
 * ("Could you resend the deck?<br>On Tuesday, Ana wrote:", Codex code review, round 3).
 */
function withItsIntroduction(quote: Element): ChildNode[] {
  const line = lineBefore(quote.previousSibling);
  const text = line.map((n) => n.textContent).join("").replace(/\s+/g, " ");
  return line.length && isAttribution(text) ? [quote, ...line] : [quote];
}

/**
 * Where history nothing marked starts, the words stop: a header rule in any language the reader knows ("-----Messaggio
 * originale-----"), or an introducing line with no `>` under it ("Em ter., Ana escreveu:"). Codex code review, round 3.
 */
function untilHistory(text: string): string {
  const lines = text.split("\n");
  const end = lines.findIndex((line, i) => {
    if (HEADER_RULE.test(line.trim())) return true;
    if (!isAttribution(line)) return false;
    const next = lines.slice(i + 1).find((l) => l.trim());
    return !next?.trim().startsWith(">");
  });
  return end < 0 ? text : lines.slice(0, end).join("\n");
}

/** An HTML fragment's text, a line per block (sentences don't run into each other). */
function htmlLines(html: string): string {
  const { body } = new DOMParser().parseFromString(`<!doctype html><body>${html}`, "text/html");
  for (const el of body.querySelectorAll(BLOCKS)) el.after("\n");
  return body.textContent ?? "";
}

/** Whether the message a reply answers can ask for a file: someone else's, not Spam, Trash or a list's. */
function canAsk(detail: ThreadDetail, source: MessageDetail): boolean {
  return !source.isSent && !source.isSpam && !source.isTrash && !detail.thread.inSpam && !detail.thread.inTrash && !source.listId && !source.isDraft;
}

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
 * backend unless the source asks for a file; the files on the draft and a dismissal are read as they change.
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
  const draftKey = d?.key ?? null, accountId = d?.accountId ?? null, asked = source?.id ?? null;
  const key = draftKey !== null && accountId !== null && asked !== null ? lookKey(draftKey, accountId, asked) : null;
  const found = useSentFileOffers((s) => (key ? s.looks[key] : undefined));
  // the owner: × keeps it away for this draft, kept with the draft (plan 433's checks), so a restart doesn't bring it back
  const dismissed = asked !== null && !!d?.checks?.sentFile?.includes(asked);
  // plan 434's revision: where AI may run for this account, a model reads the ask (in any language), so every reply that
  // can ask looks; elsewhere only an ask the rules read. A dismissed source starts nothing (Codex critique 11)
  const offered = useApp((s) => asking && fileAskOffered(s, accountId));
  // the rules' reading, only where they decide: AI not offered, or the model gave no answer (Codex code review: no parse
  // the model's path doesn't need); read again only when the source's own words change (a body arriving after its headers)
  const rulesRead = !offered || (found?.status === "done" && found.ai?.status === "failed");
  const ask = useMemo(() => (rulesRead ? readAsk(text, html) : null), [rulesRead, text, html]);
  const wanted = !dismissed && (offered ? text !== null || html !== null : !!ask);
  // one look per draft, account and source: typing starts nothing
  useEffect(() => {
    if (wanted && draftKey !== null && accountId !== null && asked !== null && threadId !== null) look(draftKey, accountId, asked, threadId);
  }, [wanted, draftKey, accountId, asked, threadId]);
  // the asker's own words for the model, read once the look found files (the HTML is parsed only then)
  const hasFiles = found?.status === "done" && found.sent.length > 0;
  const lookGen = found?.status === "done" ? found.gen : null;
  // nothing of a source put away (×) goes to a model, though AI is turned on after it (Codex code review 5)
  const words = useMemo(() => (offered && hasFiles && !dismissed ? askerText(text, html) : null), [offered, hasFiles, dismissed, text, html]);
  const date = source?.date ?? null;
  // one model call per look and text: a rerender, a keystroke or the reply reopened reuses it
  useEffect(() => {
    if (words !== null && key !== null && accountId !== null && asked !== null && date !== null && threadId !== null) askModel(key, accountId, { id: asked, date }, threadId, words);
  }, [words, key, accountId, asked, date, threadId, lookGen]);
  const attachments = d?.attachments;
  const choice = useMemo(() => {
    if (found?.status !== "done" || threadId === null) return null;
    const has = (f: SentFilePart) => (attachments ?? []).some((a) => sameFile(a, f));
    const verdict = offered ? found.ai : undefined;
    // the model's word, for the text it read; the rules only when it couldn't answer, or AI isn't offered. Nothing of
    // their own left once the quote is out: nothing asked
    // a failure for words since replaced isn't this text's (Codex code review 6)
    if (offered && !(verdict?.status === "failed" && verdict.text === words)) {
      if (words === null || verdict?.status !== "done" || verdict.text !== words || !verdict.pick) return null;
      const picked = pickedNow(found.sent, verdict.pick);
      return picked && !has(picked.file) ? picked : null;
    }
    // what was sent after they wrote can't be what they ask for, for the rules too (Codex code review, round 2)
    const before = date === null ? found.sent : found.sent.filter((m) => m.date <= date);
    return ask ? pickSentFile(ask, before, threadId, { has }) : null;
  }, [ask, found, threadId, attachments, offered, words, date]);
  // the owner: someone added to the reply ("Add Bob to Cc") doesn't make it go ("it should not disappear"; "no warn")
  if (!choice || dismissed || !source || threadId === null) return null;
  const name = (source.from.name || "").trim().split(/\s+/)[0] || source.from.email;
  return { choice, name, source: source.id, threadId };
}

/**
 * × : saved with the draft for the message whose ask it answered (the owner: kept per draft), said in a snack with an Undo
 * that brings the row back (rating round 2). False: the draft can't change now, e.g. sending.
 */
export function dismissSentFile(draftKey: string, offer: Pick<SentFileOffer, "source" | "choice">): boolean {
  const name = offer.choice.file.filename;
  return hideForDraft(draftKey, { sentFile: [offer.source] }, { done: t("compose.sentFile.hidden", { name }), undo: t("compose.sentFile.undoHide", { name }) });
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
    // still a reply to the same message (whoever it goes to now: the owner, after the UI rating)
    (live) => (live.mode === "reply" || live.mode === "replyAll") && live.inReplyToMessageId === offer.source,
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
