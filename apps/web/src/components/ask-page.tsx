import { DictateField, DictateProblem } from "./dictate-button";
import { dropDictation, useDictation, useDictationHint } from "~/lib/dictation";
import { ASK_QUESTION_MAX, answerSentences, answerWithoutCitations, cleanAnswer, sameNamePeople, type AiErrorKind, type AskConversationSummary, type AskPlanQuery, type AskSourceRef, type AskSourceView, type AskTaskHandoff, type AskTurn } from "@terno/core";
import type { AiSettings } from "@terno/core/rpc";
import { t } from "@terno/i18n";
import { choiceLead, choiceRows, stepText, trailText, type AskTrailItem } from "@terno/client/ask-task-words";
import { Button } from "@terno/ui/components/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@terno/ui/components/collapsible";
import { CloseButton } from "@terno/ui/components/close-button";
import { IconButton } from "@terno/ui/components/icon-button";
import { Kbd } from "@terno/ui/components/kbd";
import { CommandDescription, CommandEmpty, CommandGroup, CommandHints, CommandInput, CommandItem, CommandList, CommandShortcut } from "@terno/ui/components/command";
import { Spinner } from "@terno/ui/components/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@terno/ui/components/tooltip";
import { Check, ChevronLeft, Clock, ExternalLink, Info, Mail, Pin, Plus, RefreshCw, Search, AiMark, Undo2 } from "@terno/ui/icons";
import { useCommandState } from "cmdk";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { askReady, routeOf } from "~/lib/ai";
import { closePeek, showSource, usePeek, type Peek } from "~/lib/ask-peek";
import { openLink } from "~/lib/open-link";
import { Marked } from "~/components/match-mark";
import { answerBlocks, boldParts, citationRuns, linkParts, unlinkedClaims } from "~/lib/ask-citations";
import { cn } from "@terno/ui/lib/utils";
import { imeKey } from "~/lib/ime-escape";
import { DefaultAction } from "~/calendar/default-action";
import { defaultCommand } from "~/calendar/default-command";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@terno/ui/components/dialog";
import { useDefaultReview, answerChoice, askConfigChanged, askPlace, askQuestion, atTurnLimit, openReady, deleteConversation, loadAskHistory, newQuestion, openConversation, openSource, keepAskPlace, restoreConversation, returning, searchOlder, startOver, stopAsking, useAsk, useVisited } from "~/lib/ask";
import { pinAnswer, unpinAnswer } from "~/lib/pinned-ask";
import { usePinnedAsk } from "~/lib/pinned-ask-state";
import { calendarDay, listDate, messageDate } from "~/lib/format";
import { getLocale } from "@terno/i18n";
import { boundaryDay } from "~/lib/when";
import { askFrom, chooseAskRow, handBackKeysNow, NEW_QUESTION_KEYS, paletteBack, paletteKeys, setPalettePage, usePalettePage } from "~/lib/palette-open";
import { isMac } from "~/lib/select";
import { chordLabel, keyLabel } from "@terno/ui/components/shortcut";
import { useApp } from "~/state/app";
import { AccountMark } from "@terno/ui/components/category-dot";
import { openSettings } from "~/lib/settings-place";
import { AiCopyButton } from "~/components/ai-provenance";
import { AiErrorNotice, aiErrorCopy, errorTarget, type AiErrorCopy } from "~/components/ai-error";


const stopKeys = (e: KeyboardEvent) => {
  // a control's own Enter and Space stay out of the list's: cmdk selects the active row whichever control has focus (revision 12)
  if (e.key === "Enter" || e.key === " ") e.stopPropagation();
};

/** the source row cmdk has chosen (↑↓ in the follow-up box walk them): its message, so its citation lights with it */
function useChosenSource(): number | null {
  const value = useCommandState((state) => state.value);
  const [kind, id] = (value ?? "").split("\u0000");
  return kind === "source" && id ? Number(id) : null;
}

/** a source said in a line: who and when, for a citation's tooltip */
const sourceLine = (source: AskSourceRef) => t("ask.source.from", { from: source.fromName || source.fromEmail, date: listDate(source.date) });

/**
 * "…renews on 1 March.¹": a citation is a small numbered marker, a button to that source, bound to the word before it
 * and the punctuation after it (plan 161: no line starts with "."). Plan 161, pass 3: the button's own box is 24 × 24
 * (a rater's ruler measures the element), the number pill drawn inside; its block margins take back what the line would
 * grow by, and its inline ones what would push the pill off its word and the "." after it (an `after:` layer over the
 * same box takes the pointer where it reaches past the line, which Chromium doesn't hit-test). Its number is full ink on
 * the field's wash; hover or focus names the source, the source row chosen with ↑↓ lights its number here, and a click
 * shows the message in Ask (`ask-peek.ts`).
 */
export function AnswerText({ conversationId, views: own, ...answer }: Omit<AnswerProps, "views" | "visited"> & {
  /** plan 165: whose sources these are, for what's been read */
  conversationId: number | null;
  /** the pinned answer's own copy of where its sources were, under what Ask knows now */
  views?: Readonly<Record<number, AskSourceView>>;
}) {
  const live = useAsk((s) => s.sources);
  const views = own ? { ...own, ...live } : live;
  return <AnswerTextView {...answer} views={views} conversationId={conversationId} />;
}

interface AnswerProps {
  text: string;
  sources: readonly AskSourceRef[];
  queries: readonly AskPlanQuery[];
  chosen?: number | null;
  /** unlinked claims are marked (never in a stopped answer) */
  unlinked?: boolean;
  /** plan 499: the web links found in its mail (`checks.links`), the only ones drawn as links */
  links?: readonly string[];
  /** plan 165: what a citation does (the pinned answer opens the reader); else it shows the message in Ask */
  open?: (source: AskSourceRef, n: number) => void;
  /** where each source is now (a gone one's citation is its number alone) */
  views: Readonly<Record<number, AskSourceView>>;
  /**
   * The sources already read (plan 297: the setup step's sample answer, which reads no store). Without it each citation
   * reads its own from Ask, by `conversationId`, so a source read draws its citation again and nothing else.
   */
  visited?: ReadonlySet<number>;
  conversationId?: number | null;
}

/** An answer from props alone (`AnswerText` reads where its sources are from Ask); given `visited`, its citations read nothing either. */
export function AnswerTextView({ text, sources, queries, chosen = null, unlinked = false, links, open, views, visited, conversationId = null }: AnswerProps) {
  // plan 162 (after ai162-r05, Codex review): a citation's preview stays inside Ask's dialog, at either edge (plan 165:
  // or the pinned answer's card)
  const [panel, setPanel] = useState<Element | null>(null);
  const answerRef = useCallback((el: HTMLElement | null) => setPanel(el?.closest("[role=dialog], [data-testid=pinned-ask]") ?? null), []);
  const marker = (n: number, key: number) => {
    const source = sources[n - 1];
    if (!source || views[source.messageId]?.state === "gone") return <span key={key}>[{n}]</span>;
    const cite = { source, n, lit: chosen === source.messageId, panel, onOpen: () => (open ? open(source, n) : void showSource(source, n, queries)) };
    return visited ? <CitationView key={key} {...cite} visited={visited.has(source.messageId)} /> : <Citation key={key} {...cite} conversationId={conversationId} />;
  };
  // plan 162 (after ai162-r03): a claim with no citation is marked where it is. After ai162-r05: in the ink, as every
  // claim, followed by a mark that says it in words, "no source", where a citation would be (grey alone asked the reader
  // to compare shades, and grey means secondary everywhere else: six reports; an underline read as a link: five)
  const sentences = (part: string) =>
    answerSentences(part).map((sentence, k) => {
      const runs = boldParts(sentence.text.trimEnd()).map((b, j) => (b.bold ? <strong key={j} className="font-semibold"><Runs text={b.text} marker={marker} links={links} /></strong> : <Runs key={j} text={b.text} marker={marker} links={links} />));
      const space = sentence.text.slice(sentence.text.trimEnd().length);
      return sentence.claim && !sentence.linked && unlinked ? (
        <span key={k}>
          <span data-testid="ask-unlinked">{runs}</span>
          <span className="whitespace-nowrap">
            {"\u00a0"}
            <span data-testid="ask-unlinked-mark" title={t("ask.unlinked.tip")} className="inline-flex h-[1.4em] items-center rounded-[0.4em] border border-dashed border-border px-[0.4em] align-[0.05em] text-xs leading-none text-muted-foreground">{t("ask.unlinked.mark")}</span>
          </span>
          {space}
        </span>
      ) : (
        <span key={k}>{runs}{space}</span>
      );
    });
  // after ai162-r04: the model's "- " and "1. " lines are a list (they showed as raw hyphens); a blank line a paragraph
  return (
    <div ref={answerRef} className="space-y-2 break-words text-sm leading-relaxed" data-testid="ask-answer">
      {answerBlocks(cleanAnswer(text)).map((b, i) =>
        b.kind === "p" ? (
          <p key={i} className="whitespace-pre-wrap">{sentences(b.text)}</p>
        ) : (
          <List key={i} kind={b.kind}>
            {b.items.map((item, j) => <li key={j} className="ps-0.5" data-testid="ask-answer-item">{sentences(item)}</li>)}
          </List>
        ),
      )}
    </div>
  );
}

interface CiteProps {
  source: AskSourceRef;
  n: number;
  lit: boolean;
  /** what its preview keeps inside */
  panel: Element | null;
  onOpen: () => void;
}

/** A live citation: whether its source has been read, from Ask. */
function Citation({ conversationId, ...cite }: CiteProps & { conversationId: number | null }) {
  return <CitationView {...cite} visited={useVisited(conversationId, cite.source.messageId)} />;
}

/** One citation: the number on its word, a button to its source; a source already read says so to screen readers (plan 165). */
export function CitationView({ source, n, lit, visited, panel, onOpen }: CiteProps & { visited: boolean }) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            data-testid="ask-citation"
            data-lit={lit || undefined}
            data-visited={visited || undefined}
            onKeyDown={stopKeys}
            onClick={onOpen}
            className="group/cite relative z-[1] -my-1 ms-px -me-1 inline-flex size-6 items-center justify-center rounded-md align-[0.05em] outline-none after:absolute after:inset-0 focus-visible:ring-2 focus-visible:ring-ring"
            aria-label={t(visited ? "ask.citationVisited" : "ask.citation", { n, subject: source.subject })}
          />
        }
      >
        <span aria-hidden className={cn(CITE_PILL, "transition-colors duration-fast", lit ? "bg-primary/15" : "bg-field group-hover/cite:bg-muted")}>{n}</span>
      </TooltipTrigger>
      {/* plan 162 (after ai162-r05): below its mark, from its start, inside the panel (above, it covered the question
          and spilled past the panel's edge) */}
      <TooltipContent side="bottom" align="start" collisionBoundary={panel ?? undefined} collisionPadding={12} data-testid="ask-citation-preview">
        <span className="block font-medium">{source.subject || t("common.noSubject")}</span>
        <span className="block">{sourceLine(source)}</span>
      </TooltipContent>
    </Tooltip>
  );
}

function List({ kind, children }: { kind: "ul" | "ol"; children: ReactNode }) {
  const cls = "space-y-1 ps-5 marker:text-muted-foreground";
  return kind === "ol" ? <ol className={cn(cls, "list-decimal")} data-testid="ask-answer-list">{children}</ol> : <ul className={cn(cls, "list-disc")} data-testid="ask-answer-list">{children}</ul>;
}

/** An answer's words with their citations bound to the word before them (`citationRuns`); `marker` draws a citation. */
function Runs({ text, marker, links }: { text: string; marker: (n: number, key: number) => ReactNode; links: readonly string[] | undefined }) {
  return citationRuns(text).map((run, i) =>
    "text" in run ? (
      <span key={i}><Linked text={run.text} links={links} /></span>
    ) : (
      <span key={i} className="whitespace-nowrap" data-testid="ask-cited">
        <Linked text={run.lead} links={links} />
        {run.cites.map((n, j) => marker(n, j))}
        {run.trail}
      </span>
    ),
  );
}

/** Plan 499: an answer's words, its web links as the reader draws them (a long one wraps, its citation still bound to its end). */
function Linked({ text, links }: { text: string; links: readonly string[] | undefined }) {
  return linkParts(text, links).map(({ text: part, href }, i) =>
    href ? (
      <a key={i} href={href} data-testid="ask-link" className="rounded-sm whitespace-normal wrap-anywhere text-link underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring" onKeyDown={stopKeys} onClick={(e) => (e.preventDefault(), openLink(href))}>
        {part}
      </a>
    ) : (
      part
    ),
  );
}

/** a citation's number as a mark: the button's pill, and while the answer streams the mark alone (its source comes at the end) */
const CITE_PILL = "inline-grid h-[1.5em] min-w-[1.5em] place-items-center rounded-[0.4em] px-[0.3em] text-2xs leading-none font-semibold text-foreground tabular";
const streamingMark = (n: number, key: number) => (
  <span key={key} aria-hidden data-testid="ask-streaming-cite" className="relative -my-1 ms-px -me-1 inline-flex size-6 items-center justify-center align-[0.05em]">
    <span className={cn(CITE_PILL, "bg-field")}>{n}</span>
  </span>
);

/** Plan 162 (after ai162-r03): marked inline and said once, only when the answer holds a claim no source backs (a stop says Stopped). Moved to @terno/client (plan 380). */
export { unlinkedClaims };

/**
 * Plan 162 (after ai162-r03): one first name for several people among the sources, said from their senders. After
 * ai162-r04: said before the answer, where it decides how the answer reads (it came after the merged answer).
 */
export function SameName({ turn }: { turn: AskTurn }) {
  const people = sameNamePeople(turn.sources, turn.question, turn.answer ?? "");
  if (!people.length) return null;
  const list = new Intl.ListFormat(getLocale(), { type: "conjunction" });
  return (
    <div className="space-y-0.5 text-xs text-foreground" data-testid="ask-same-names">
      {people.map((p) => (
        <p key={p.name} data-testid="ask-same-name">{t("ask.sameName", { name: p.name, count: p.people.length, people: list.format(p.people) })}</p>
      ))}
    </div>
  );
}

export function Checks({ turn }: { turn: AskTurn }) {
  const { unsupported } = turn.checks;
  if (!unsupported.length) return null;
  return (
    <div className="space-y-0.5 text-xs text-muted-foreground" data-testid="ask-checks">
      {unsupported.map((value) => (
        <p key={value} data-testid="ask-check-unsupported" className="text-destructive-ink">{t("ask.check.unsupported", { value })}</p>
      ))}
    </div>
  );
}

/** A source asked for once, now in Spam or Trash: said where the citation is, since a row may be further down, or absent. */
export function Armed({ sources }: { sources: readonly AskSourceRef[] }) {
  const armed = useAsk((s) => s.armedSource);
  const view = useAsk((s) => (s.armedSource === null ? undefined : s.sources[s.armedSource]));
  if (armed === null || !sources.some((source) => source.messageId === armed)) return null;
  return <p className="text-xs text-muted-foreground" data-testid="ask-source-armed">{t(view?.state === "spam" ? "ask.source.spam" : "ask.source.trash")}. {t("ask.source.pressAgain")}</p>;
}

/** One question and what came of it. */
function Turn({ turn, last, repeated }: { turn: AskTurn; last: boolean; repeated: boolean }) {
  const running = useAsk((s) => s.running !== null);
  const chosen = useChosenSource();
  if (!turn.answer && !last) return null;
  return (
    <section className="space-y-1.5" data-testid="ask-turn" data-status={turn.status}>
      {/* the header already says it, as does the turn before it when older mail answered again */}
      {/* plan 161, pass 2: a follow-up reads as a question, as the header's does, not as a caption */}
      <h3 className={repeated ? "sr-only" : "text-sm font-medium"} data-testid="ask-question">{turn.question}</h3>
      {turn.answer && <SameName turn={turn} />}
      {turn.answer ? <AnswerText text={turn.answer} sources={turn.sources} queries={turn.queries} chosen={last ? chosen : null} unlinked={unlinkedClaims(turn)} links={turn.checks.links} conversationId={turn.conversationId} /> : null}
      <Armed sources={turn.sources} />
      {turn.status === "stopped" && <p className="text-xs text-muted-foreground" data-testid="ask-stopped">{t("ask.stopped")}</p>}
      <Checks turn={turn} />
      {turn.answer && (
        // plan 161, pass 2: buttons that look like buttons, their edge on the answer's
        <div className="flex items-center gap-1 pt-0.5 text-xs text-muted-foreground" data-testid="ask-turn-actions">
          {/* plan 161, pass 3: the one Copy every AI surface has. Plan 162: quiet, at the row's 28 px, the first glyph on the
              answer's edge, as the summary's */}
          <AiCopyButton className="-ms-2" text={() => answerWithoutCitations(turn.answer ?? "")} failed={t("ask.copyFailed")} testId="ask-copy" onKeyDown={stopKeys} />
          {last && !running && (
            // it asks the same question once more; the new answer comes under this one
            <Button variant="ghost" size="sm" className="px-2 text-muted-foreground hover:text-foreground" data-testid="ask-again" onKeyDown={stopKeys} onClick={() => askQuestion(turn.question)}><RefreshCw aria-hidden /> {t("ask.again")}</Button>
          )}
        </div>
      )}
      {last && turn.answer && <Scope />}
      {/* plan 161, pass 2: what an earlier turn cited stays under it (the last turn's are the palette's rows, once nothing
          is being answered under it) */}
      {(!last || running) && turn.sources.length > 0 && <TurnSources sources={turn.sources} queries={turn.queries} />}
    </section>
  );
}

/** Plan 143: what a command came to, in history: the sentence, what it meant, what happened, and doing it again from scratch. */
function CommandTurn({ turn, last }: { turn: AskTurn; last: boolean }) {
  const running = useAsk((s) => s.running !== null);
  return (
    <section className="space-y-1.5" data-testid="ask-turn" data-kind="command">
      <h3 className="text-xs font-medium text-muted-foreground" data-testid="ask-question">{turn.question}</h3>
      <p className="whitespace-pre-wrap break-words text-sm leading-relaxed" data-testid="ask-command-outcome">{turn.answer}</p>
      {last && !running && <Button variant="link-secondary" size="xs" data-testid="ask-run-again" onKeyDown={stopKeys} onClick={() => askQuestion(turn.question)}>{t("action.runAgain")}</Button>}
    </section>
  );
}

function CommandNotice({ echo = true }: { /** plan 162: not under the field that holds the same words */ echo?: boolean }) {
  const notice = useAsk((s) => s.notice);
  if (!notice) return null;
  return (
    <section className="space-y-1" data-testid="ask-command-notice">
      <h3 className={echo ? "text-xs font-medium text-muted-foreground" : "sr-only"} data-testid="ask-question">{notice.question}</h3>
      {notice.task ? (
        // a task's: marked as an outcome, not an answer; a decline says where the request is to change (ask446-r03; r04 put
        // it in the header with Return asking again, which read as a loop and a static title: ask446-r05)
        <>
          <p className="flex gap-2 text-sm font-medium" data-testid="ask-task-notice">
            <Info className="mt-[0.2em] size-[1.15em] shrink-0 text-muted-foreground" /> <span>{notice.text}</span>
          </p>
          {notice.edit && <p className="ps-[calc(1.15em+0.5rem)] text-sm text-muted-foreground" data-testid="ask-declined-edit">{t("ask.task.declinedEdit")}</p>}
        </>
      ) : (
        <p className="text-sm">{notice.text}</p>
      )}
    </section>
  );
}

/** The notice above the empty page's rows: inside the list, whose own 6 px make it the field's 18 px line (ask446-r01). */
function PaddedNotice() {
  const notice = useAsk((s) => s.notice);
  if (!notice) return null;
  return (
    <div className="px-3 py-2">
      <CommandNotice echo={false} />
    </div>
  );
}

/** Older mail, on a click, when nothing here answers: the main action. An answer has it quietly, in its scope line. */
function Older() {
  const offer = useAsk((s) => s.older);
  const last = useAsk((s) => s.turns.at(-1));
  const found = useAsk((s) => s.olderFound);
  const running = useAsk((s) => s.running !== null);
  const enabled = useApp((s) => s.settings?.ask?.enabled !== false);
  if (!enabled) return null;
  if (found === 0) return <p className="text-sm text-muted-foreground" data-testid="ask-older-nothing">{t("ask.older.nothing")}</p>;
  if (running || !last) return null;
  const main = last.status === "not_found" || last.status === "partial";
  if (!main) return null;
  if (offer.kind === "none") return last.status === "not_found" ? <p className="text-sm text-muted-foreground" data-testid="ask-not-found">{t("ask.notFound")}</p> : null;
  const lead = last.status === "not_found" && <p className="text-sm text-muted-foreground" data-testid="ask-not-found">{"since" in offer && offer.since ? t("ask.notFoundSince", { date: listDate(offer.since) }) : t("ask.notFound")}</p>;
  if (offer.kind === "downloading") return <div className="space-y-1">{lead}<p className="text-xs text-muted-foreground" data-testid="ask-older-downloading">{t("ask.older.downloading")}</p></div>;
  if (offer.kind === "offline") return <div className="space-y-1">{lead}<p className="text-xs text-muted-foreground" data-testid="ask-older-offline">{t("ask.older.offline")}</p></div>;
  return (
    <div className="space-y-1.5">
      {lead}
      <OlderButton />
    </div>
  );
}

/**
 * Plan 161: under an answer, how far back it looked, and the way past that, on one line: what Search older mail adds is
 * said by what it's next to.
 */
export function Scope() {
  const offer = useAsk((s) => s.older);
  const last = useAsk((s) => s.turns.at(-1));
  const found = useAsk((s) => s.olderFound);
  const running = useAsk((s) => s.running !== null);
  const enabled = useApp((s) => s.settings?.ask?.enabled !== false);
  if (!enabled || running || !last || last.status === "not_found" || last.status === "partial" || found === 0) return null;
  // still downloading: what it looked through isn't settled yet, and older mail waits for it
  if (offer.kind === "downloading") return <p className="text-xs text-muted-foreground" data-testid="ask-older-downloading">{t("ask.older.downloading")}</p>;
  const since = "since" in offer && offer.since ? offer.since : null;
  if (offer.kind === "none" || !since) return null;
  return (
    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground" data-testid="ask-scope">
      <span>{t("ask.scope", { date: boundaryDay(since) })}</span>
      {/* plan 161, pass 3: after an answer, the way past it is a quiet link in the scope's line, below the answer and its sources in weight */}
      {offer.kind === "offline" ? <span data-testid="ask-older-offline">{t("ask.older.offline")}</span> : (
        <OlderButton />
      )}
    </p>
  );
}

/**
 * Plan 161, pass 2: older mail when nothing here answers. Plan 162 (after ai162-r01): one control wherever it shows, a quiet
 * button with its glyph (it was bold text under an answer and an outlined button under a miss).
 */
function OlderButton() {
  return (
    <Button variant="ghost" size="xs" className="-ms-1.5 font-medium text-muted-foreground hover:text-foreground" data-testid="ask-older" onKeyDown={stopKeys} onClick={searchOlder}>
      <Search /> {t("ask.older.servers")}
    </Button>
  );
}

/** IMAP's search may miss other cases and accents, and a deadline may have left folders out. */
function OlderLimit() {
  const partial = useAsk((s) => s.olderPartial);
  return partial ? <p className="text-xs text-muted-foreground" data-testid="ask-older-partial">{t("ask.older.partial")}</p> : null;
}

function streamingText(text: string) {
  return text.split(/(\[\d+\])/).map((part, j) => (/^\[\d+\]$/.test(part) ? streamingMark(Number(part.slice(1, -1)), j) : part));
}

/** Plan 446: a task's step in the app's words (plan 448: shared with the phone) */
export { stepText };

/**
 * Plan 446 §5: a task's question back, in the request's frame: the header holds the request, this its one line (its
 * options are the rows under it, ↑↓ and Return; where an address can be typed, the field under them takes it). The
 * request is said here too only under earlier turns, as a follow-up's question heads its answer (ask446-r01: it was drawn
 * three ways across a task's states).
 */
function TaskChoice({ echo }: { echo: boolean }) {
  const held = useAsk((s) => s.choice);
  if (!held) return null;
  const { choice } = held;
  // the words only: its options are rows of the page's list (ChoiceOptions), where a listbox's children must be options
  return (
    <section className="space-y-1.5" data-testid="ask-choice" data-kind={choice.kind}>
      <h3 className={echo ? "text-sm font-medium" : "sr-only"} data-testid="ask-question">{held.question}</h3>
      <Trail done={held.done} />
      <p className="text-sm font-medium" data-testid="ask-choice-lead">{choiceLead(choice)}</p>
    </section>
  );
}

/** Plan 446: a task's trail: its steps done and what was chosen on the way, ticked, so each step builds on the last. */
function Trail({ done }: { done: readonly AskTrailItem[] | undefined }) {
  return done?.map((d, i) => (
    <p key={i} className="flex items-center gap-2 text-sm text-muted-foreground" data-testid={"picked" in d ? "ask-picked" : "ask-step-done"}>
      <Check className="size-3.5 shrink-0" /> <span className="truncate">{trailText(d)}</span>
    </p>
  ));
}

/**
 * Plan 446 (ask446-r04): Return's key on the row it takes, at its end, only while chosen: which row Return takes isn't
 * left to the selection's fill alone. Its slot keeps cmdk's check mark away.
 */
function ReturnMark() {
  return (
    <span aria-hidden data-slot="command-hint" className="hidden shrink-0 group-data-[selected=true]/command-item:inline-flex">
      <Kbd>{keyLabel("enter")}</Kbd>
    </span>
  );
}

/** Plan 446 (ask446-r03): the rows the box's words leave (plan 448: shared with the phone) */
export { choiceRows };

/** An email's day and time, as a message's header says it: "Today, 1:42 PM", "Oct 20, 9:03 AM" (ask446-r03: a time alone). */
function emailWhen(ms: number): string {
  const day = calendarDay(ms);
  return "day" in day && day.day === "today" ? `${t("date.today")}, ${messageDate(ms)}` : messageDate(ms);
}

/** When an account last wrote to them, as a day */
function wroteDay(ms: number): string {
  const day = calendarDay(ms);
  return "day" in day ? t(day.day === "today" ? "date.today" : "date.yesterday").toLowerCase() : day.date;
}

/**
 * A task's choice, as rows of the list Ask shows: ↑↓ and Return pick, like a source. A person's address beside the name;
 * an account wears its mark and says when it last wrote to them (the likeliest first: the row Return takes says why); an
 * email takes two lines, as the list's rows do: its subject and day, then who wrote and its opening words (ask446-r03).
 */
function ChoiceOptions({ typed }: { typed: string }) {
  const choice = useAsk((s) => s.choice?.choice);
  const accounts = useApp((s) => s.accounts);
  if (!choice) return null;
  const { options, address, ask } = choiceRows(choice, typed);
  const twins = new Set(choice.options.filter((o, i) => choice.options.findIndex((x) => x.title === o.title) !== i).map((o) => o.title));
  return (
    <CommandGroup forceMount value="ask-choice">
      {address && (
        <CommandItem forceMount value={"choice\u0000address"} data-testid="ask-choice-address" onSelect={() => answerChoice({ email: address })}>
          <Mail />
          <span className="min-w-0 flex-1 truncate">{t("ask.task.choice.useAddress", { email: address })}</span>
          <ReturnMark />
        </CommandItem>
      )}
      {options.map((o) => {
        const account = o.accountId === undefined ? undefined : accounts.find((a) => a.id === o.accountId);
        if (o.at !== undefined) {
          return (
            <CommandItem key={o.id} forceMount value={`choice\u0000${o.id}`} data-testid="ask-choice-option" className="h-auto flex-col items-stretch gap-0.5 py-1.5" onSelect={() => answerChoice({ optionId: o.id })}>
              <span className="flex min-w-0 items-baseline gap-3">
                <span className="min-w-0 flex-1 truncate">{o.title}</span>
                {/* the slot hides the row's check mark, which took a line of its own under the two */}
                <span data-slot="command-hint" className="shrink-0 text-xs font-normal text-muted-foreground tabular">{emailWhen(o.at)}</span>
                <ReturnMark />
              </span>
              <span className="truncate text-xs font-normal text-muted-foreground">
                {[o.detail, o.snippet].filter(Boolean).join(" · ")}
              </span>
            </CommandItem>
          );
        }
        return (
          <CommandItem key={o.id} forceMount value={`choice\u0000${o.id}`} data-testid="ask-choice-option" onSelect={() => answerChoice({ optionId: o.id })}>
            {/* the diamond in an icon's box, so the names start where a glyph's row's label does */}
            {account && (
              <span aria-hidden className="flex size-[1.15em] shrink-0 items-center justify-center">
                <AccountMark color={account.color} />
              </span>
            )}
            {/* accounts' names a column, so their addresses line up; two people of one name: the address is what tells
                them apart, so it's in the name's ink (ask446-r04) */}
            <span className="flex min-w-0 flex-1 items-baseline gap-2">
              <span className={cn("shrink-0 truncate", account ? "w-32" : "max-w-[60%]")}>{o.title}</span>
              {o.detail !== o.title && <span className={cn("min-w-0 truncate", twins.has(o.title) ? "text-foreground" : "font-normal text-muted-foreground")}>{o.detail}</span>}
            </span>
            {o.wrote !== undefined && <CommandDescription className="shrink-0">{t("ask.task.choice.wrote", { day: wroteDay(o.wrote) })}</CommandDescription>}
            <ReturnMark />
          </CommandItem>
        );
      })}
      {ask !== null && choice.allowEmail && choice.options.length > 0 && (
        <p className="px-3 py-1.5 text-sm text-muted-foreground" data-testid="ask-choice-none">{t("ask.task.choice.noMatchAddress")}</p>
      )}
      {ask !== null && (
        <CommandItem forceMount value={"choice\u0000ask"} data-testid="ask-choice-ask" onSelect={() => askQuestion(ask)}>
          <AiMark />
          <span className="min-w-0 flex-1 truncate">{t("ask.task.choice.askInstead", { words: ask })}</span>
          <ReturnMark />
        </CommandItem>
      )}
    </CommandGroup>
  );
}

const readyName = (handoff: AskTaskHandoff) => (handoff.to[0] ? handoff.to[0].name || handoff.to[0].email : "");

/** Plan 446 §5: what came ready while Ask was closed, said in the request's frame, its row under it. */
function ReadyLead({ echo }: { echo: boolean }) {
  const ready = useAsk((s) => s.readyDraft);
  if (!ready) return null;
  return (
    <section className="space-y-1.5" data-testid="ask-ready">
      <h3 className={echo ? "text-sm font-medium" : "sr-only"}>{ready.question}</h3>
      <p className="text-sm font-medium">{"handoff" in ready ? t("ask.task.readyDraft", { name: readyName(ready.handoff) }) : t("ask.task.readyRemind")}</p>
    </section>
  );
}

/** Plan 446 §5: a draft that came ready while Ask was closed waits here; it never opens on its own. */
function ReadyDraft() {
  const ready = useAsk((s) => s.readyDraft);
  if (!ready) return null;
  const to = "handoff" in ready ? ready.handoff.to[0] : undefined;
  return (
    <CommandGroup forceMount value="ask-ready-draft">
      <CommandItem forceMount value="ask-open-draft" data-testid="ask-open-draft" onSelect={() => openReady(ready)}>
        {"handoff" in ready ? <Mail /> : <Clock />}
        <span className="min-w-0 flex-1 truncate">{"handoff" in ready ? t("ask.task.openDraft", { name: readyName(ready.handoff) }) : t("ask.task.pickReminder")}</span>
        {to?.name && <CommandDescription className="shrink-0">{to.email}</CommandDescription>}
        <ReturnMark />
      </CommandItem>
    </CommandGroup>
  );
}

export function Running({ ref, titled = true }: { ref?: React.Ref<HTMLElement>; /** plan 270: the header says this question (not words typed over it) */ titled?: boolean }) {
  const running = useAsk((s) => s.running);
  // plan 162 (after ai162-r05): a follow-up's question heads its answer from the start, as it will once done (the header
  // holds only the first's place alone)
  const alone = useAsk((s) => s.turns.length === 0) && titled;
  if (!running) return null;
  const { older, searchingOlder, text, chunks, question, reading, step, done } = running;
  const settled = chunks[0]?.offset ?? text.length;
  // plan 369: a long reading says how much it reads (after the servers' fetch, when there was one); plan 446: a task, its step
  const looking = step ? stepText(step) : reading !== undefined ? t("ask.reading", { count: reading }) : searchingOlder ? (older ? t("ask.older.progress", { done: older.done, total: older.total }) : t("ask.older.looking")) : t("ask.looking");
  return (
    <section ref={ref} className="space-y-1.5" data-testid="ask-running">
      <h3 className={alone ? "sr-only" : "text-sm font-medium"} data-testid="ask-question">{question}</h3>
      {/* plan 446 (ask446-r02): a task's steps done stay, ticked, above the one underway, with what the user chose on the
          way (r03), as its questions back show them (r04) */}
      {!text && <Trail done={done} />}
      {/* one Stop, the same element throughout (ask446-r02: a step's arrival swapped it, so a focused Stop lost focus and
          Return stopped nothing): beside what it's looking for, under the words once they come */}
      <div className={text ? "space-y-1.5" : "flex min-h-7 items-center gap-3"}>
        {text ? (
          // plan 162 (after ai162-r03): its citations as the marks they'll be, never "[1]" until the end
          <p className="whitespace-pre-wrap break-words text-sm leading-relaxed" data-testid="ask-streaming">
            <span>{streamingText(text.slice(0, settled))}</span>
            {chunks.map((chunk) => (
              <span key={chunk.offset} data-testid="ask-chunk" className="stream-piece">
                {streamingText(chunk.text)}
              </span>
            ))}
          </p>
        ) : (
          <p className={cn("flex min-w-0 flex-1 items-center gap-2 text-sm", step ? "text-foreground" : "text-muted-foreground")} data-testid="ask-looking">
            <Spinner className="size-3.5 shrink-0" /> <span className="truncate">{looking}</span>
          </p>
        )}
        {/* its key on it: the keys' line doesn't say Stop again (ask446-r03: two Stops) */}
        <Button variant={text ? "link-secondary" : "ghost"} size="xs" className={text ? undefined : "-me-2 shrink-0 text-muted-foreground hover:text-foreground"} data-testid="ask-stop" onKeyDown={stopKeys} onClick={() => stopAsking()}>
          {t("ask.stop")} <Kbd aria-hidden>{keyLabel("escape")}</Kbd>
        </Button>
      </div>
    </section>
  );
}

/** Plan 162: Ask's failure in the one AI error's words, from the task's own provider, its catalog key kept (Codex review). */
export function askErrorCopy(error: { message: string; kind: AiErrorKind | undefined; key?: string | undefined }, ai: AiSettings | null | undefined): AiErrorCopy {
  return aiErrorCopy({ message: error.message, kind: error.kind, key: error.key }, ai ? errorTarget(routeOf("ask", ai).provider, ai) : null);
}

function Failure() {
  const error = useAsk((s) => s.error);
  const ai = useApp((s) => s.settings?.ai);
  if (!error) return null;
  // plan 162: the one AI error every surface has (ai-error.tsx): plain words, never an address, Try again and AI settings
  const copy = askErrorCopy(error, ai);
  return (
    <section data-testid="ask-error">
      <AiErrorNotice
        copy={copy}
        textTestId="ask-error-text"
        actions={
          <>
            <Button size="sm" variant="outline" data-testid="ask-retry" onKeyDown={stopKeys} onClick={() => askQuestion(error.question)}>{t("ask.tryAgain")}</Button>
            {copy.settings && (
              <Button size="sm" variant="ghost" className="text-muted-foreground hover:text-foreground" data-testid="ask-error-settings" onKeyDown={stopKeys} onClick={() => openSettings("ai")}>{t("ai.error.settings")}</Button>
            )}
          </>
        }
      />
    </section>
  );
}

/** A source's number, sender, subject (or where it went) and date: a palette row's, and an earlier turn's alike. */
function SourceCells({ source, n }: { source: AskSourceRef; n: number }) {
  const view = useAsk((s) => s.sources[source.messageId]?.state ?? "ok");
  const armed = useAsk((s) => s.armedSource === source.messageId);
  const visited = useVisited(useAsk((s) => s.conversationId), source.messageId);
  const moved = view === "spam" || view === "trash";
  return (
    <>
      {/* the inline marker's look, so a citation and its row read as one number */}
      <span className="w-5 shrink-0"><span data-testid="ask-source-n" className="inline-grid h-[1.4em] min-w-[1.4em] place-items-center rounded-[0.4em] bg-field px-[0.3em] text-2xs leading-none font-semibold text-foreground tabular">{n}</span></span>
      {/* plan 162 (after ai162-r04): room for a full name where several people share a first one ("Isabella Cruz (Nóm…").
          Plan 165: a source already read goes to the secondary ink, as a visited link does */}
      <span className={cn("w-40 shrink-0 truncate", visited && "text-muted-foreground")} title={source.fromName || source.fromEmail}>{source.fromName || source.fromEmail}</span>
      <span className="min-w-0 flex-1 truncate text-muted-foreground">{view === "gone" ? t("ask.source.gone") : moved ? t(armed ? "ask.source.pressAgain" : view === "spam" ? "ask.source.spam" : "ask.source.trash") : source.subject}</span>
      <CommandDescription>{listDate(source.date)}</CommandDescription>
      <Visited visited={visited} />
    </>
  );
}

/**
 * Plan 165: a source already read (shown in Ask, or opened in the reader) ends its row with a quiet check, in a slot every
 * row keeps so the dates stay one column; screen readers hear "opened".
 */
export function Visited({ visited }: { visited: boolean }) {
  return (
    <span className="-ms-1 flex w-3.5 shrink-0 justify-end text-muted-foreground" data-testid={visited ? "ask-source-visited" : undefined}>
      {visited && (
        <>
          <Check aria-hidden className="size-3.5" />
          <span className="sr-only">{t("ask.source.visited")}</span>
        </>
      )}
    </span>
  );
}

function SourceRow({ source, n, queries }: { source: AskSourceRef; n: number; queries: readonly AskPlanQuery[] }) {
  const view = useAsk((s) => s.sources[source.messageId]?.state ?? "ok");
  return (
    <CommandItem value={`source\u0000${source.messageId}\u0000${n}`} disabled={view === "gone"} data-testid="ask-source" data-state-view={view} onSelect={() => void showSource(source, n, queries)}>
      <SourceCells source={source} n={n} />
    </CommandItem>
  );
}

/** An earlier turn's sources, under its answer: the rows' anatomy, as buttons (Tab reaches them; ↑↓ are the last turn's). */
function TurnSources({ sources, queries }: { sources: readonly AskSourceRef[]; queries: readonly AskPlanQuery[] }) {
  const views = useAsk((s) => s.sources);
  // plan 162 (after ai162-r03): folded to their count, so an earlier turn's rows never stand alone at the top of the answers
  return (
    <Collapsible data-testid="ask-turn-sources">
      <CollapsibleTrigger onKeyDown={stopKeys} data-testid="ask-turn-sources-toggle" className="h-6 w-auto gap-1 text-xs font-medium text-muted-foreground hover:text-foreground [&>[data-slot=collapsible-chevron]]:ms-0 [&>[data-slot=collapsible-chevron]]:size-3.5">
        {t("ask.sourcesCount", { count: sources.length })}
      </CollapsibleTrigger>
      <CollapsiblePanel>
      {/* -mx-3: the rows' words on the answer's edge, their shapes reaching past it, as the palette's rows do */}
      <ul className="-mx-3 mt-0.5 flex flex-col gap-0.5">
        {sources.map((source, i) => (
          <li key={source.messageId}>
            <button type="button" data-testid="ask-turn-source" disabled={views[source.messageId]?.state === "gone"} onKeyDown={stopKeys} onClick={() => void showSource(source, i + 1, queries)} className="flex h-8 w-full items-center gap-2 rounded-(--command-radius) px-3 text-start text-sm font-medium outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring disabled:text-muted-foreground">
              <SourceCells source={source} n={i + 1} />
            </button>
          </li>
        ))}
      </ul>
      </CollapsiblePanel>
    </Collapsible>
  );
}

/**
 * Plan 161, pass 3: the way back to all commands, as words that say so, and a plain close. In place of the page chip,
 * whose × read as close.
 */
/** Plan 162: the way back is All commands only when Ask was opened from them; from ⌘⇧K there's nothing behind it but the mail. */
function AskNav({ onBack, onClose, actions }: { onBack: () => void; onClose: () => void; /** New question (plan 270) and Pin (plan 165), on an answer */ actions?: ReactNode }) {
  // where one step back goes from here: All commands, Ask (from its history), or nowhere but the mail (the ×)
  const to = usePalettePage((s) => paletteBack(s.page, s.entry));
  return (
    <span className="flex shrink-0 items-center gap-1.5" data-testid="ask-nav">
      {actions}
      {to !== null && (
        <Button variant="ghost" size="xs" className="font-medium text-muted-foreground" data-testid="palette-back" onKeyDown={stopKeys} onClick={onBack}>
          <ChevronLeft /> {to === "root" ? t("ask.allCommands") : t("palette.ask.page")}
        </Button>
      )}
      <CloseButton size="sm" data-testid="ask-close" onKeyDown={stopKeys} onClick={onClose} />
    </span>
  );
}

/**
 * Plan 165: the answer showing, pinned to the reading pane's corner, so its sources can be read one after another with
 * it in view. Pressed while this answer is the one pinned: a press takes the card away.
 */
function PinAnswer({ turn }: { turn: AskTurn }) {
  const pinned = usePinnedAsk((s) => s.pinned?.turn.id === turn.id);
  const label = t(pinned ? "ask.unpin" : "ask.pin");
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button variant="ghost" size="icon-xs" aria-label={label} aria-pressed={pinned} data-testid="ask-pin" onKeyDown={stopKeys} onClick={() => (pinned ? unpinAnswer({ toAsk: false }) : pinAnswer())} className="text-muted-foreground hover:text-foreground aria-pressed:bg-muted aria-pressed:text-primary [&_svg]:size-3.5">
            <Pin />
          </Button>
        }
      />
      <TooltipContent className="max-w-64 flex-col items-start gap-0.5 text-left">
        <span className="font-medium">{label}</span>
        {!pinned && <span className="text-muted-foreground">{t("ask.pinTip")}</span>}
      </TooltipContent>
    </Tooltip>
  );
}

/** Plan 270: beside the question it replaces (it was at the end of the keys' line, where the owner didn't find it). */
function NewQuestion({ onNew }: { onNew: () => void }) {
  return (
    <IconButton label={t("ask.new")} shortcut={NEW_QUESTION_KEYS} size="icon-xs" data-testid="ask-new" onKeyDown={stopKeys} onClick={onNew} className="[&_svg]:size-3.5">
      <Plus />
    </IconButton>
  );
}

/**
 * Plan 364: New question, from an answer, a shown source or Previous AI questions: an empty question on Ask's page, its
 * field empty too (it held the history's filter, or what All commands asked).
 */
function askNew(setValue: (v: string) => void): void {
  newQuestion();
  setValue("");
  setPalettePage("ask");
}

/**
 * Plan 364: Esc on an answer goes to Previous AI questions, one step behind it (another Esc closes): whether there was a
 * conversation to step back from. Its filter starts empty.
 */
function toAskHistory(setValue: (v: string) => void): boolean {
  const s = useAsk.getState();
  // the page shows the conversation: not the note that there's no AI to ask (a follow-up found none)
  if ((s.conversationId === null && s.turns.length === 0) || s.noProvider) return false;
  setValue("");
  setPalettePage("askHistory");
  return true;
}

/** Plan 270: Esc puts the header's question back while it holds changed words and has the keys (the palette's Esc runs first). */
const titleKeys: { escape: (() => boolean) | null } = { escape: null };

/** Plan 446 (ask446-r03): the row the arrows chose on a task's choice, by its token: Ask closed and opened again keeps it */
const keptChoiceRow = new Map<string, string>();
/** and the words typed in its box (an address, a filter), a request with no conversation yet too (Codex review) */
const keptChoiceWords = new Map<string, string>();
const keepChoiceWords = (token: string, words: string) => {
  keptChoiceWords.delete(token);
  if (words) keptChoiceWords.set(token, words);
  if (keptChoiceWords.size > 8) keptChoiceWords.delete(keptChoiceWords.keys().next().value!);
};

/**
 * cmdk's keys on the list (↑↓, Home, End, Enter, and on the Mac Ctrl+N/P/J/K): in the header's field they're the field's
 * own. Elsewhere Ctrl+K is the palette's own chord, so it goes on to it (Codex review)
 */
const listKey = (e: KeyboardEvent) => ["ArrowDown", "ArrowUp", "Home", "End", "PageUp", "PageDown", "Enter"].includes(e.key) || (isMac && e.ctrlKey && !e.shiftKey && ["n", "p", "j", "k"].includes(e.key.toLowerCase()));

/** Plan 270: words typed over the question count once they're something else to ask */
const titleChanged = (draft: string | null, title: string): draft is string => draft !== null && draft.trim() !== "" && draft.trim() !== title;

/**
 * Plan 270: the question in the header is where a new one is typed, as Spotlight's top line is. A click selects it whole
 * (a second places the caret, as an address bar does), Return asks changed words as a new question, Esc puts the question
 * back. The words are the conversation's (`draft`, kept with its place), so a source read or the dialog closed loses none.
 * While a source is shown it's the question as text: the shown source has the keys.
 */
function AskTitle({ title, draft, setDraft, onFocusChange, focused, peek, readOnly, followUp }: {
  title: string;
  draft: string | null;
  setDraft: (text: string | null) => void;
  focused: boolean;
  onFocusChange: (focused: boolean) => void;
  peek: boolean;
  readOnly: boolean;
  followUp: RefObject<HTMLInputElement | null>;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const described = useId();
  const changed = titleChanged(draft, title);
  useEffect(() => {
    titleKeys.escape = () => {
      // words put back as they were (or emptied) aren't a change: Esc is the page's, as the keys' line says (Codex review)
      if (!titleChanged(draft, title) || document.activeElement !== ref.current) return false;
      setDraft(null);
      // at the turn limit the follow-up box is off: the question stays with the keys
      if (followUp.current && !followUp.current.disabled) followUp.current.focus({ preventScroll: true });
      return true;
    };
    return () => {
      titleKeys.escape = null;
    };
  }, [draft, title, setDraft]);
  // a source shown takes the field away without a blur: the keys' line is the source's, then the follow-up box's
  useEffect(() => {
    if (peek) onFocusChange(false);
  }, [peek]);
  if (peek) return <span className="min-w-0 flex-1 truncate" data-testid="ask-title-text">{title}</span>;
  return (
    <>
      <input
        ref={ref}
        data-testid="ask-title"
        data-changed={changed || undefined}
        aria-label={t("ask.title.label")}
        aria-describedby={readOnly ? undefined : described}
        readOnly={readOnly}
        maxLength={ASK_QUESTION_MAX}
        value={draft ?? title}
        onChange={(e) => setDraft(e.target.value)}
        onMouseDown={(e) => {
          // the first click takes the whole question, so typing replaces it; changed words take the caret where clicked
          if (readOnly || changed || document.activeElement === e.currentTarget) return;
          e.preventDefault();
          e.currentTarget.focus();
          e.currentTarget.select();
        }}
        onFocus={() => onFocusChange(true)}
        onBlur={() => {
          onFocusChange(false);
          // nothing new in it: it's the question again
          if (!changed) setDraft(null);
        }}
        onKeyDown={(e) => {
          if (!listKey(e)) return;
          e.stopPropagation();
          if (e.key !== "Enter" || e.nativeEvent.isComposing || e.keyCode === 229) return;
          e.preventDefault();
          // Ask turned off while it had the keys: nothing is cleared or sent (Codex review)
          if (!changed || readOnly) return;
          // sent: the words are no longer this conversation's. The page starts again under it (`started`), its follow-up
          // box with the keys, empty
          if (startOver(draft, () => setDraft(null))) setDraft(null);
        }}
        className="h-7 min-w-24 flex-1 truncate bg-transparent text-sm outline-none read-only:cursor-default"
      />
      {!readOnly && <span id={described} className="sr-only">{t("ask.title.description")}</span>}
      {/* what the field is for, once it has the keys; changed words left there say they're still to be asked (the keys'
          line says Return while it has the keys) */}
      {!readOnly && (focused ? !changed : changed) && (
        <span aria-hidden className="flex min-w-0 items-center gap-1.5 truncate text-xs text-muted-foreground" data-testid="ask-title-hint">
          {changed ? <><Kbd>{keyLabel("enter")}</Kbd>{t("ask.new")}</> : t("ask.title.hint")}
        </span>
      )}
    </>
  );
}

/** Plan 161, pass 3: what the keys do where you are, never a promise they don't keep. */
type Where = "empty" | "asking" | "walking" | "peek" | "title" | "titleChanged";
function AskHints({ where, sources, end, enter, closes = false }: {
  where: Where;
  /** how many the answer has: ↓ says it (plan 162, after ai162-r04) */
  sources: number;
  end?: ReactNode;
  /** plan 446: what Return does here when it isn't Ask (a task's row, a typed address); null: nothing yet */
  enter?: string | null;
  /** plan 446: no conversation behind the page (a task's frame): Esc closes, as on the empty page */
  closes?: boolean;
}) {
  const running = useAsk((s) => s.running !== null);
  const back = usePalettePage((s) => s.entry !== "ask");
  const dictating = useDictation((s) => s.place === FIRST || s.place === FOLLOW_UP);
  // plan 162: one way back on screen. From the palette, All commands is the header's link, so the keys don't repeat it;
  // from ⌘⇧K, Esc closes and says so; while it answers, Esc stops. Plan 364: on an answer, Esc goes to Previous AI
  // questions, whose button at the end of the line carries the key
  // while it answers, Stop carries Esc itself (ask446-r03: two Stops), and the line says what closing does instead
  const esc = running ? [{ keys: [], label: t("ask.task.closeKeeps") }] : back || (where !== "empty" && !closes) ? [] : [{ keys: ["escape"], label: t("common.close") }];
  // while it answers Return asks nothing (the box waits): the line doesn't promise it (ask446-r01)
  const ret = running || enter === null ? [] : [{ keys: ["enter"], label: enter ?? t("ask.keys.ask") }];
  const hints =
    // plan 270: the header's question has the keys: Return asks changed words, Esc puts the question back
    where === "titleChanged"
      ? [{ keys: ["enter"], label: t("ask.new") }, { keys: ["escape"], label: t("common.cancel") }]
      : where === "title"
        ? esc
        : where === "peek"
      ? [{ keys: ["enter"], label: t("ask.peek.open") }, { keys: ["escape"], label: t("ask.peek.back") }]
      : where === "walking"
        ? [{ keys: ["arrowup", "arrowdown"], label: t("ask.keys.sources") }, { keys: ["enter"], label: t("ask.keys.show") }, ...esc]
        : [...ret, ...(sources > 0 && where === "asking" ? [{ keys: ["arrowdown"], label: t("ask.keys.sourcesCount", { count: sources }) }] : []), ...esc];
  // plan 588: the keys are the dictation's until it ends
  if (dictating) return <CommandHints hints={[...ret, { keys: ["escape"], label: t("dictation.stop") }]} data-testid="ask-hints" data-where={where} />;
  return <CommandHints hints={hints} end={end} data-testid="ask-hints" data-where={where} />;
}

/** Previous AI questions, a place and not a key: apart from them at the end of the keys' line, after a divider (plan 162). */
function HistoryLink({ esc }: { /** Esc goes there (plan 364): the line says so */ esc: boolean }) {
  return (
    <span className="flex items-center gap-0.5 border-s border-border/60 ps-1.5" data-testid="ask-session">
      <Button variant="ghost" size="xs" className="font-normal text-muted-foreground" data-testid="ask-history-row" onKeyDown={stopKeys} onClick={() => setPalettePage("askHistory")}>
        {esc ? <Kbd data-testid="ask-history-key">{keyLabel("escape")}</Kbd> : <Clock />} {t("palette.askHistory")}
      </Button>
    </span>
  );
}

/** plan 587: where Ask is dictated */
const FIRST = "ask-first";
const FOLLOW_UP = "ask-follow";
const firstField = () => document.querySelector<HTMLInputElement>("[data-testid=palette-input]");

/** The page's own keys: Esc stops first, the follow-up box types, arrows walk the sources (and say so below). */
function FollowUp({ disabled, onWalk, inputRef: ref, placeholder, rows, onTyped, list, matches, choiceKey }: {
  disabled: boolean;
  onWalk: (walking: boolean) => void;
  inputRef: RefObject<HTMLInputElement | null>;
  /** plan 446: what the box takes here (a task's: an address, or something else to ask) */
  placeholder: string;
  /** plan 446: a task's rows are under it: Return with nothing typed is the chosen row's */
  rows: boolean;
  onTyped: (text: string) => void;
  /** plan 446 (ask446-r02): the list its arrows walk, while they do (or a task's rows show): it's said as the box's */
  list: string | null;
  /** plan 446 (ask446-r03): a task's choice, the rows its words leave: Return is theirs, never a question in their place */
  matches: number | null;
  /** the choice showing: its words go when it's answered or replaced */
  choiceKey: string | null;
}) {
  // plan 165: a follow-up half typed when a source or a pin closed the dialog is there when it comes back
  const conversationId = useAsk((s) => s.conversationId);
  const [value, setTyped] = useState(() => (choiceKey !== null ? keptChoiceWords.get(choiceKey) : undefined) ?? askPlace(conversationId)?.followUp ?? "");
  const setValue = (text: string) => {
    setTyped(text);
    onTyped(text);
    keepAskPlace(conversationId, { followUp: text });
    if (choiceKey !== null) keepChoiceWords(choiceKey, text);
  };
  // plan 587: the words come later than the press: into the field as it is then
  const latest = useRef(setValue);
  latest.current = setValue;
  const setHeard = (text: string) => {
    walk(false);
    latest.current(text);
  };
  // typed while the first answer came (no conversation yet): kept once there is one (Codex review, round 2)
  useEffect(() => {
    if (conversationId !== null && value) keepAskPlace(conversationId, { followUp: value });
  }, [conversationId]);
  const running = useAsk((s) => s.running !== null);
  // plan 587: said instead of typed
  const heardHint = useDictationHint(FOLLOW_UP);
  const armed = useRef(false);
  // plan 162 (Codex review): a follow-up that failed or found nothing keeps its words here too, selected, unless typed over.
  // Plan 446 (ask446-r02): a task declined or stopped too: its words to change and send again
  const missed = useAsk((s) => s.error?.question ?? s.notice?.question ?? null);
  const selectNext = useRef(false);
  useEffect(() => {
    if (missed === null || value !== "") return;
    selectNext.current = true;
    setValue(missed);
  }, [missed]);
  // selected as they show, before a key can land after them (ask446-r02: a frame later, typing went on the end)
  useLayoutEffect(() => {
    if (!selectNext.current) return;
    selectNext.current = false;
    ref.current?.select();
  }, [value]);
  // a choice's words narrowed its rows: they go with it
  const heldChoice = useRef(choiceKey);
  useEffect(() => {
    if (heldChoice.current !== null && heldChoice.current !== choiceKey) setValue("");
    heldChoice.current = choiceKey;
  }, [choiceKey]);
  // plan 446 (ask446-r02): the row the arrows chose, said as the box's own (a combobox's active descendant). Read off the
  // row cmdk marks selected, never its `selectedItemId`, which a row chosen for it (chooseAskRow) or words that remove a
  // row leave behind (Codex review: none on opening, or a row gone)
  const chosenValue = useCommandState((state) => state.value);
  const [chosenRow, setChosenRow] = useState<string | undefined>(undefined);
  useLayoutEffect(() => {
    const id = (list ? document.getElementById(list)?.querySelector<HTMLElement>('[cmdk-item][aria-selected="true"]')?.id : undefined) || undefined;
    if (id !== chosenRow) setChosenRow(id);
  }, [list, chosenValue, value, chosenRow]);
  useLayoutEffect(() => ref.current?.focus(), []);
  const walk = (on: boolean) => {
    armed.current = on;
    onWalk(on);
  };
  return (
    <div className="shrink-0 border-t border-border/60 px-[18px] py-2">
      <div className="flex items-center gap-2">
      <input
        ref={ref}
        data-testid="ask-follow-up"
        data-ask-followup
        aria-label={placeholder}
        role={list ? "combobox" : undefined}
        aria-expanded={list ? true : undefined}
        aria-autocomplete={list ? "list" : undefined}
        aria-controls={list ?? undefined}
        aria-activedescendant={list && chosenRow ? chosenRow : undefined}
        placeholder={disabled ? t("ask.tooLong") : (heardHint ?? placeholder)}
        disabled={disabled}
        value={value}
        onChange={(e) => {
          walk(false);
          setValue(e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            walk(true);
            return;
          }
          if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
          // a task's choice: Return takes its chosen row (a typed address is one); with none left, nothing is sent
          if (matches !== null) {
            if (matches > 0) return;
            e.stopPropagation();
            e.preventDefault();
            return;
          }
          // a row walked to with the arrows opens, and a task's chosen row with nothing typed; otherwise Enter is this box's
          if (!value.trim() && (armed.current || rows)) return;
          e.stopPropagation();
          e.preventDefault();
          if (!value.trim() || running) return;
          if (askQuestion(value, () => setValue(""))) setValue("");
        }}
        className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-placeholder disabled:opacity-60"
      />
      {/* its glyph under the header's × (which stands 10 px from the edge) */}
      <DictateField id={FOLLOW_UP} input={() => ref.current} set={setHeard} max={ASK_QUESTION_MAX} disabled={disabled} className="-my-1 -me-2.5" waveClassName="-my-1 -me-2.5" />
      </div>
      <DictateProblem id={FOLLOW_UP} className="pt-1" />
    </div>
  );
}

/** At most this much of a message is drawn in Ask: enough to check a claim; Open message has the rest. */
const PEEK_CHARS = 20_000;

/**
 * Plan 161, pass 3: a cited message, in Ask, in place of the answer: the way back, the source as its row says it, the
 * passage the searches found, and the message's text. Enter opens it in the reader; Esc comes back (`paletteKeys`).
 */
function PeekView({ peek }: { peek: Peek }) {
  const body = useRef<HTMLDivElement>(null);
  // programmatic: no ring (plan 54), and the keys are the preview's (↑↓ scroll it, Enter opens it)
  useLayoutEffect(() => body.current?.focus({ preventScroll: true }), [peek.source.messageId]);
  const { source } = peek;
  const armed = useAsk((s) => s.armedSource === source.messageId);
  const view = useAsk((s) => s.sources[source.messageId]?.state);
  // still this preview, in this conversation: a late answer opens nothing (Codex review, pass 3, round 2)
  const conversation = useAsk((s) => s.conversationId);
  const open = () => void openSource(source, peek.approved, () => usePeek.getState().peek?.source.messageId === source.messageId && useAsk.getState().conversationId === conversation);
  const text = peek.text.length > PEEK_CHARS ? `${peek.text.slice(0, PEEK_CHARS)}…` : peek.text;
  return (
    <section
      className="flex min-h-0 flex-col"
      data-testid="ask-peek"
      data-state={peek.state}
      aria-label={t("ask.peek.region", { n: peek.n, subject: source.subject || t("common.noSubject") })}
      onKeyDown={(e) => {
        // the rows under it keep their chosen one: cmdk's keys (↑↓, Home, End, Enter, and Ctrl+N/P/J/K) never reach them
        // from here (Codex review, pass 3, round 2). Esc is the palette's, in its capture phase.
        if (["ArrowDown", "ArrowUp", "Home", "End", "PageUp", "PageDown", "Enter"].includes(e.key) || (e.ctrlKey && ["n", "p", "j", "k"].includes(e.key.toLowerCase()))) e.stopPropagation();
      }}
    >
      <div className="flex items-center gap-2 px-[18px] pt-2.5">
        {/* -ms-2: its words on the column's edge, its shape reaching past it */}
        <Button variant="ghost" size="xs" className="-ms-2 font-medium" data-testid="ask-peek-back" onKeyDown={stopKeys} onClick={() => closePeek()}>
          <ChevronLeft /> {t("ask.peek.back")}
        </Button>
        <Button variant="outline" size="xs" className="ms-auto" data-testid="ask-peek-open" onKeyDown={stopKeys} onClick={open}>
          <ExternalLink /> {t("ask.peek.open")}
        </Button>
      </div>
      <div
        ref={body}
        tabIndex={0}
        data-testid="ask-peek-body"
        className="max-h-80 min-h-0 space-y-3 overflow-y-auto px-[18px] pt-2 pb-3 outline-none"
        onKeyDown={(e) => {
          // Enter here opens it (the section keeps every navigation key from cmdk)
          if (e.key === "Enter" && !e.nativeEvent.isComposing) {
            e.preventDefault();
            open();
          }
        }}
      >
        <div className="flex items-center gap-2 text-sm">
          <span aria-hidden className="inline-grid h-[1.4em] min-w-[1.4em] place-items-center rounded-[0.4em] bg-field px-[0.3em] text-2xs leading-none font-semibold text-foreground tabular">{peek.n}</span>
          <span className="min-w-0 truncate font-medium" data-testid="ask-peek-from">{source.fromName || source.fromEmail}</span>
          <span className="ms-auto shrink-0 text-xs text-muted-foreground tabular">{listDate(source.date)}</span>
        </div>
        <h3 className="text-sm font-medium text-pretty" data-testid="ask-peek-subject">{source.subject || t("common.noSubject")}</h3>
        {/* moved to Spam or Trash since it was shown: Open message asks once more, said here (round 2) */}
        <p role="status" className="text-xs text-muted-foreground empty:hidden" data-testid="ask-peek-armed">
          {armed && (view === "spam" || view === "trash") ? `${t(view === "spam" ? "ask.source.spam" : "ask.source.trash")}. ${t("ask.source.pressAgain")}` : null}
        </p>
        {peek.state === "loading" && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground" data-testid="ask-peek-loading"><Spinner className="size-3.5" /> {t("ask.peek.loading")}</p>
        )}
        {peek.state === "failed" && <p className="text-sm text-muted-foreground" data-testid="ask-peek-failed">{t("ask.peek.failed")}</p>}
        {peek.state === "ready" && peek.passage && (
          <figure className="space-y-1" data-testid="ask-peek-passage">
            <figcaption className="text-xs font-medium text-muted-foreground">{t("ask.peek.passage")}</figcaption>
            <blockquote className="border-s-2 border-border ps-3 text-sm leading-relaxed">
              <Marked text={peek.passage} needles={peek.needles} testId="ask-peek-mark" />
            </blockquote>
          </figure>
        )}
        {peek.state === "ready" && <p className="text-sm leading-relaxed break-words whitespace-pre-wrap" data-testid="ask-peek-text">{text}</p>}
      </div>
    </section>
  );
}

export function Conversation({ onBack, onClose, onNew }: { onBack: () => void; onClose: () => void; onNew: () => void }) {
  const turns = useAsk((s) => s.turns);
  const running = useAsk((s) => s.running);
  const incomplete = useAsk((s) => s.incomplete);
  const atLimit = useAsk(atTurnLimit);
  const enabled = useApp((s) => s.settings?.ask?.enabled !== false);
  const peek = usePeek((s) => s.peek);
  const chosen = useChosenSource();
  const [walking, setWalking] = useState(false);
  // plan 446 (ask446-r01): a task's states, its question back, a decline and a draft that waited, are the request's frame,
  // as its progress is: the header holds the request throughout
  const choice = useAsk((s) => s.choice);
  const ready = useAsk((s) => s.readyDraft);
  const taskQuestion = useAsk((s) => s.choice?.question ?? (s.notice?.task ? s.notice.question : null) ?? s.readyDraft?.question ?? null);
  // plan 162 (after ai162-r01): the question being answered now, not the conversation's first (a follow-up kept the old one)
  const title = running?.question ?? taskQuestion ?? turns.at(-1)?.question ?? "";
  const last = turns.at(-1);
  const conversationId = useAsk((s) => s.conversationId);
  // no conversation behind it (a task asked first): Esc closes, as the empty page's does
  const alone = conversationId === null && turns.length === 0;
  const [typed, setTypedWords] = useState(() => (choice ? keptChoiceWords.get(choice.choice.token) : undefined) ?? askPlace(conversationId)?.followUp ?? "");
  const area = useRef<HTMLDivElement>(null);
  const followUp = useRef<HTMLInputElement>(null);
  // plan 270: words typed over the header's question and not sent, kept with the conversation's place
  const [draft, setTyped] = useState<string | null>(() => {
    const kept = askPlace(conversationId)?.title ?? null;
    return titleChanged(kept, title) ? kept : null;
  });
  const setDraft = (text: string | null) => {
    setTyped(text);
    keepAskPlace(conversationId, { title: text });
  };
  // typed while the first answer came (no conversation yet): kept once there is one, as the follow-up box's (Codex review)
  useEffect(() => {
    if (conversationId !== null && draft !== null) keepAskPlace(conversationId, { title: draft });
  }, [conversationId]);
  const [titleFocused, setTitleFocused] = useState(false);
  // the header holds other words: the answer's own question heads it, so it's never read as theirs
  const retitled = titleChanged(draft, title);
  // plan 162 (after ai162-r03): a turn starts at its top. When a question is asked (or Ask opens on an answer), its
  // question goes to the top of the one scroll region and stays there while the answer streams under it: a long answer
  // starts at its beginning, and an earlier turn's sources are never what's left on top
  const runningRef = useRef<HTMLElement>(null);
  const toTop = (el: HTMLElement | null) => {
    const box = area.current;
    if (box && el) box.scrollTop = el.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop - 12;
  };
  // Codex review: held there as the answer grows (at first the region can't scroll that far: the short "Looking…" under
  // a long answer), and once it's done, on its turn, until the user scrolls it themselves
  const pinned = useRef(false);
  const lastTurn = () => [...(area.current?.querySelectorAll<HTMLElement>("[data-testid=ask-turn]") ?? [])].at(-1) ?? null;
  useLayoutEffect(() => {
    if (running) {
      pinned.current = true;
      toTop(runningRef.current);
    } else if (pinned.current) toTop(lastTurn());
  }, [running?.requestId]);
  useLayoutEffect(() => {
    if (running && pinned.current) toTop(runningRef.current);
  }, [running?.text.length]);
  const sourcesRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (running) return;
    // plan 165: back on the same answer (a source read, ⇧⌘K, Back to the answer, Unpin), it's where it was read to, its
    // sources where they were scrolled to; an answer come since starts at its top, as ever
    const place = askPlace(conversationId);
    const box = area.current;
    if (!box || place?.turns !== turns.length) return toTop(lastTurn());
    box.scrollTop = place.top;
    if (sourcesRef.current) sourcesRef.current.scrollTop = place.sourcesTop;
  }, []);
  const keep = (patch: { top?: number; sourcesTop?: number }) => keepAskPlace(conversationId, { ...patch, turns: turns.length });
  // the row chosen with ↑↓, for the palette's next opening on this answer (`askChosen`)
  const chosenValue = useCommandState((state) => state.value);
  useEffect(() => {
    if (!running && chosenValue?.startsWith("source\u0000")) keepAskPlace(conversationId, { chosen: chosenValue, turns: turns.length });
  }, [chosenValue]);
  const unpin = () => { pinned.current = false; };
  // back from a shown source: the keys are the follow-up box's again (its words, the place read to and the row chosen
  // were kept: the conversation stays mounted under the source, Codex review (pass 3) #1, #5, #6)
  const peeked = useRef(false);
  useLayoutEffect(() => {
    if (peek) peeked.current = true;
    else if (peeked.current) {
      peeked.current = false;
      followUp.current?.focus({ preventScroll: true });
    }
  }, [peek]);
  // plan 587: a source shown covers the box: it stops listening, its words kept
  useEffect(() => {
    if (peek) dropDictation(FOLLOW_UP);
  }, [peek]);
  const sourceCount = running ? 0 : (last?.sources.length ?? 0);
  const sources = sourceCount > 0;
  // plan 446: a task's question back takes the sources' place under the conversation until it's answered
  // plan 161, pass 3: the history is a quiet control at the end of the keys' line, not a row of its own (plan 270: New
  // question went up beside the question)
  const where: Where = peek ? "peek" : titleFocused ? (retitled && enabled ? "titleChanged" : "title") : walking && chosen !== null ? "walking" : "asking";
  // plan 364: Esc's, but while an answer comes (Esc stops it) or changed words in the question have it (Esc puts the
  // question back): the line says so
  const session = !peek && <HistoryLink esc={!running && where !== "titleChanged" && !alone} />;
  // plan 446: what Return does in the box below: the chosen row's, a typed address's, or asking
  const words = typed.trim();
  // plan 446 (ask446-r03): a choice's rows are what the box's words leave of them (a full address, a row of its own)
  // (one that found nobody too: its rows are what's typed, an address or something else to ask)
  const rows = choice ? choiceRows(choice.choice, typed) : null;
  const matches = rows ? rows.options.length + (rows.address || rows.ask !== null ? 1 : 0) : null;
  const choiceShown = (rows !== null && matches! > 0) || ready !== null;
  const enter = rows
    ? rows.address ? t("ask.keys.useAddress") : rows.ask !== null ? t("ask.keys.ask") : matches ? t("ask.keys.choose") : null
    : words
      ? undefined
      : ready ? ("handoff" in ready ? t("ask.keys.openDraft") : t("ask.keys.pickTime")) : taskQuestion !== null || alone ? null : undefined;
  const placeholder = choice
    ? choice.choice.allowEmail ? t("ask.task.choice.typeAddress") : choice.choice.kind === "from" ? t("ask.task.choice.filterFrom") : t("ask.task.choice.filterSource")
    : alone ? t("ask.task.field") : t("ask.followUp");
  // plan 446 (ask446-r01): a task's rows open on their first, which Return takes (the keys' line says Choose); r03: the one
  // the arrows had chosen when Ask closed, back as it was, and the first the words leave as they narrow them
  const firstRow = rows ? (rows.address ? "choice\u0000address" : rows.ask !== null ? "choice\u0000ask" : rows.options[0] ? `choice\u0000${rows.options[0].id}` : null) : ready ? "ask-open-draft" : null;
  const rowsOf = choice?.choice.token ?? ready?.question ?? null;
  // the rows shown, as cmdk's values
  const shownRows = rows ? [...(rows.address ? ["choice\u0000address"] : []), ...rows.options.map((o) => `choice\u0000${o.id}`), ...(rows.ask !== null ? ["choice\u0000ask"] : [])].join("\n") : null;
  const mounted = useRef(false);
  useLayoutEffect(() => {
    const kept = !mounted.current && rowsOf !== null ? keptChoiceRow.get(rowsOf) : undefined;
    mounted.current = true;
    if (!firstRow) return;
    chooseAskRow(kept && shownRows?.split("\n").includes(kept) ? kept : firstRow);
    // the keys are the box's again (ask446-r02: a row clicked kept them, so the next question's arrows did nothing)
    followUp.current?.focus({ preventScroll: true });
  }, [rowsOf, firstRow]);
  // words that leave out the row chosen choose the first they leave (Codex review: the gone row stayed cmdk's, and Return
  // did nothing)
  useLayoutEffect(() => {
    if (shownRows === null || !firstRow || !chosenValue?.startsWith("choice\u0000")) return;
    if (!shownRows.split("\n").includes(chosenValue)) chooseAskRow(firstRow);
  }, [shownRows]);
  useEffect(() => {
    if (rowsOf === null || !chosenValue?.startsWith("choice\u0000")) return;
    keptChoiceRow.set(rowsOf, chosenValue);
    if (keptChoiceRow.size > 8) keptChoiceRow.delete(keptChoiceRow.keys().next().value!);
  }, [chosenValue]);
  // the list the box's arrows walk, once it's there: its id, for the box to name (cmdk gives the list its own)
  const choiceListRef = useRef<HTMLDivElement>(null);
  const [listIds, setListIds] = useState<{ choice: string | null; sources: string | null }>({ choice: null, sources: null });
  useLayoutEffect(() => {
    const ids = { choice: choiceListRef.current?.id || null, sources: sourcesRef.current?.id || null };
    if (ids.choice !== listIds.choice || ids.sources !== listIds.sources) setListIds(ids);
  });
  return (
    <>
      <div className="flex h-11 shrink-0 items-center gap-2 border-b border-border/60 ps-3 pe-2.5 text-sm" data-testid="ask-header">
        <AiMark className="size-[1.15em] shrink-0 text-muted-foreground" />
        <AskTitle title={title} draft={draft} setDraft={setDraft} focused={titleFocused} onFocusChange={setTitleFocused} peek={peek !== null} readOnly={!enabled} followUp={followUp} />
        <AskNav
          onBack={onBack}
          onClose={onClose}
          actions={
            !peek && (
              <>
                <NewQuestion onNew={onNew} />
                {!running && taskQuestion === null && conversationId !== null && last?.kind !== "command" && last?.answer ? <PinAnswer turn={last} /> : null}
              </>
            )
          }
        />
      </div>
      {peek && <PeekView peek={peek} />}
      {/* under a shown source, out of sight, reach and the accessibility tree, but kept: not unmounted */}
      {/* plan 162 (after ai162-r04): the dialog is a column bounded by the window; this part gives up height first, so the
          header, the follow-up box and the keys' line are always whole (it ran past a 1100x700 window) */}
      <div inert={peek !== null} className={cn("flex min-h-0 flex-col", peek && "invisible h-0 overflow-hidden")} data-testid="ask-conversation">
          {/* tabbable: it scrolls, and a keyboard has to reach what it holds. Plan 162 (after ai162-r05): the answer's
              region; its sources are apart, under it (one region left a long answer one half-faded source row at
              1100x700), and nothing fades: the hairline over the sources is the edge */}
          <div ref={area} tabIndex={0} data-testid="ask-area" onWheel={unpin} onPointerDown={unpin} onKeyDown={unpin} onScroll={(e) => keep({ top: e.currentTarget.scrollTop })} className="max-h-[30rem] min-h-0 flex-1 overflow-y-auto outline-none">
            <div className="space-y-4 px-[18px] py-3">
              {turns.map((turn) => (
                turn.kind === "command" ? <CommandTurn key={turn.id} turn={turn} last={turn === last} /> : <Turn key={turn.id} turn={turn} last={turn === last} repeated={turns.length === 1 && !running && turn.question === title && !retitled} />
              ))}
              <Running ref={runningRef} titled={!retitled} />
              <TaskChoice echo={turns.length > 0} />
              <ReadyLead echo={turns.length > 0} />
              <Failure />
              <CommandNotice echo={turns.length > 0} />
              {taskQuestion === null && (
                <>
                  <Older />
                  {incomplete && <p className="text-xs text-muted-foreground" data-testid="ask-incomplete">{t("ask.incomplete")}</p>}
                  <OlderLimit />
                </>
              )}
            </div>
          </div>
          {choiceShown ? (
            // ask446-r03: five whole rows before it scrolls (an email's take two lines)
            <CommandList ref={choiceListRef} label={t("ask.task.choice.rows")} data-testid="ask-choice-list" className={cn("shrink-0 overflow-y-auto border-t border-border/60 px-1.5 pt-1.5 pb-1.5", choice?.choice.kind === "source" ? "max-h-[17.5rem]" : "max-h-[12rem]")}>
              <ChoiceOptions typed={typed} />
              <ReadyDraft />
            </CommandList>
          ) : null}
          {!choiceShown && last && sources && !running && (
            // plan 162 (after ai162-r05): always on screen, three whole rows under their count (28 px heading, 32 px rows,
            // 2 px gaps, 6 px foot); more scroll here, the heading staying, and ↑↓ bring the chosen row whole into view
            <CommandList ref={sourcesRef} onScroll={(e) => keep({ sourcesTop: e.currentTarget.scrollTop })} label={t("ask.sources")} data-testid="ask-sources" className="max-h-[8.375rem] shrink-0 overflow-y-auto border-t border-border/60 px-1.5 pt-0 pb-1.5 **:[[cmdk-group-heading]]:top-0">
              <CommandGroup heading={t("ask.sourcesCount", { count: last.sources.length })} data-group="ask-sources">
                {last.sources.map((source, i) => (
                  <SourceRow key={source.messageId} source={source} n={i + 1} queries={last.queries} />
                ))}
              </CommandGroup>
            </CommandList>
          )}
          <FollowUp disabled={atLimit || !enabled} onWalk={setWalking} inputRef={followUp} placeholder={placeholder} rows={choiceShown} onTyped={setTypedWords} list={choiceShown ? listIds.choice : walking && chosen !== null ? listIds.sources : null} matches={matches} choiceKey={choice?.choice.token ?? null} />
      </div>
      <AskHints where={where} sources={sourceCount} end={session} enter={enter} closes={alone} />
    </>
  );
}

/**
 * No question yet: the palette's own input. Enter asks what's typed: no row repeats the words, they're in the field (the
 * owner), and while there are words Previous AI questions is the quiet control at the end of the keys' line.
 */
function Empty({ value, setValue, onBack, onClose }: { value: string; setValue: (v: string) => void; onBack: () => void; onClose: () => void }) {
  const running = useAsk((s) => s.running);
  const error = useAsk((s) => s.error);
  const notice = useAsk((s) => s.notice);
  const heardHint = useDictationHint(FIRST);
  const query = value.trim();
  const busy = running !== null || error !== null;
  const preference = !busy && defaultCommand(query);
  // plan 162 (after ai162-r01): a request that found nothing, or failed, keeps its words in the field, selected, to change
  // or send again (they were cleared, so the user retyped them)
  const missed = notice?.question ?? error?.question ?? null;
  const selectNext = useRef(false);
  useEffect(() => {
    if (missed === null || value !== "") return;
    selectNext.current = true;
    setValue(missed);
  }, [missed]);
  // selected as they show, before a key can land after them (ask446-r02: a frame later, typing went on the end)
  useLayoutEffect(() => {
    if (!selectNext.current) return;
    selectNext.current = false;
    document.querySelector<HTMLInputElement>("[data-testid=palette-input]")?.select();
  }, [value]);
  return (
    <>
      <CommandInput
        autoFocus
        placeholder={heardHint ?? t("ask.placeholder")}
        value={value}
        onValueChange={setValue}
        onKeyDown={(e) => {
          // an Enter that ends an input method's word is the word's (Codex review)
          if (e.key !== "Enter" || imeKey(e.nativeEvent) || !query || busy) return;
          if (preference) return;
          // the field's own: cmdk has no row to choose while there are words
          e.preventDefault();
          e.stopPropagation();
          if (askQuestion(value)) setValue("");
        }}
        data-testid="palette-input"
        end={
          <>
            {/* the words typed so far are here again after Settings (a model to add) */}
            <DictateField id={FIRST} input={firstField} set={setValue} max={ASK_QUESTION_MAX} disabled={busy} leaving={() => (askFrom.draft = firstField()?.value || null)} after={<AskNav onBack={onBack} onClose={onClose} />} />
          </>
        }
      />
      <DictateProblem id={FIRST} className="px-[18px] pt-2" />
      {busy && (
        <div className="space-y-3 px-[18px] py-3" data-testid="ask-area">
          <Running />
          <Failure />
        </div>
      )}
      {/* kept while there are words, empty and unpadded: the field's combobox points at it (Codex review) */}
      {!busy && (
        <CommandList label={t("palette.results")} className={cn(query && !notice && !preference && "p-0")}>
          {preference && <DefaultAction request={preference} close={onClose} />}
          <PaddedNotice />
          {!query && (
            <CommandGroup value="ask-actions" forceMount>
              <CommandItem forceMount value="ask-history" data-testid="ask-history-row" onSelect={() => setPalettePage("askHistory")}>
                <Clock /> {t("palette.askHistory")}
              </CommandItem>
            </CommandGroup>
          )}
        </CommandList>
      )}
      <AskHints where="empty" sources={0} enter={preference ? null : t("ask.keys.ask")} end={query && !busy && !preference ? <HistoryLink esc={false} /> : undefined} />
    </>
  );
}

function NoProvider() {
  return (
    <div className="space-y-3 px-[18px] py-5" data-testid="ask-no-provider">
      <p className="text-sm">{t("ask.noProvider")}</p>
      <Button size="sm" data-testid="ask-open-settings" onKeyDown={stopKeys} onClick={() => openSettings("ai")}>{t("ask.noProvider.open")}</Button>
    </div>
  );
}

function AskQuestionPage({ value, setValue, onBack, onClose }: { value: string; setValue: (v: string) => void; onBack: () => void; onClose: () => void }) {
  const ready = useApp((s) => askReady(s.settings?.ai));
  const noProvider = useAsk((s) => s.noProvider);
  // a key added, a provider chosen: what said it had nowhere to go asks again
  const aiSettings = useApp((s) => s.settings?.ai);
  useEffect(() => askConfigChanged(), [aiSettings]);
  const hasConversation = useAsk((s) => s.conversationId !== null || s.turns.length > 0);
  // plan 270: a new question asked from the header keeps this page: it starts again under it, its follow-up box empty
  const started = useAsk((s) => s.started);
  const running = useAsk((s) => s.running);
  const announced = useAsk((s) => s.ready);
  const failed = useAsk((s) => s.error !== null);
  const choice = useAsk((s) => s.choice);
  const notice = useAsk((s) => s.notice);
  const announcedAtOpen = useRef(announced);
  const { request: review, confirmed } = useDefaultReview();
  const [saving, setSaving] = useState(false);
  const cancelReview = () => {
    setSaving(false);
    useDefaultReview.setState({ request: null, confirmed: undefined });
  };
  useEffect(() => cancelReview, []);
  // what the palette's last row asked, and where ⌘⇧K returns
  useEffect(() => {
    const asked = askFrom.question;
    const draft = askFrom.draft;
    askFrom.question = null;
    askFrom.draft = null;
    // the root's row is a question of its own, not a follow-up on the last conversation
    if (asked) {
      startOver(asked);
      // plan 333: search's row only fills in a new question (Enter asks); an answer underway is left to finish
    } else if (draft && !useAsk.getState().running) {
      newQuestion();
      setValue(draft);
    } else returning();
  }, []);
  useEffect(() => {
    // plan 161, pass 3: Esc leaves a shown source first, back to its answer; then a running answer stops; then back
    // plan 270: changed words in the header's question go back to the question before anything else
    // plan 364: and on an answer, then, Previous AI questions
    paletteKeys.escape = () => titleKeys.escape?.() || closePeek() || stopAsking() || toAskHistory(setValue);
    // plan 162 (after ai162-r03): ⌘⇧K on a shown source goes back to its answer, as Esc does (it closed Ask)
    paletteKeys.toggle = () => closePeek();
    return () => {
      paletteKeys.escape = null;
      paletteKeys.toggle = null;
      closePeek();
    };
  }, []);
  // plan 446 (ask446-r01): a task's question back, its decline and a draft that waited stay in the frame its progress had
  const task = useAsk((s) => s.choice !== null || s.readyDraft !== null || s.notice?.task === true);
  const content: ReactNode = !ready || noProvider ? <NoProvider /> : hasConversation || running || task ? <Conversation key={started} onBack={onBack} onClose={onClose} onNew={() => askNew(setValue)} /> : <Empty key={started} value={value} setValue={setValue} onBack={onBack} onClose={onClose} />;
  return (
    <>
      {content}
      {review && <Dialog open onOpenChange={(open) => { if (!open && !saving) cancelReview(); }}>
        <DialogContent onKeyDown={stopKeys} showCloseButton={!saving} aria-busy={saving}>
          <DialogHeader><DialogTitle>{t("calendar.defaults")}</DialogTitle></DialogHeader>
          <DefaultAction request={review}
            review={{
              saving,
              start: () => setSaving(true),
              applied: confirmed,
            }}
            close={() => {
              if (useDefaultReview.getState().request !== review) return;
              cancelReview();
              onClose();
              handBackKeysNow();
            }} />
          <Button variant="ghost" disabled={saving} onClick={cancelReview}>{t("common.cancel")}</Button>
        </DialogContent>
      </Dialog>}
      {/* never the deltas: what's underway, and that it's done */}
      <div role="status" aria-live="polite" className="sr-only" data-testid="ask-live">
        {/* plan 162: a failure is the alert's to say, never "Answer ready" */}
        {/* plan 446 (ask446-r01): a decline or a notice is said too, as a choice's question is */}
        {running ? (running.step ? stepText(running.step) : t("ask.lookingShort")) : choice ? choiceLead(choice.choice) : notice ? notice.text : failed ? "" : announced !== announcedAtOpen.current ? t("ask.ready") : ""}
      </div>
    </>
  );
}

function when(ms: number): string {
  return listDate(ms);
}

/** Previous AI questions: filtered as you type, in memory over the 100 rows. */
function AskHistoryPage({ value, setValue, onBack, onClose }: { value: string; setValue: (v: string) => void; onBack: () => void; onClose: () => void }) {
  const [list, setList] = useState<AskConversationSummary[] | null>(null);
  const [deleted, setDeleted] = useState<AskConversationSummary | null>(null);
  /** the delete of this page: its own event doesn't take away its Undo */
  const deletedHere = useRef<number | null>(null);
  const refresh = () => void loadAskHistory().then(setList, () => setList([]));
  // anything going, here or in another window: the list as it is now, and no Undo for what can't come back
  const gone = useAsk((s) => s.gone);
  useEffect(() => {
    refresh();
    const own = deletedHere.current;
    deletedHere.current = null;
    if (gone) setDeleted((d) => (d && own === d.id ? d : null));
  }, [gone]);
  const query = value.trim().toLowerCase();
  const shown = useMemo(() => (list ?? []).filter((c) => !query || c.title.toLowerCase().includes(query)), [list, query]);
  const open = async (id: number) => {
    // a step back before it was read: Ask shows what it held, not this late one (Codex review, plan 270)
    if (await openConversation(id, () => usePalettePage.getState().page === "askHistory")) {
      // the filter typed here isn't a question for the page it opens (+ would start one with it)
      setValue("");
      setPalettePage("ask");
    } else if (usePalettePage.getState().page === "askHistory") refresh();
  };
  return (
    <div
      onKeyDownCapture={(e) => {
        if (!((e.metaKey || e.ctrlKey) && e.key === "Backspace")) return;
        const row = e.currentTarget.querySelector<HTMLElement>('[data-slot="command-item"][data-selected="true"]');
        const id = Number(row?.dataset.conversation);
        if (!id) return;
        e.preventDefault();
        e.stopPropagation();
        deletedHere.current = id;
        setDeleted(list?.find((c) => c.id === id) ?? null);
        void deleteConversation(id).then(refresh);
      }}
    >
      <CommandInput
        autoFocus
        placeholder={t("palette.askHistoryPlaceholder")}
        value={value}
        onValueChange={setValue}
        data-testid="palette-input"
        // plan 364: behind every answer, it's where a new one starts too
        end={<AskNav onBack={onBack} onClose={onClose} actions={<NewQuestion onNew={() => askNew(setValue)} />} />}
      />
      <CommandList label={t("palette.askHistory")}>
        {list !== null && !deleted && <CommandEmpty>{query ? t("palette.empty") : t("palette.askHistoryEmpty")}</CommandEmpty>}
        {deleted && (
          <CommandGroup value="ask-undo" forceMount>
            <CommandItem forceMount value="ask-undo" data-testid="ask-history-undo" onSelect={() => { const id = deleted.id; setDeleted(null); void restoreConversation(id).then(refresh); }}>
              <Undo2 /> <span className="truncate">{t("ask.deleted", { title: deleted.title })}</span>
              <CommandDescription>{t("common.undo")}</CommandDescription>
            </CommandItem>
          </CommandGroup>
        )}
        {shown.map((c) => (
          <CommandItem key={c.id} value={`c${c.id}`} data-conversation={c.id} data-testid="ask-history-item" onSelect={() => void open(c.id)}>
            <Mail /> <span className="truncate">{c.title}</span>
            {c.followUps > 0 && <span className="shrink-0 text-xs text-muted-foreground" data-testid="ask-history-followups">{t("ask.history.followUps", { count: c.followUps })}</span>}
            <CommandDescription>{when(c.updatedAt)}</CommandDescription>
            <CommandShortcut className="ms-3 hidden in-data-[selected=true]:inline">{chordLabel("mod+backspace")}</CommandShortcut>
          </CommandItem>
        ))}
      </CommandList>
    </div>
  );
}

export default function AskPages({ page, value, setValue, onBack, onClose }: { page: "ask" | "askHistory"; value: string; setValue: (v: string) => void; onBack: () => void; onClose: () => void }) {
  // plan 364: ⌘N is New question on every Ask page (the palette's keys run it)
  useEffect(() => {
    paletteKeys.newQuestion = () => askNew(setValue);
    return () => {
      paletteKeys.newQuestion = null;
    };
  }, [setValue]);
  return page === "ask" ? <AskQuestionPage value={value} setValue={setValue} onBack={onBack} onClose={onClose} /> : <AskHistoryPage value={value} setValue={setValue} onBack={onBack} onClose={onClose} />;
}


