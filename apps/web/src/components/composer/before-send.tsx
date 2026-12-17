import { beforeSendFinding, mentionsAttachment, parseAddressList, quoteDismissal, quoteNewcomers, repliedSince, ATTACH_SCAN_LIMIT, type BeforeSendFinding, type DraftChecks } from "@terno/core";
import { t } from "@terno/i18n";
import { MessageSquareReply, Paperclip, TextQuoted } from "@terno/ui/icons";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ago } from "~/lib/ago";
import { useFilesOnTheirWay } from "~/lib/attachments";
import { ownAddresses, identitiesIn } from "~/lib/compose-fields";
import { draftCommands } from "~/lib/draft-commands";
import { removeQuotedText } from "~/lib/compose";
import { setDraftChecks, type LocalDraft } from "~/lib/drafts";
import { hideForDraft } from "~/lib/hide-for-draft";
import { useForwardFiles } from "~/lib/forward-files";
import { quoteHoldsHistory } from "@terno/client/quote";
import { sentFiles } from "~/lib/inline-images";
import { whoLabel } from "~/lib/people-label";
import { useRecipientTyping } from "~/lib/recipient-typing";
import { revealSummaryMessage } from "~/lib/summaries";
import { useApp } from "~/state/app";
import { loadThread, useThreads } from "~/state/threads";
import { unquotedText } from "./body-text";
import { controllerFor, useController } from "./controller";
import { OfferAction, OfferClose, OfferEnd } from "./offer-line";

/** a pause in typing before the text is read again for an attachment (as long as the draft's own save waits) */
const SCAN_PAUSE_MS = 800;
const MINUTE = 60_000;

/**
 * Plan 433: whether your own text says it sends a file. Read from the editor itself 800 ms after typing pauses (a save
 * in flight can hold the stored text back for seconds), the stored text when there's no editor; only while it has no file.
 */
function useMentionsAttachment(d: LocalDraft, asks: boolean): boolean {
  const c = useController(asks ? d.key : null);
  const text = d.bodyText;
  const stored = useMemo(() => asks && !c && mentionsAttachment(text), [asks, c, text]);
  const [live, setLive] = useState(false);
  useEffect(() => {
    if (!c) {
      setLive(false);
      return;
    }
    let timer: ReturnType<typeof setTimeout> | null = null;
    const look = () => {
      timer = null;
      setLive(mentionsAttachment(unquotedText(c.bodyText(ATTACH_SCAN_LIMIT))));
    };
    look();
    const off = c.subscribeDoc(() => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(look, SCAN_PAUSE_MS);
    });
    return () => {
      off();
      if (timer) clearTimeout(timer);
    };
  }, [c]);
  return c ? live : stored;
}

/**
 * What the line has to say for this draft, or null. `threadId`: the conversation it's shown with (the reader's, or the one
 * the pinned card came from; null for a new message). `reader`: that conversation is on screen, so a reply that came in can
 * be read there. `load`: the pinned card can outlive its conversation in the cache, so it asks for it (plan 353's rule).
 * `fileOffered`: plan 434's row offers the file you sent before, which answers a missing attachment, so the line says
 * nothing about one while it shows (rating round 2).
 */
export function useBeforeSend(d: LocalDraft, threadId: number | null, o: { reader?: boolean; load?: boolean; fileOffered?: boolean } = {}): BeforeSendFinding | null {
  const reply = d.mode === "reply" || d.mode === "replyAll";
  const id = reply ? threadId : null;
  const detail = useThreads((s) => (id === null ? undefined : s.details.get(id)));
  const accounts = useApp((s) => s.accounts);
  const busy = d.sending || !!d.recovery;
  useEffect(() => {
    if (o.load && id !== null && !busy) void loadThread(id).catch(() => {});
  }, [o.load, id, detail, busy]);
  const source = d.inReplyToMessageId;
  const checks = d.checks;
  // the conversation's and the recipients' work, again only when they change: never per keystroke in the text
  const mine = useMemo(() => (detail ? identitiesIn(detail, ownAddresses(accounts)) : null), [detail, accounts]);
  const replied = useMemo(() => (o.reader && detail && mine ? repliedSince(detail, source, mine, checks?.replied) : null), [o.reader, detail, mine, source, checks?.replied]);
  const quoted = reply && d.includeQuote && d.quotedText !== "";
  // the entry still being typed isn't anyone yet (plan 209's rule): "bob@" says nothing until it's committed
  const typing = useRecipientTyping((s) => s[d.key]);
  const committed = (field: "to" | "cc" | "bcc", text: string) => (typing?.[field] && typing[field].value === text ? typing[field].rest : text);
  const toText = committed("to", d.toText), ccText = committed("cc", d.ccText), bccText = committed("bcc", d.bccText);
  const quote = useMemo(() => {
    const message = quoted && detail && mine && source !== null ? detail.messages.find((m) => m.id === source) : undefined;
    if (!message) return null;
    return quoteNewcomers([toText, ccText, bccText].flatMap(parseAddressList), message, mine!, checks?.quote);
  }, [quoted, detail, mine, source, toText, ccText, bccText, checks?.quote]);
  // what a send carries: not a signature's pictures (emptyMessage's rule), nor an image taken out of the text (kept for Undo)
  const files = sentFiles(d.attachments ?? [], d.bodyHtml).length > 0;
  const coming = useFilesOnTheirWay(d.key);
  const joining = useForwardFiles((s) => s[d.key]?.status === "fetching");
  const asks = !busy && !checks?.attachment && !files && !coming && !joining && !o.fileOffered;
  const attachment = useMentionsAttachment(d, asks) && asks;
  if (busy) return null;
  return beforeSendFinding({ replied, quote, attachment });
}

/**
 * The line's words at `now` (passed in, never read here: a compiled render reuses what its inputs didn't change).
 * `history`: the quote holds more than the message it answers ("the earlier messages"; one alone: "the earlier message").
 */
function words(f: BeforeSendFinding, now: number, history: boolean): string {
  switch (f.kind) {
    case "replied": return t("beforeSend.replied", { who: whoLabel(f.people), when: ago(f.newest, now), count: f.people.length });
    case "quote": return t(history ? "beforeSend.quote" : "beforeSend.quoteOne", { who: whoLabel(f.people), count: f.people.length });
    case "attachment": return t("beforeSend.attachment");
  }
}

/** The time the line is said at: while a reply under an hour old is named it moves on once a minute; nothing runs otherwise. */
function useMinuteClock(since: number | null): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (since === null || Date.now() - since > 60 * MINUTE) return;
    // a reply named now: from now (no render at all while nothing is named)
    setNow(Date.now());
    const timer = setInterval(() => {
      setNow(Date.now());
      if (Date.now() - since > 60 * MINUTE) clearInterval(timer);
    }, MINUTE);
    return () => clearInterval(timer);
  }, [since]);
  return now;
}

/**
 * plan 433 (the owner's pick A1): the kind's glyph, quiet: the words say it, so it's hidden from assistive tech. Quoted
 * history is a bar beside lines, as a quote is drawn (rating round 2: the quote marks read as "66")
 */
const KIND_ICON = { replied: MessageSquareReply, quote: TextQuoted, attachment: Paperclip } as const;
function KindIcon({ kind }: { kind: BeforeSendFinding["kind"] }) {
  const Icon = KIND_ICON[kind];
  return <Icon data-kind-icon={kind} className="size-[1.15em]" />;
}

/** What a × keeps: this finding, so it doesn't come back (another reply, another new person still would). */
const dismissal = (f: BeforeSendFinding): DraftChecks =>
  f.kind === "replied" ? { replied: f.messageIds } : f.kind === "quote" ? { quote: quoteDismissal(f) } : { attachment: true };

/**
 * Plan 433: one quiet line above Send when something is almost certainly wrong: what, and one fix. It blocks nothing;
 * Undo send stays the net. Every action leaves the caret in the text where it was.
 */
export function BeforeSend({ d, threadId, reader, load, fileOffered }: { d: LocalDraft; threadId: number | null; reader?: boolean; load?: boolean; fileOffered?: boolean }) {
  const finding = useBeforeSend(d, threadId, { reader, load, fileOffered });
  const quotedText = d.quotedText;
  const history = useMemo(() => finding?.kind === "quote" && quoteHoldsHistory(quotedText), [finding?.kind, quotedText]);
  const now = useMinuteClock(finding?.kind === "replied" ? finding.newest : null);
  // said once as it shows, or when it comes to name something else: never per keystroke, nor as its minutes move (a
  // finding is the same object until what it found changes; the attachment's words never change)
  const said = useMemo(() => (finding ? words(finding, Date.now(), history) : ""), [finding, history]);
  const backToText = () => controllerFor(d.key)?.focus("keep");
  // a line that goes while one of its buttons has focus (a file came, the reply was read elsewhere) hands it to the text:
  // its ref lets go before it leaves the page, while focus is still inside
  const key = d.key;
  const handBack = useCallback((el: HTMLDivElement | null) => {
    if (!el) return;
    return () => {
      if (el.contains(document.activeElement)) controllerFor(key)?.focus("keep");
    };
  }, [key]);
  const fix = () => {
    if (!finding) return;
    if (finding.kind === "replied") {
      backToText();
      // they're together after the message answered, open (unread): the reader goes to the first, and they're seen
      revealSummaryMessage(finding.messageIds[0]!);
      setDraftChecks(d.key, { replied: finding.messageIds });
    } else if (finding.kind === "quote") {
      removeQuotedText(d.key);
      backToText();
    } else {
      // the caret first: the picker gives focus back to the text, a file or not
      backToText();
      draftCommands(d.key)?.attach();
    }
  };
  // never silent (rating round 2): a snack says it's hidden, with an Undo that brings just this line back
  const dismiss = () => {
    if (!finding) return;
    hideForDraft(d.key, dismissal(finding), { done: t("beforeSend.hidden"), undo: t("beforeSend.undoHide") });
    backToText();
  };
  return (
    <>
      <span aria-live="polite" className="sr-only" data-testid="before-send-said">
        {said}
      </span>
      {finding && (
        <div ref={handBack} role="note" data-testid="before-send" data-kind={finding.kind} className="px-3.5 pt-1.5 text-xs text-muted-foreground">
          {/* the glyph on "Show quoted text"'s chevron column (its -ml-1 and gap-1), so the words start on the toggle's
              words: one column above Send. Its box is the text's line, so a line that wraps keeps it on the first */}
          <span className="-ml-1 flex min-w-0 items-start gap-1">
            <span aria-hidden data-testid="before-send-icon" className="flex h-[1lh] w-3.5 shrink-0 items-center justify-center">
              <KindIcon kind={finding.kind} />
            </span>
            {/* inline, spaced like "Quoted text removed · Add it back" above it; the action and its × right after the
                words, as on the file's row (rating round 2) */}
            <span className="min-w-0 flex-1">
              <span data-testid="before-send-text">{words(finding, now, history)}</span>{" "}
              <OfferEnd
                action={
                  <OfferAction data-testid="before-send-fix" onClick={fix}>
                    {finding.kind === "replied" ? t("beforeSend.read") : finding.kind === "quote" ? t("compose.quote.remove") : t("beforeSend.attach")}
                  </OfferAction>
                }
                close={<OfferClose label={t("beforeSend.dismiss")} data-testid="before-send-dismiss" onClick={dismiss} />}
              />
            </span>
          </span>
        </div>
      )}
    </>
  );
}
