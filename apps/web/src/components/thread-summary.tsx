import type { AiSummary, AiSummaryItem, MessageDetail, ThreadDetail } from "@terno/core";
import { t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@terno/ui/components/collapsible";
import { Shortcut } from "@terno/ui/components/shortcut";
import { Spinner } from "@terno/ui/components/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@terno/ui/components/tooltip";
import { ArrowRight, Reply } from "@terno/ui/icons";
import { cn } from "@terno/ui/lib/utils";
import { ToggleGroup, ToggleGroupItem } from "@terno/ui/components/toggle-group";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { routeOf } from "~/lib/ai";
import { calendarDay, messageDate } from "~/lib/format";
import { repeatsItem, type SaidLine } from "~/lib/reader-items";
import { namesDay, replyPlace, shownElsewhere } from "~/lib/summary-rows";
import { datedDay } from "~/lib/when";
import { bodyArrivedForSummary, dismissSummary, loadSummary, revealSummaryMessage, setSummaryOpen, stopSummary, summarizable, summarize, useSummaries } from "~/lib/summaries";
import { replyFromItem } from "~/lib/summary-reply";
import { useApp } from "~/state/app";
import { openSettings } from "~/lib/settings-place";
import { announce } from "~/lib/announce";
import { AI_CARD, AI_GLYPH, AI_HEADER, AI_INSET, AI_PAD, AI_TITLE, AiCopyButton, AiErrorNotice, aiErrorCopy, errorTarget, messageSource } from "./ai-card";

/** Pass 3: what an item asks of the user, answered with the conversation's ordinary reply. */
const ANSWERED = new Set<AiSummaryItem["kind"]>(["action", "question"]);

/** Plan 279's panel: a day (YYYY-MM-DD) before today's, in the reader's own calendar. */
export function overdue(due: string | undefined, now = Date.now()): boolean {
  if (!due) return false;
  const d = new Date(now);
  const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  return due < today;
}

/**
 * Plan 279's panel, round 2; plan 476: a row's day in the reader's line's words (`datedDay`): "by today", "by tomorrow",
 * "by Friday" within six days, further "by Dec 17"; a date's day alone ("Thursday"); a to-do past its day "overdue,
 * Tuesday". Nothing when the row's own words already name the day as a date ("Thursday 17 December"), except that an
 * overdue to-do still says it is ("overdue"): the only word that does (Codex's critique 5).
 */
export function dueWords(item: Pick<AiSummaryItem, "kind" | "due" | "text">, now = Date.now()): string | null {
  if (!item.due) return null;
  const at = new Date(`${item.due}T12:00:00`);
  if (Number.isNaN(at.getTime())) return null;
  const late = item.kind === "action" && overdue(item.due, now);
  if (namesDay(item.text, item.due, now)) return late ? t("summary.row.overdueBare") : null;
  const day = datedDay(at.getTime(), now);
  // a past day beyond yesterday by its date: its weekday reads as the next one ("by Friday" for last Friday: code review 8)
  const past = calendarDay(at.getTime(), now);
  const words = day.near ? t(`summary.row.${day.near}`) : overdue(item.due, now) && "date" in past ? past.date : day.text;
  if (late) return t("summary.row.overdue", { date: words });
  if (item.kind !== "action" && item.kind !== "question") return words;
  // Spanish: "para hoy", "para mañana", but "para el jueves", "para el 17 dic" (critique 6)
  return t(day.near ? "summary.row.byNear" : "summary.row.by", { date: words });
}

/** Plan 279's panel: Reply on a question, and on a to-do done by replying ("Call the surgery" offers none). */
export const offersReply = (item: Pick<AiSummaryItem, "kind" | "byReply">): boolean => ANSWERED.has(item.kind) && !(item.kind === "action" && item.byReply === false);

/** Plan 476: the reader's asks are the card's second read, in medium; a day to keep, what's owed and what's settled aren't. */
const asks = (kind: AiSummaryItem["kind"]): boolean => kind === "action" || kind === "question";

/**
 * A row: its words on the paragraph's edge (plan 162), its day after them, muted, and what can be done with it at its end
 * or wrapped under it. Plan 476 (the council): no kind before it ("Tristin asks ·", "To do ·", "Date ·" made five edges
 * and read as a form); a question ends in "?", a to-do starts with a verb. The kind is still said to a screen reader and
 * kept in Copy. "Waiting on" is the one lead-in left: without it "Dan: the signed contract" reads as Dan's to-do.
 */
function Item({ item, from, source, reply }: { item: AiSummaryItem; from: MessageDetail | undefined; source: string | null; /** this row holds the card's one Reply */ reply: boolean }) {
  const due = dueWords(item);
  // plan 476: whose message it was, now that no label names the asker (Codex's critique 12: its words may truncate, its
  // name never does)
  const go = source !== null && (
    <Button variant="ghost" size="sm" data-testid="summary-item-open" aria-label={source} className={cn("max-w-full px-2 text-muted-foreground hover:text-foreground", !reply && "-ms-2")} onClick={() => revealSummaryMessage(item.messageId)}>
      <span className="truncate">{source}</span>
      <ArrowRight aria-hidden />
    </Button>
  );
  return (
    <li data-testid="summary-item" data-kind={item.kind} data-message-id={item.messageId} className="text-sm">
      {/* plan 162 (after ai162-r05): the controls end the item's own line when they fit, and wrap under its words, at their
          edge, when they don't (a line of their own under every item took half the reader at 1100: three reports) */}
      <div className="flex flex-wrap items-center gap-x-3">
        <p className="min-w-0 wrap-anywhere" data-testid="summary-item-text">
          {item.kind === "waiting" ? (
            <span className="text-muted-foreground" data-testid="summary-item-kind">{`${t("summary.kind.waiting")} `}</span>
          ) : (
            <span className="sr-only" data-testid="summary-item-kind">{`${t(`summary.kind.${item.kind}`)}: `}</span>
          )}
          <span className={cn("text-foreground", asks(item.kind) && "font-medium")}>{item.text}</span>
          {/* plan 279's panel, round 2 (all seven): the row's day, unless its words already give it */}
          {due && <span className="text-muted-foreground" data-testid="summary-item-due">{` · ${due}`}</span>}
        </p>
        {(reply || go) && (
          <div className="flex min-w-0 flex-wrap items-center gap-1" data-testid="summary-item-controls">
            {reply && <SummaryReply testId="summary-item-reply" />}
            {go && from ? (
              <Tooltip>
                <TooltipTrigger render={go} />
                <TooltipContent data-testid="summary-item-source" side="bottom" align="start">{`${from.from.name || from.from.email} · ${messageDate(from.date)}`}</TooltipContent>
              </Tooltip>
            ) : go}
          </div>
        )}
      </div>
    </li>
  );
}

/**
 * The card's one Reply (plan 476: one per card; two rows each with its own opened the same reply). Plan 162 (after
 * ai162-r03): an ordinary reply, as R is: the item is their question, not the user's answer, so it isn't put in ⌘J as the
 * instruction; (after ai162-r04) quiet, in the ink, its glyph on the words' edge.
 */
function SummaryReply({ testId }: { testId: string }) {
  return (
    <Button variant="ghost" size="sm" data-testid={testId} data-summary-reply className="-ms-2 px-2 text-foreground" onClick={() => replyFromItem()}>
      <Reply aria-hidden />
      {t("actions.reply")}
    </Button>
  );
}

/** plan 181: 20 px before the conversation */
const CARD = `${AI_CARD} mb-5`;
const GLYPH = AI_GLYPH;

/** The summary as one text, its items under it, for Copy. */
export function summaryText(summary: Pick<AiSummary, "summary" | "items">): string {
  return [summary.summary.trim(), ...summary.items.map((i) => `${t(`summary.kind.${i.kind}`)}: ${i.text}`)].join("\n");
}

/** Plan 210 (iteration 3, Codex revision 10): what it asks of you that the reader's line already says isn't said twice. */
const ASKED = new Set<AiSummaryItem["kind"]>(["action"]);

/**
 * Plan 279 (the owner: "list first only"): with a since, the rows citing a message from where it starts come first, each
 * group in its own order; no word or mark says so. The rows are the whole conversation's in both views, and don't move.
 */
export function newFirst<I extends Pick<AiSummaryItem, "messageId">>(items: readonly I[], messages: readonly Pick<MessageDetail, "id">[], from: number | null): I[] {
  const start = from === null ? -1 : messages.findIndex((m) => m.id === from);
  if (start < 0) return [...items];
  const isNew = (i: I) => messages.findIndex((m) => m.id === i.messageId) >= start;
  return [...items.filter(isNew), ...items.filter((i) => !isNew(i))];
}

/** Plan 279: the since's control, worded by its first message's calendar day ("Since Nov 3", "Since yesterday"). */
function sinceLabel(at: number): string {
  const day = calendarDay(at);
  return "date" in day ? t("summary.view.since", { date: day.date }) : t(day.day === "today" ? "summary.view.sinceToday" : "summary.view.sinceYesterday");
}

type View = "since" | "whole";

function Ready({ summary, messages, said }: { summary: AiSummary; messages: readonly MessageDetail[]; said: readonly SaidLine[] }) {
  const open = useSummaries((s) => s.open);
  const mine = useApp((s) => s.accounts).map((a) => a.email);
  return <SummaryCardView summary={summary} messages={messages} said={said} open={open} mine={mine} />;
}

/**
 * The ready card from props alone (plan 297: the setup step draws it with a sample summary): `open` is whether summaries
 * show open (`useSummaries`'s), `mine` the accounts' addresses. Which view a since shows is its own.
 */
export function SummaryCardView({ summary, messages, said = [], open, mine }: { summary: AiSummary; messages: readonly MessageDetail[]; /** the reader's shown lines (plan 210, iteration 3; plan 476: as drawn, with their day) */ said?: readonly SaidLine[]; open: boolean; mine: readonly string[] }) {
  // plan 279: where the new mail starts, while that message is here (trashed since, it isn't: Codex code review 7)
  const start = summary.since ? messages.find((m) => m.id === summary.since!.from && !m.isTrash && !m.isSpam) : undefined;
  // what's new opens first, every time (the choice isn't kept), and again when a newer summary replaces this one: held
  // with the summary it was made for, so nothing remounts under the keyboard (Codex code review 9)
  const [view, setView] = useState<{ at: number; view: View }>({ at: summary.generatedAt, view: "since" });
  // an empty text still puts the new mail's rows first (Codex code review 5); only a text gets its view
  const since = start && summary.since?.text ? summary.since : null;
  const chosen: View = since ? (view.at === summary.generatedAt ? view.view : "since") : "whole";
  const text = chosen === "since" && since ? since.text : summary.summary;
  const all = newFirst(summary.items, messages, start ? start.id : null);
  // in this view only: the summary itself (and Copy) keeps every item. Plan 476: nor a date row the screen already
  // shows, by the lines above or by every text the card can show (so both views keep the same rows)
  const tasks = said.map((s) => s.text);
  const items = all.filter((i) => (!ASKED.has(i.kind) || !repeatsItem(i.text, tasks)) && !shownElsewhere(i, said));
  const place = replyPlace(items.filter(offersReply).length);
  // plan 476: two rows listed get a marker each, hung in the inset so every row's words keep the paragraph's edge
  const listed = items.length >= 2;
  // plan 476 (Codex's critique 11, code review 10): the rows change as the reader's lines arrive, and the one Reply moves
  // (on its row, or after the list); focus on a control that went moves to the Reply, else to the card's title, never to
  // the page. Only while it's really here: a click away blurs with the control still in place
  const block = useRef<HTMLDivElement>(null);
  const hadFocus = useRef(false);
  const rows = `${place}|${items.map((i) => `${i.messageId}:${i.kind}:${i.text}`).join("|")}`;
  useLayoutEffect(() => {
    if (!hadFocus.current || document.activeElement !== document.body) return;
    const card = block.current?.closest<HTMLElement>("[data-testid=summary-block]");
    (block.current?.querySelector<HTMLElement>("[data-summary-reply]") ?? card?.querySelector<HTMLElement>("[data-testid=summary-toggle]"))?.focus({ preventScroll: true });
  }, [rows]);
  return (
    <Collapsible open={open} onOpenChange={setSummaryOpen} data-testid="summary-block" data-state="ready" className={CARD}>
      {/* plan 181: one row, open or closed: the name (its chevron beside it, the trigger as wide as its words), then Copy at
          its end, where a footer row of its own used to be */}
      <div className={cn(AI_HEADER, AI_INSET, "py-0")}>
        <CollapsibleTrigger data-testid="summary-toggle" className="h-11 w-auto gap-2 rounded-sm px-0 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground [&_[data-slot=collapsible-chevron]]:ms-0">
          <span className={AI_TITLE}>{t("summary.label")}</span>
        </CollapsibleTrigger>
        <div className="-me-1.5 ms-auto flex items-center gap-0.5" data-testid="summary-tools">
          {/* plan 162: Copy is quiet; plan 181: its glyph alone, named, with a tooltip */}
          {/* plan 279: what's on screen, its paragraph and every row */}
          <AiCopyButton iconOnly text={() => summaryText({ summary: text, items: all })} failed={t("summary.copyFailed")} testId="summary-copy" />
        </div>
      </div>
      {/* plan 162 (after ai162-r04): closing, the words fade as the card closes, so no half-cut line shows on the way */}
      <CollapsiblePanel className="mx-0 px-0 transition-[height,opacity] data-ending-style:opacity-0 data-starting-style:opacity-0">
        {/* the padding inside the panel: a padded panel can't ease down to 0 */}
        <div ref={block} className={AI_PAD} onFocusCapture={() => { hadFocus.current = true; }} onBlurCapture={(e) => { if (e.relatedTarget || (e.target as Node).isConnected) hadFocus.current = false; }}>
          {/* plan 279 (Codex and Fable reviews): the panel's first line, on the paragraph's edge, not the header (two labels
              don't fit beside the title, Copy and who wrote it); it closes with the card. Swapped in place: the rows stay */}
          {since && start && (
            <ToggleGroup aria-label={t("summary.view")} variant="segmented" size="sm" value={[chosen]} onValueChange={(v: string[]) => v[0] && setView({ at: summary.generatedAt, view: v[0] as View })} className="mb-2 max-w-full" data-testid="summary-view">
              <ToggleGroupItem value="since" data-testid="summary-view-since" className="min-w-0 px-2.5 text-xs">
                {sinceLabel(start.date)}
              </ToggleGroupItem>
              <ToggleGroupItem value="whole" data-testid="summary-view-whole" className="min-w-0 px-2.5 text-xs">
                {t("summary.view.whole")}
              </ToggleGroupItem>
            </ToggleGroup>
          )}
          {/* plain text, never HTML: a model's markup has no way in. Plan 162: the card's width (the measure left a dead column) */}
          <p data-testid="summary-text" data-view={chosen} className="max-w-(--read-max) text-sm leading-relaxed wrap-anywhere whitespace-pre-line text-pretty">
            {text}
          </p>
          {items.length > 0 && (
            <ul className={cn("mt-2 max-w-(--read-max)", listed ? "list-disc space-y-1.5 marker:text-muted-foreground" : "list-none")} data-testid="summary-items" data-listed={listed || undefined}>
              {items.map((item) => <Item key={`${item.messageId}:${item.kind}:${item.text}`} item={item} from={messages.find((m) => m.id === item.messageId)} source={messageSource(messages, item.messageId, mine)} reply={place === "row" && offersReply(item)} />)}
            </ul>
          )}
          {place === "list" && <div className="mt-1.5"><SummaryReply testId="summary-reply" /></div>}
        </div>
      </CollapsiblePanel>
    </Collapsible>
  );
}

/** The card's other states, its header's size: what's happening, and what the user can do about it. */
function Line({ state, status, icon, actions, children }: { state: string; status?: boolean; icon?: React.ReactNode; actions?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div data-testid="summary-block" data-state={state} role={status ? "status" : undefined} className={cn(CARD, AI_INSET, "flex min-h-11 items-start gap-2 py-3 text-sm text-muted-foreground")}>
      <div className="flex min-w-0 flex-1 flex-wrap gap-x-3 gap-y-1">
        {/* its own width: a short status keeps its action on the row, and a long one sends it below. Plan 181 (the owner): no
            mark; a working card's spinner follows its words, so they start where the summary's title will (Codex review) */}
        <span className="min-w-0 flex-auto wrap-anywhere">
          {children}
          {icon && <span className="ms-2 inline-flex align-[-0.2em]">{icon}</span>}
        </span>
        {/* the 28 px buttons (plan 161: the AI suggestions' one height) reach 4 px past the 20 px line, as the header's height holds them */}
        {actions && <span className="-my-1 ms-auto flex shrink-0 items-center gap-1.5 text-foreground">{actions}</span>}
      </div>
    </div>
  );
}

const openAiSettings = () => openSettings("ai");

/**
 * Plan 132 §6 and plan 148: a thread's summary, on a card between the header and the conversation, so it never reads
 * as part of the mail. It appears only when there's something to say; nothing for pending or failed (Settings says
 * why), and nothing in spam or trash.
 */
export default function ThreadSummary({ detail, said = [] }: { detail: ThreadDetail; /** the reader's shown lines (plan 210, iteration 3; plan 476) */ said?: readonly SaidLine[] }) {
  const threadId = detail.thread.id;
  const ui = useSummaries((s) => s.byThread.get(threadId));
  const ai = useApp((s) => s.settings?.ai);
  // any change of the messages or their bodies may change what the backend can show
  // (plan 279: and whether each is in the trash: a trashed message changes what's shown, a since's start among them)
  const sources = detail.messages.map((m) => `${m.id}:${m.bodyState}:${m.isTrash ? 1 : 0}`).join(",");
  useEffect(() => {
    void loadSummary(threadId);
    bodyArrivedForSummary(threadId);
  }, [threadId, sources]);
  // Stop goes away with the state it's in: focus stays with the block (its next control), or when that went too, the
  // toolbar's button that started it; never on the page. Only while it's really here: a click away blurs with no
  // relatedTarget, just as a removed control does, so a later change must not pull focus back from wherever the user went.
  const block = useRef<HTMLElement>(null);
  const hadFocus = useRef(false);
  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (!block.current?.contains(e.target as Node)) hadFocus.current = false;
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, []);
  useLayoutEffect(() => {
    if (!hadFocus.current || document.activeElement !== document.body) return;
    hadFocus.current = false;
    const next = block.current?.querySelector<HTMLElement>("button") ?? document.querySelector<HTMLElement>("[data-summarize]");
    next?.focus({ preventScroll: true });
  }, [ui?.kind]);
  // plan 188: a summary that was being written and is ready says so, once (never its words as they stream)
  const wasRunning = useRef(false);
  useEffect(() => {
    if (ui?.kind === "ready" && wasRunning.current) announce(t("summary.ready"));
    wasRunning.current = ui?.kind === "running";
  }, [ui?.kind]);
  if (!summarizable(detail.thread)) return null;
  const onFocusCapture = () => { hadFocus.current = true; };
  const onBlurCapture = (e: React.FocusEvent) => { if (e.relatedTarget) hadFocus.current = false; };
  const content = (() => {
    switch (ui?.kind) {
      case "ready":
        return <Ready summary={ui.summary} messages={detail.messages} said={said} />;
      case "running":
        return (
          <Line
            state="running"
            status
            icon={<Spinner aria-hidden className={GLYPH} />}
            actions={
              // plan 162 (after ai162-r03): Esc stops it, as it stops ⌘J and Ask, and says so
              <Button size="sm" variant="ghost" data-testid="summary-stop" aria-keyshortcuts="Escape" onClick={() => stopSummary(threadId)}>
                {t("summary.stop")}
                <Shortcut keys="escape" className="ms-0.5" />
              </Button>
            }
          >
            {t("summary.running")}
          </Line>
        );
      case "failed":
        // plan 279's panel: new mail's summary couldn't be made (Margaret's house sale): said plainly, with Try again
        return (
          <Line
            state="failed"
            actions={
              <Button size="sm" variant="outline" data-testid="summary-retry" onClick={() => { dismissSummary(threadId); void summarize(threadId); }}>
                {t("summary.tryAgain")}
              </Button>
            }
          >
            {t("summary.failed")}
          </Line>
        );
      case "waitingBody":
        return (
          <Line state="waiting" status>
            {t("summary.downloading")}
          </Line>
        );
      case "noProvider":
        return (
          <Line
            state="no-provider"
            actions={
              <Button size="sm" variant="outline" data-testid="summary-settings" onClick={() => { dismissSummary(threadId); openAiSettings(); }}>
                {t("common.settings")}
              </Button>
            }
          >
            {t("summary.noProvider")}
          </Line>
        );
      case "error": {
        // plan 161, pass 2: the one AI error (ai-card): plain words, never an address, Try again and AI settings
        // the summary's own provider (a task choice, or OpenAI's default), not always Settings' first row (Codex review)
        const target = ai ? routeOf("summary", ai) : null;
        const copy = aiErrorCopy({ message: ui.message, kind: ui.errorKind, key: ui.key }, target && target.provider !== "none" ? errorTarget(target.provider, ai) : null);
        return (
          <div data-testid="summary-block" data-state="error" className={cn(CARD, AI_INSET, "flex min-h-11 py-3")}>
            <AiErrorNotice
              copy={copy}
              textTestId="summary-error"
              actions={
                <span className="-my-1 flex items-center gap-1.5">
                  <Button size="sm" variant="outline" data-testid="summary-retry" onClick={() => { dismissSummary(threadId); void summarize(threadId, { again: ui.again }); }}>
                    {t("summary.tryAgain")}
                  </Button>
                  {copy.settings && (
                    <Button size="sm" variant="ghost" className="text-muted-foreground hover:text-foreground" data-testid="summary-error-settings" onClick={() => { dismissSummary(threadId); openAiSettings(); }}>
                      {t("ai.error.settings")}
                    </Button>
                  )}
                </span>
              }
            />
          </div>
        );
      }
      default:
        return null;
    }
  })();
  if (!content) return null;
  // plan 188: a region named Summary, as Reply ready and the follow-ups are, so the rotor finds it
  return <section ref={block} aria-label={t("summary.label")} data-summary-card onFocusCapture={onFocusCapture} onBlurCapture={onBlurCapture}>{content}</section>;
}
