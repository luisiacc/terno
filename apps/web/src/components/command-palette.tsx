import { selectionInstead } from "~/lib/page-of";
import { bodyFocus, chordOf, DIGEST_ROW_ID, rowMatchOf, senderParts, shortcutsFor, type Command as KeyCommand, type RowMatch, type ThreadSummary } from "@terno/core";
import { conversationKeys } from "~/lib/conversation-keys";
import { findHost, openFind } from "~/lib/reader-find";
import { focusAccount, goToAccount, goToFolder } from "~/lib/account-folders";
import { goToSpace, spaceKey, switchableSpaces, windowAccountList, windowAccounts } from "~/lib/spaces";
import { normalizeText, remindPresets, separatesTabs, snippetPreview, tabsOf, type CategoryColor, type ReminderKind, type Snippet, type Space } from "@terno/core";
import { t, type TextKey } from "@terno/i18n";
import { CategoryDot } from "@terno/ui/components/category-dot";
import { cn } from "@terno/ui/lib/utils";
import { Chip } from "@terno/ui/components/chip";
import { Command, CommandDescription, CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandShortcut } from "@terno/ui/components/command";
import { Archive, CalendarDays, MessageSquareText, AtSign, Info, Ban, AlarmClock, AlarmClockOff, ListChecks, BookmarkPlus, CalendarClock, CheckCheck, CircleCheck, Clock, Copy, FileDown, Focus, FolderInput, Forward, Keyboard, Link, Mail, MailOpen, Moon, OctagonAlert, Palette, Paperclip, Pin, PinOff, PinTop, Inbox, Layers, ListFilter, Mails, PenLine, Plus, Printer, RefreshCw, Reply, ReplyAll, RotateCw, Route, Search, Send, Settings2, AiMark, Star, Sun, Tag, NotepadText, Trash2, Undo2, Users } from "@terno/ui/icons";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { fitWholeRows, markMore } from "@terno/ui/lib/whole-rows";
import { act, openCompose, targetRows, toggleStar, undoLast } from "~/lib/actions";
import { pinThreads, unpinThreads } from "~/lib/pins";
import { usePins } from "~/state/pins";
import { addScopeToCategory, addToCategory, isExclusivelyIn, moveToCategory } from "~/lib/categorize";
import { currentTargets, endSelection, isMac, selectAll } from "~/lib/select";
import { imeKey } from "~/lib/ime-escape";
import { updateAppearance, useAppearance } from "~/lib/appearance";
import { copyOpenThread } from "~/lib/copy-thread";
import { copyOpenThreadLink, MAIL_LINKS_OFFERED } from "~/lib/copy-mail-link";
import { printCommand } from "~/lib/print-open";
import { setCategoryArchive, setListFilter, toggleUnreadFilter } from "~/lib/unread";
import { activeFilter, archivable, inCategoryArchive, isUnreadOnly, offersFilter } from "~/lib/unread-filter";
import { DESIGNS } from "@terno/ui/designs/index";
import { designName } from "~/lib/design";
import { aiFeaturesOffered, aiHidden, aiReady, askOffered, followupsOffered, summariesOffered, todayOffered } from "~/lib/ai";
import { visit } from "~/lib/going";
import { openPeople } from "~/lib/people";
import { useCanDraft } from "~/lib/ai-draft-state";
import { openAiDraft } from "~/lib/ai-draft";
import { checkForUpdates, installUpdate, useHasUpdates, useUpdates } from "~/lib/updates";
import { englishWords as english } from "~/lib/palette-words";
import { askExcerpts, bodyLine, excerptsWanted, shownSender } from "~/lib/palette-mail";
import { getApp, inArchiveList, setApp, useApp, ownList, shownSurface } from "~/state/app";
import { CalendarAnswers } from "~/calendar/answers";
import { calendar, calendarCommands } from "~/calendar/state";
import { addItemToCalendar, calendarItemOf, canMakeEventFromMail, newEventFromMail } from "~/calendar/from-mail";
import { insertFreeTimes, useFreeTimes } from "~/calendar/free-times";
import { freeTimeText, weekdayLong } from "@terno/client/calendar/format";
import { setSurface } from "~/lib/surface";
import { openSettings } from "~/lib/settings-place";
import { openFeedback } from "~/state/feedback";
import { openRemind, presetLabel, presetWhen, setReminder, clearReminder, useReminders } from "~/lib/reminders";
import { useReaderHeld, useToday, useTodayTask, type FeedRow } from "~/state/today";
import { actOnReaderItem, actOnTodayRow, openLater, openReaderLater, remindLimit } from "~/lib/today-task";
import { readerText, type ReaderItem } from "~/lib/reader-items";
import { historySentence, todaySentence } from "~/lib/today-sentence";
import { handTo, othersOfTask, seenOfReaderItem, seenOfTask } from "~/lib/hand-to";
import { draftCommands, type DraftCommands } from "~/lib/draft-commands";
import { isInstruction } from "~/lib/imperative";
import { retireTip, showTipsAgain } from "~/lib/tips";
import { DefaultAction } from "~/calendar/default-action";
import { defaultCommand } from "~/calendar/default-command";
import { askFrom, NEW_QUESTION_KEYS, paletteBack, handBackKeysNow, paletteFrom, paletteKeys, paletteReturn, returnPaletteFocus, setPalettePage, useAskRow, usePalettePage } from "~/lib/palette-open";
import { askChosen } from "~/lib/ask";
import { loadSnippets, newSnippetId, useSnippets } from "~/lib/snippets";
import { insertSnippetInto, newMessageFromSnippet, saveDraftAsSnippet } from "~/lib/snippet-insert";
import { openSnippetEditor } from "~/lib/snippet-editor-state";
import { arrange, itemValue, namesCommand, overCalendar, words, type PaletteCommand, type PaletteGroup, type PalettePage } from "~/lib/palette-commands";
import { noteUse, readUsage, type Usage } from "~/lib/palette-usage";
import { focusSearchField, reply } from "~/lib/keyboard";
import { listDate } from "~/lib/format";
import { ownAddresses, reachesSeveral } from "~/lib/compose-fields";
import { draftIndex, useDrafts } from "~/lib/drafts";
import { openThread as openConversation, usePage } from "~/lib/page";
import { client } from "~/rpc/connection";
import { summarizable, summarize } from "~/lib/summaries";
import { useThread } from "~/state/threads";
import { createCategory } from "./category-picker";
import { snack } from "~/lib/snack";
import { settingsTabs } from "./settings/tabs";
import AskPages from "./ask-page";
import { Marked } from "./match-mark";

const NONE: readonly never[] = [];
const NO_SPACES: Space[] = [];
/** plan 158: a row's key is the binding the keyboard answers to (the shortcuts sheet's first), drawn as everywhere else */
const keysOf = (command: KeyCommand): string | undefined => shortcutsFor(command, undefined, isMac)[0];
const NO_USAGE: Usage = new Map();
/** how long a draft command waits for focus to come back into its composer */
const DRAFT_FOCUS_MS = 300;

/** A command's synonyms: the language's own, and in another language the English ones too (matched, not shown). */
type AliasKey = Extract<TextKey, `palette.alias.${string}`>;
type FilterKey = "palette.showAll" | "palette.showUnread" | "palette.showArchived" | "palette.hideArchived" | "palette.showPeople" | "palette.showWaiting" | "palette.showAttachments" | "palette.showStarred";
const synonyms = (key: AliasKey, label: string[] = []) => ({ aliases: words(t(key)), keywords: [...label, ...english(key).flatMap(words)] });

/**
 * A draft command runs once the palette has closed and focus is back in that
 * composer (or soon after): only if nothing else happened meanwhile (another
 * dialog, another conversation or new message, the draft gone or replaced).
 */
function runInDraft(key: string, fn: (c: DraftCommands) => void) {
  const commands = draftCommands(key);
  if (!commands) return;
  const { selectedId, compose } = getApp();
  let done = false;
  const go = () => {
    if (done) return;
    done = true;
    document.removeEventListener("focusin", onFocus, true);
    clearTimeout(timer);
    const s = getApp();
    if (draftCommands(key) !== commands || s.dialog !== null || s.selectedId !== selectedId || s.compose !== compose) return;
    fn(commands);
  };
  const onFocus = (e: FocusEvent) => {
    if ((e.target as Element | null)?.closest?.(`[data-testid=composer][data-draft-key="${CSS.escape(key)}"]`)) go();
  };
  document.addEventListener("focusin", onFocus, true);
  const timer = setTimeout(go, DRAFT_FOCUS_MS);
}

const HEADINGS: Record<PaletteGroup, (count: number) => string | undefined> = {
  draft: () => t("palette.group.draft"),
  // (plan 210, iteration 5: the item's own words, drawn where the groups are)
  item: () => undefined,
  recent: () => t("palette.group.recent"),
  conversation: (count) => t("palette.group.conversation", { count }),
  start: () => undefined,
  goTo: () => t("palette.group.goTo"),
  actions: () => t("palette.group.actions"),
  settings: () => t("common.settings"),
  move: () => t("category.picker.moveTitle"),
  addTo: (count) => t("palette.group.addTo", { count }),
  remindAlways: () => t("remind.kind.always"),
  remindNoReply: () => t("remind.kind.noReply"),
  remindClear: () => undefined,
  snippets: () => t("palette.group.snippets"),
  snippetsManage: () => undefined,
  freeTimes: () => t("palette.group.freeTimes"),
};

/** how long typing rests before mail is asked for, and the most rows it offers (the list has the rest) */
const MAIL_MS = 120;
const MAIL_ROWS = 20;
/** plan 331: the rows the found mail shows at once; the rest scroll in its own box */
const MAIL_SHOWN = 5;

/**
 * Plan 158: the conversations a query finds, for the palette to go straight to one. The search the list runs (at 50k+
 * threads in both stores it answers within its gates), asked once typing rests; a stale answer is dropped and the rows
 * on screen stay until a new one comes, so the panel doesn't flicker. Spam and Trash stay out: a search of its own still
 * looks there, but nothing offers their mail unasked.
 */
const NO_IDS: ReadonlySet<number> = new Set();

type FoundMail = { query: string; match: RowMatch | null; rows: readonly ThreadSummary[]; excerpts: ReadonlyMap<number, string> };
const NO_EXCERPTS: ReadonlyMap<number, string> = new Map();

function useFoundMail(query: string, on: boolean, accountId: number | null, filter: ReturnType<typeof activeFilter>): FoundMail | null {
  const [found, setFound] = useState<(FoundMail & { space: string }) | null>(null);
  // plan 326: in a space, its mail only (another space is another answer: what was found goes)
  const space = useApp(spaceKey);
  const asks = on && query.length >= 2;
  useEffect(() => {
    if (!asks) {
      setFound(null);
      return;
    }
    let alive = true;
    const timer = setTimeout(() => {
      const accounts = accountId === null ? windowAccounts(getApp()) : undefined;
      void client.call("threads.search", { query, limit: MAIL_ROWS * 2, accountId: accountId ?? undefined, ...(accounts && { accounts: [...accounts] }), filter }).then(
        (page) => {
          if (!alive) return;
          const rows = page.items.filter((r) => !r.inSpam && !r.inTrash).slice(0, MAIL_ROWS);
          const match = rowMatchOf(query);
          setFound({ query, space, match, rows, excerpts: NO_EXCERPTS });
          // plan 331: the rows show at once; the sentence a row's body matched in follows, for the rows that can't say why,
          // a few at a time from the top (one ask at a time: the lane is latest-wins)
          void askExcerpts(
            excerptsWanted(match, rows),
            (threadIds) => client.call("threads.excerpts", { query, threadIds, lane: "palette" }).then((r) => r.excerpts),
            () => alive,
            (got) => setFound((f) => (f?.rows === rows ? { ...f, excerpts: new Map([...f.excerpts, ...got.map((e) => [e.threadId, e.text] as const)]) } : f)),
          );
        },
        () => alive && setFound(null),
      );
    }, MAIL_MS);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [query, asks, accountId, filter, space]);
  return found?.space === space ? found : null;
}

/** The list's mark, its wash a step lighter on the panel (25% fails AA on a dark one) and lighter still on the chosen row (contrast.ts) */
const PALETTE_MARK = "bg-star/20 group-data-selected/command-item:bg-star/14";

/** How far into the body line its first match may stand: it shares the row with the sender and the subject. */
const BODY_LEAD = 20;

/**
 * Plan 331: a found conversation, marked where it matched: its sender, its subject, and when neither says why, the body's
 * words that do (muted, as the subject, the match in the list's mark).
 */
function FoundMailWords({ row, match, excerpt }: { row: ThreadSummary; match: RowMatch | null; excerpt: string | undefined }) {
  const body = bodyLine(match, row, excerpt);
  // the words take what the account and the date leave (so the row never runs past its edge); inside, the sender keeps
  // its width up to a cap and the body line has a floor, so the subject gives way first (flex shrinks all at once)
  return (
    <span className="flex min-w-0 flex-1 items-center gap-2">
      <span className={cn("shrink-0 truncate", body ? "max-w-[30%]" : "max-w-[50%]")}><Marked text={shownSender(row)} needles={undefined} parts={senderParts(match, shownSender(row), row.fromEmail)} testId="palette-match" className={PALETTE_MARK} /></span>
      <span className="min-w-0 truncate font-normal text-muted-foreground">{row.subject ? <Marked text={row.subject} needles={match?.subject} testId="palette-match" className={PALETTE_MARK} /> : t("common.noSubject")}</span>
      {body && match && (
        <span data-testid="palette-mail-body" className="min-w-[50%] flex-1 truncate font-normal text-muted-foreground">
          <Marked text={bodyFocus(body, match, [shownSender(row), row.subject], BODY_LEAD)} needles={match.body} testId="palette-match" className={PALETTE_MARK} />
        </span>
      )}
    </span>
  );
}

/** The conversation the actions under it change: its subject in the ink, who it's from muted (one line, the subject first to go) */
/**
 * Plan 210 (iteration 5, R7): the What matters item in hand, by its own words (the feed's sentence, the reader's line's
 * words), over its Done, Later, Change…, Hand to… and Remove: what they act on, said before the email's actions.
 */
function ItemHeading({ words }: { words: string }) {
  return (
    <span className="block min-w-0 truncate text-foreground" data-testid="palette-item">
      {words}
    </span>
  );
}

/**
 * A feed row's words, as the feed says them, with what else its acts take (plan 537: `TodayWhy.with`); a history line or a
 * held row has no task, so none.
 */
const rowWords = (row: FeedRow | undefined): string | null =>
  row?.entry ? [todaySentence(row.entry), ...(row.entry.why.with && row.task?.also ? [row.task.also] : [])].join(" ") : null;

/** The reader's chosen item, in the feed's words: a promise of yours as "You said you'd …", an alert as the email's word. */
const readerWords = (item: ReaderItem): string => historySentence({ kind: item.source === "dated" ? item.row.kind : "promise", text: readerText(item), thread: { subject: "" } as ThreadSummary });

/** Plan 210 (iteration 5, R7): the words that name the item's own Later, which Remind me stops answering to while it's in hand. */
const notLater = (list: readonly string[]): string[] => {
  const later = new Set([t("palette.todayLater"), ...english("palette.todayLater")].map(bareWord));
  return list.filter((w) => !later.has(bareWord(w)));
};
const bareWord = (w: string): string => normalizeText(w.replace(/…$/u, "")).trim();

function TargetHeading({ row }: { row: ThreadSummary }) {
  return (
    <span className="flex min-w-0 items-baseline gap-1.5" data-testid="palette-target">
      <span className="min-w-0 truncate text-foreground">{row.subject || t("common.noSubject")}</span>
      <span className="shrink-0">{t("palette.targetFrom", { name: row.fromName || row.fromEmail })}</span>
    </span>
  );
}

/**
 * Plan 331: the found mail is a list of its own, MAIL_SHOWN rows tall, the rest a scroll away (the arrows bring the chosen
 * row into view): no scrollbar, the palette list's fade at its foot while rows wait below. A new answer starts at its top.
 */
function FoundMailScroll({ rows, children }: { rows: readonly ThreadSummary[]; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.scrollTop = 0;
    // a row chosen while the answer was on its way, and still in it, stays in view (Enter opens what's seen)
    el.querySelector("[cmdk-item][aria-selected=true]")?.scrollIntoView({ block: "nearest" });
    markMore(el);
  }, [rows]);
  return (
    // as tall as MAIL_SHOWN rows (a palette row is h-8 in every design); relative: its rows' offset parent, so the
    // palette's whole-row fit measures them where they rest (fitWholeRows)
    <div ref={box} data-testid="palette-mail-list" onScroll={(e) => markMore(e.currentTarget)} style={{ maxHeight: `calc(var(--spacing) * 8 * ${MAIL_SHOWN})` }} className="no-scrollbar relative overflow-y-auto data-more:[mask-image:linear-gradient(to_top,transparent,black_0.375rem)]">
      {children}
    </div>
  );
}

/**
 * Plan 162 (after ai162-r04): Ask is a column bounded by the window (its top at 18%, a margin under it): its answer gives
 * up height first, so its header, follow-up box and keys are always whole. It ran past a 1100x700 window.
 */
const ASK_FITS = "flex flex-col max-h-[calc(82dvh-1rem)]";

const TABBABLE = "button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]";

/** The dialog's own field (the palette's input, or Ask's follow-up box), else its first control. */
const paletteHome = (): HTMLElement | null => {
  const dialog = document.querySelector<HTMLElement>("[data-slot=dialog-content]");
  return dialog?.querySelector<HTMLElement>("[data-ask-followup]:not(:disabled), [cmdk-input]:not(:disabled)") ?? dialog?.querySelector<HTMLElement>("button:not(:disabled), [tabindex='0']") ?? null;
};

/**
 * Plan 162 (after ai162-r04): the app behind the scrim never takes the keys while the palette is open. A control that
 * goes from under focus (New question, Previous AI questions) dropped it to <body>, and Tab then walked the sidebar behind;
 * the keys come back to the dialog's field instead, whichever page it's on.
 */
function useKeysInPalette(open: boolean): void {
  useEffect(() => {
    if (!open) return;
    const behind = (el: EventTarget | null) => el instanceof Node && document.getElementById("root")?.contains(el) === true;
    const onFocus = (e: FocusEvent) => {
      // the store's state now, not this effect's: closing hands the keys back at once, before React removes this (Codex review)
      if (getApp().dialog !== "palette") return;
      if (behind(e.target)) paletteHome()?.focus({ preventScroll: true });
    };
    // Tab and ⇧Tab go round the dialog's own controls: past its last, its first (it stepped out to <body>, then the app)
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Tab" || e.defaultPrevented) return;
      const dialog = document.querySelector<HTMLElement>("[data-slot=dialog-content]");
      if (!dialog) return;
      const stops = [...dialog.querySelectorAll<HTMLElement>(TABBABLE)].filter((el) => el.tabIndex >= 0 && !el.closest("[inert]") && el.getClientRects().length > 0);
      const at = document.activeElement;
      const inside = at instanceof HTMLElement && dialog.contains(at);
      const first = stops[0];
      const last = stops.at(-1);
      if (!first || !last) return;
      const to = !inside ? (e.shiftKey ? last : first) : e.shiftKey && at === first ? last : !e.shiftKey && at === last ? first : null;
      if (!to) return;
      e.preventDefault();
      to.focus({ preventScroll: true });
    };
    document.addEventListener("focusin", onFocus, true);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("focusin", onFocus, true);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [open]);
}

export function CommandPalette() {
  const open = useApp((s) => s.dialog === "palette");
  // closed means idle: no re-render for category or account changes
  const categories = useApp((s) => (open ? s.categories : NONE));
  // plan 326: the window's accounts (a space's alone), and the spaces to switch to
  const accounts = useApp((s) => (open ? windowAccountList(s) : NONE));
  const spaces = useApp((s) => (open ? switchableSpaces(s) : NO_SPACES));
  const spaceId = useApp((s) => (open ? s.spaceId : null));
  const soloName = useApp((s) => (open && s.soloAccountId !== null ? (s.accounts.find((a) => a.id === s.soloAccountId)?.displayName ?? null) : null));
  // plan 475: Calendar shown (Mail kept under it): its commands, and none on the hidden mail's selection
  const calendarOn = useApp((s) => open && s.settings?.calendarEnabled === true);
  const inCalendar = useApp((s) => open && shownSurface(s) === "calendar");
  const mailOpen = open && !inCalendar;
  // what the actions and "Add to" apply to: all N of a view, the checked threads, else the selected one
  const targets = useApp((s) => (mailOpen ? (s.scope ? s.scope.count : s.checked.size ? s.checked.size : s.selectedId !== null ? 1 : 0) : 0));
  // printing takes the conversation the reader shows (one, with no new message in the pane)
  const printable = useApp((s) => mailOpen && s.selectedId !== null && !selectionInstead(s) && s.compose === null);
  const onDigest = useApp((s) => s.selectedId === DIGEST_ROW_ID);
  // plan 458: a conversation on screen (in List, only on its page: a row still selected under the list isn't one)
  const mailPage = usePage();
  const split = useAppearance((s) => s.layout !== "list");
  const conversationShown = split || mailPage === "thread";
  // Reply, Reply all and Forward: the selected conversation, when it's the one target
  const replyable = useApp((s) => mailOpen && s.selectedId !== null && !s.scope && (s.checked.size === 0 || (s.checked.size === 1 && s.checked.has(s.selectedId))));
  const openThread = useThread(useApp((s) => (replyable ? s.selectedId : null)));
  // plan 87: reminders need ids ("select all N" has none)
  const scoped = useApp((s) => s.scope !== null);
  const openId = useApp((s) => (mailOpen ? s.selectedId : null));
  const checkedOne = useApp((s) => (mailOpen && s.checked.size === 1 ? [...s.checked][0]! : null));
  const single = useApp((s) => (mailOpen && !s.scope && s.checked.size === 0 ? s.selectedId : null));
  const reminder = useReminders((s) => (single !== null ? s.byThread.get(single) : undefined));
  // plan 204: the Today row's task, what its Done and Remove act on (its menu's, here for the keyboard)
  const todayTask = useTodayTask(open ? single : null);
  // plan 210 (iteration 3, code review): an item chosen in the reader with no feed row leads there; these act on it, as D does
  const readerItem = useReaderHeld(open ? single : null);
  // plan 210 (iteration 4): What matters is shown (its acts are listed, unavailable, with nothing to act on)
  const inToday = useApp((s) => open && s.today);
  // plan 210 (iteration 5, R7): a What matters item in hand: its acts lead under its words, and Remind me (the email's) never
  // offers a moment past the item's own
  const itemInHand = Boolean(readerItem || todayTask);
  const itemWords = useToday((s) => (readerItem ? readerWords(readerItem) : todayTask ? rowWords(s.rows.find((r) => r.id === todayTask.rowId)) : null));
  // the unread filter applies to a mailbox (not "Review")
  // the unread toggle's state: Unread on or not (another filter on: it switches to Unread)
  const filter = useApp((s) => (open && s.reviewCategoryId === null && !ownList(s) ? (isUnreadOnly(s) ? "on" : "off") : null));
  const active = useApp((s) => (open ? activeFilter(s) : undefined));
  const supported = useApp((s) => s.supportedFilters);
  // plan 395: the header's rule (no Unread in Sent, no Starred in Starred)
  const offersUnread = useApp((s) => offersFilter(s, "unread"));
  const offersStarred = useApp((s) => offersFilter(s, "starred"));
  // plan 483: a category's Archived, with any filter (not in a search, which looks everywhere in it)
  const archivedChoice = useApp((s) => (open && archivable(s) && !s.query.trim() ? (inCategoryArchive(s) ? "on" : "off") : null));
  const design = useApp((s) => (open ? (s.settings?.design ?? null) : null));
  const canAi = useApp((s) => open && aiReady(s.settings?.ai));
  const hasDevMode = useApp((s) => s.devAi !== null);
  const noAi = useApp(aiHidden);
  const followupsOn = useApp((s) => open && followupsOffered(s));
  const todayOn = useApp((s) => open && todayOffered(s));
  const peopleOn = useApp((s) => open && aiFeaturesOffered(s));
  const canAsk = useApp((s) => open && askOffered(s));
  // plan 211: the open conversation's account's AI too
  const canSummarize = useApp((s) => open && summariesOffered(s, openThread?.thread.accountId));
  const drafting = useCanDraft({ threadId: openThread?.thread.id });
  const updatesAvailable = useHasUpdates();
  const readyVersion = useUpdates((s) => (open && s.state?.ready && s.state.status !== "installing" ? s.state.ready.version : null));
  const [value, setValue] = useState("");
  useKeysInPalette(open);
  // the page: set by whoever opened it (⌘K the root, ⌘; the snippets), changed inside
  const page = usePalettePage((s) => s.page);
  const entry = usePalettePage((s) => s.entry);
  // plan 475 §6.3: read each time the page opens
  const calendarFree = inCalendar && page === "calendarFree";
  const calendarPage = page === "calendarFree" || page === "calendarAsk";
  const freeTimes = useFreeTimes(calendarFree || (open && page === "freeTimes"));
  const setPage = setPalettePage;
  // every opening starts with nothing typed, however it was closed (⌘K closes from the keyboard handler); a page switch too (⌘; on a page)
  const [wasOpen, setWasOpen] = useState(open);
  const [wasPage, setWasPage] = useState(page);
  if (open !== wasOpen || page !== wasPage) {
    setWasOpen(open);
    setWasPage(page);
    if (open) setValue("");
  }
  // plan 446: a row Ask's page chose, cmdk's for one render (then its own again)
  const askPick = useAskRow((s) => (page === "ask" ? s.pick : null));
  useLayoutEffect(() => {
    if (askPick !== null) useAskRow.setState({ pick: null });
  }, [askPick]);
  // plan 93: the snippets, listed again on each opening (a local call; another window's edits show)
  useEffect(() => {
    if (open && !calendarPage) loadSnippets();
  }, [open, calendarPage]);
  // plan 333: snippets found (⌘; or the palette's page): their tip has nothing left to teach
  useEffect(() => {
    if (open && page === "snippets") retireTip("snippets");
  }, [open, page]);
  const snippets = useSnippets((s) => (open ? (s.list ?? NONE) : NONE)) as readonly Snippet[];
  // read once per open: what was run, when, and the draft it was opened from
  const usage = useMemo(() => (open ? readUsage() : NO_USAGE), [open]);
  const now = useMemo(() => (open ? Date.now() : 0), [open]);
  const remindBy = !open ? null : readerItem ? remindLimit({ item: readerItem }, now) : todayTask ? remindLimit({ task: todayTask.task }, now) : null;
  const draftKey = open ? paletteFrom.draftKey : null;
  const draft = open ? draftCommands(draftKey) : null;
  const draftState = draft?.state();

  const reset = () => {
    setValue("");
    usePalettePage.setState({ page: "root", entry: "root" });
  };
  const close = () => {
    setApp({ dialog: null });
    reset();
    returnPaletteFocus();
  };
  // Another window can disable Calendar while these pages are open.
  useLayoutEffect(() => {
    if (open && calendarPage && !inCalendar) close();
  }, [open, calendarPage, inCalendar]);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  // the owner: whatever was done in the palette, coming back to a page puts the keys in its field. Ask's pages bring their
  // own field (ask-page.tsx focuses it on mount); this one comes back afresh from them, and a row or the chip's ×
  // clicked with the mouse leaves the focus on the dialog, so every page change focuses it again
  const askPage = page === "ask" || page === "askHistory";
  useLayoutEffect(() => {
    if (open && !askPage) inputRef.current?.focus({ preventScroll: true });
  }, [open, page]);
  const goTo = (next: PalettePage) => {
    setPage(next);
    setValue("");
    // a page starts at its top, wherever the list it came from was scrolled
    listRef.current?.scrollTo({ top: 0 });
  };
  // plan 160: the list ends on a whole row, --float-inset above the window's foot, at any height and whatever it holds
  // (measured when what it holds or the window changes, never per row); from when the list mounts (the dialog's popup
  // mounts after `open`) until it goes
  const wholeRows = useCallback((list: HTMLDivElement | null) => {
    listRef.current = list;
    if (!list) return;
    // plan 331: the found mail's rows below its box scroll in it, not in the list
    const fit = () => fitWholeRows(list, "[data-slot=command-item]:not([data-below])");
    const more = () => markMore(list);
    // what it holds (cmdk's sizer), and its own box (the dialog's layout settling after it mounts); once more a frame on
    const ro = new ResizeObserver(fit);
    ro.observe(list.firstElementChild ?? list);
    ro.observe(list);
    const frame = requestAnimationFrame(fit);
    window.addEventListener("resize", fit);
    list.addEventListener("scroll", more, { passive: true });
    return () => {
      ro.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", fit);
      list.removeEventListener("scroll", more);
      if (listRef.current === list) listRef.current = null;
    };
  }, []);
  // a reply chosen here puts focus in its draft itself: handed back on closing, focus would cancel it (converting the open draft)
  const tookFocus = useRef(false);
  const select = (c: PaletteCommand) => {
    if (c.group === "freeTimes" && freeTimes?.kind === "free" && freeTimes.refreshing) return;
    if (c.page) return goTo(c.page);
    noteUse(c.id);
    tookFocus.current = !!c.takesFocus;
    close();
    c.run?.();
  };
  const inDraft = (fn: (d: DraftCommands) => void) => () => {
    if (draftKey) runInDraft(draftKey, fn);
  };
  const ids = () => {
    const target = currentTargets();
    return "ids" in target ? target.ids : [];
  };

  const commands: PaletteCommand[] = [];
  const add = (c: PaletteCommand) => commands.push(c);
  // ── plan 475 §6.3: the free-times page's rows (all of them first, then each); what's missing says why
  if (calendarOn && (calendarFree || (page === "freeTimes" && draftState?.link))) {
    const insert = (slots: Parameters<typeof insertFreeTimes>[1]) => () => draftKey && runInDraft(draftKey, () => insertFreeTimes(draftKey, slots));
    const nothing = () => {};
    if (freeTimes === null) add({ id: "free.reading", group: "freeTimes", label: t("palette.freeTimes.reading"), icon: <CalendarDays />, disabled: true, testId: "palette-free-reading", run: nothing });
    else if (freeTimes.kind === "failed") add({ id: "free.failed", group: "freeTimes", label: t("palette.freeTimes.failed"), icon: <CalendarDays />, disabled: true, testId: "palette-free-failed", run: nothing });
    else if (freeTimes.kind === "incomplete") add({ id: "free.incomplete", group: "freeTimes", label: t("palette.freeTimes.incomplete"), icon: <CalendarDays />, disabled: true, testId: "palette-free-incomplete", run: nothing });
    else if (freeTimes.kind === "noCalendars") add({ id: "free.noCalendars", group: "freeTimes", label: t("palette.freeTimes.noCalendars"), icon: <CalendarDays />, disabled: true, testId: "palette-free-none", run: nothing });
    else if (freeTimes.kind === "free" && !freeTimes.slots.length) add({ id: "free.none", group: "freeTimes", label: t("palette.freeTimes.none"), icon: <CalendarDays />, disabled: true, testId: "palette-free-none", run: nothing });
    else if (freeTimes.kind === "free") {
      const all = freeTimes.slots;
      // (only over the whole list: a search narrows the rows, and "all" would still be every one: Astra's review #3)
      if (!calendarFree && all.length > 1 && !value.trim()) add({ id: "free.all", group: "freeTimes", label: t("palette.freeTimes.all"), search: `${t("palette.freeTimes.all")} ${all.map(freeTimeText).join(" ")}`, icon: <CalendarDays />, testId: "palette-free-all", draft: true, run: insert(all) });
      all.forEach((slot, i) => add({
        id: `free:${slot.startMs}`, group: "freeTimes", label: freeTimeText(slot), keywords: [weekdayLong(slot.startMs)],
        icon: <CalendarDays />, testId: `palette-free-${i}`, draft: !calendarFree,
        run: calendarFree ? () => calendar.goTo(slot.startMs, "day") : insert([slot]),
      }));
    }
  }
  if (open && !calendarPage) {
    // ── the draft the palette was opened from
    if (draft && draftState) {
      if (draftState.send) add({ id: "draft.send", group: "draft", label: t("common.send"), icon: <Send />, shortcut: keysOf("compose.send"), testId: "palette-draft-send", ...synonyms("palette.alias.send", english("common.send")), draft: true, run: inDraft((d) => d.send()) });
      // plan 133: the row, in this draft
      if (drafting && draftState.link) add({ id: "draft.ai", group: "draft", label: t("palette.aiDraft"), icon: <AiMark />, shortcut: keysOf("compose.ai"), testId: "palette-draft-ai", ...synonyms("palette.alias.aiDraft", english("palette.aiDraft")), draft: true, run: () => draftKey && runInDraft(draftKey, () => openAiDraft({ key: draftKey })) });
      // plan 93: snippets, while the text can change
      if (draftState.link) add({ id: "draft.snippet", group: "draft", label: t("palette.insertSnippet"), icon: <NotepadText />, shortcut: keysOf("snippets.open"), testId: "palette-draft-snippet", ...synonyms("palette.alias.snippet", english("palette.insertSnippet")), page: "snippets" });
      // plan 475 §6.3: the user's free times this week, as text at the caret
      if (draftState.link && calendarOn) add({ id: "draft.freeTimes", group: "draft", label: t("palette.insertFreeTimes"), icon: <CalendarDays />, testId: "palette-draft-free-times", ...synonyms("palette.alias.freeTimes", english("palette.insertFreeTimes")), page: "freeTimes" });
      if (draftState.attach) add({ id: "draft.attach", group: "draft", label: t("attachments.attach"), icon: <Paperclip />, testId: "palette-draft-attach", ...synonyms("palette.alias.attach", english("attachments.attach")), draft: true, run: inDraft((d) => d.attach()) });
      if (draftState.addCc) add({ id: "draft.cc", group: "draft", label: t("palette.addCc"), icon: <AtSign />, testId: "palette-draft-cc", keywords: english("palette.addCc"), draft: true, run: inDraft((d) => d.showCc()) });
      if (draftState.addBcc) add({ id: "draft.bcc", group: "draft", label: t("palette.addBcc"), icon: <AtSign />, testId: "palette-draft-bcc", keywords: english("palette.addBcc"), draft: true, run: inDraft((d) => d.showBcc()) });
      if (draftState.link) add({ id: "draft.link", group: "draft", label: t("compose.link.insert"), icon: <Link />, shortcut: "mod+l", testId: "palette-draft-link", keywords: english("compose.link.insert"), draft: true, run: inDraft((d) => d.link()) });
      if (draftState.link) add({ id: "draft.saveSnippet", group: "draft", label: t("palette.saveAsSnippet"), icon: <BookmarkPlus />, testId: "palette-draft-save-snippet", keywords: english("palette.saveAsSnippet"), draft: true, run: () => draftKey && runInDraft(draftKey, () => void saveDraftAsSnippet(draftKey)) });
      if (draftState.pin) add({ id: "draft.pin", group: "draft", label: t("compose.pin"), icon: <Pin />, testId: "palette-draft-pin", keywords: english("compose.pin"), draft: true, run: inDraft((d) => d.pin()) });
      if (draftState.unpin) add({ id: "draft.unpin", group: "draft", label: t("compose.unpin"), icon: <PinOff />, testId: "palette-draft-unpin", keywords: english("compose.unpin"), draft: true, run: inDraft((d) => d.unpin()) });
      if (draftState.close) add({ id: "draft.close", group: "draft", label: t("compose.collapse"), icon: <Mail />, testId: "palette-draft-close", keywords: english("compose.collapse"), draft: true, run: inDraft((d) => d.close?.()) });
      if (draftState.discard) add({ id: "draft.discard", group: "draft", label: t("compose.discard"), icon: <Trash2 />, testId: "palette-draft-discard", ...synonyms("palette.alias.discard", english("compose.discard")), draft: true, run: inDraft((d) => d.discard()) });
    }

    // ── plan 93: snippets (the page's rows, and each reached from the root by typing its name)
    const inDraftNow = draft !== null && draftState?.link === true;
    if (!inDraftNow) add({ id: "snippet.newMessage", group: "actions", label: t("palette.newFromSnippet"), icon: <NotepadText />, shortcut: keysOf("snippets.open"), testId: "palette-new-from-snippet", ...synonyms("palette.alias.snippet", english("palette.newFromSnippet")), page: "snippets" });
    const newSnippet = () => {
      openSnippetEditor(newSnippetId(), { fresh: true });
      openSettings("snippets");
    };
    // most used first, then by name
    const used = (s: Snippet) => usage.get(`snippet:${s.id}`)?.n ?? 0;
    for (const s of [...snippets].sort((a, b) => used(b) - used(a))) {
      const name = s.name || t("snippets.untitled");
      const use = inDraftNow ? () => draftKey && runInDraft(draftKey, () => insertSnippetInto(draftKey, s)) : () => void newMessageFromSnippet(s);
      const id = `snippet:${s.id}`;
      add({ id, group: "snippets", label: name, search: `${name} ${s.bodyText.slice(0, 200)}`, icon: <NotepadText />, hint: snippetPreview(s, 60), testId: `palette-snippet-${s.id}`, draft: inDraftNow, run: use });
      add({ id, group: inDraftNow ? "draft" : "actions", label: t(inDraftNow ? "palette.snippet.insert" : "palette.snippet.newFrom", { name }), search: name, icon: <NotepadText />, hint: snippetPreview(s, 40), keywords: [...english("palette.search.snippet").map((w) => `${w} ${name}`), `${t("palette.search.snippet")} ${name}`], searchOnly: true, scale: inDraftNow ? 1 : 0.5, draft: inDraftNow, run: use });
    }
    add({ id: "snippet.new", group: "snippetsManage", label: t("palette.newSnippet"), icon: <Plus />, testId: "palette-snippet-new", keywords: english("palette.newSnippet"), run: newSnippet });

    // ── go to
    /** The heading names them, so the rows don't; "go to reminders" still finds them. */
    const goTo = (key: "palette.goToday" | "palette.goFollowups" | "palette.goReminders" | "putAway.title") => `${t("palette.group.goTo")} ${t(key)}`;
    const folder = (id: string, key: "view.inbox" | "view.starred" | "view.sent" | "view.archive" | "view.spam" | "view.trash" | "view.all", icon: ReactNode, run: () => void, shortcut?: string, testId?: string) =>
      add({ id, group: "goTo", label: t(key), icon, shortcut, testId, keywords: english(key), run });
    folder("go.inbox", "view.inbox", <Inbox />, () => goToFolder("inbox"), keysOf("go.inbox"));
    folder("go.starred", "view.starred", <Star />, () => goToFolder("starred"), keysOf("go.starred"));
    folder("go.sent", "view.sent", <Send />, () => goToFolder("sent"), keysOf("go.sent"));
    folder("go.archive", "view.archive", <Archive />, () => goToFolder("archive"), keysOf("go.archive"));
    folder("go.spam", "view.spam", <OctagonAlert />, () => goToFolder("spam"), undefined, "palette-go-spam");
    folder("go.trash", "view.trash", <Trash2 />, () => goToFolder("trash"), keysOf("go.trash"));
    folder("go.all", "view.all", <Mails />, () => goToFolder("all"), undefined, "palette-go-all");
    if (todayOn) add({ id: "go.today", group: "goTo", label: t("palette.goToday"), icon: <Sun />, testId: "palette-go-today", keywords: [goTo("palette.goToday"), ...english("palette.goToday")], run: () => visit({ today: true }) });
    if (followupsOn) add({ id: "go.followups", group: "goTo", label: t("palette.goFollowups"), icon: <ListChecks />, testId: "palette-go-followups", keywords: [goTo("palette.goFollowups"), ...english("palette.goFollowups")], run: () => visit({ followups: true }) });
    add({ id: "go.putAway", group: "goTo", label: t("putAway.title"), icon: <FolderInput />, testId: "palette-go-put-away", keywords: [goTo("putAway.title"), ...english("putAway.title")], run: () => visit({ putAway: true }) });
    if (peopleOn) add({ id: "go.people", group: "goTo", label: t("people.title"), icon: <Users />, shortcut: keysOf("go.people"), testId: "palette-go-people", keywords: [`${t("palette.group.goTo")} ${t("people.title")}`, ...english("people.title")], run: openPeople });
    add({ id: "go.reminders", group: "goTo", label: t("palette.goReminders"), icon: <AlarmClock />, shortcut: keysOf("go.reminders"), testId: "palette-go-reminders", keywords: [goTo("palette.goReminders"), ...english("palette.goReminders")], run: () => visit({ reminders: true }) });
    for (const c of categories) {
      add({ id: `category:${c.id}`, group: "goTo", label: c.name, search: `${t("palette.search.category")} ${c.name}`, icon: <CategoryDot color={c.color as CategoryColor} className="mx-1" />, keywords: english("palette.search.category"), run: () => visit({ categoryId: c.id, accountId: null }) });
    }
    // plan 326: each space (and every account) to switch to, the one you're in left out
    if (spaces.length) {
      if (spaceId !== null) add({ id: "space:all", group: "goTo", label: t("space.switchTo", { name: t("space.all") }), search: `${t("space.switchTo", { name: t("space.all") })}`, icon: <Layers />, shortcut: keysOf("space.all"), testId: "palette-space-all", keywords: english("settings.spaces.title"), run: () => goToSpace(null) });
      spaces.forEach((space, i) => {
        if (space.id === spaceId) return;
        add({ id: `space:${space.id}`, group: "goTo", label: t("space.switchTo", { name: space.name }), search: `${t("space.switchTo", { name: space.name })}`, icon: <Layers />, shortcut: i < 9 ? `ctrl+${i + 1}` : undefined, testId: `palette-space-${space.id}`, keywords: english("settings.spaces.title"), run: () => goToSpace(space.id) });
      });
    }
    if (accounts.length > 1) {
      add({ id: "account:all", group: "goTo", label: t("sidebar.allAccounts"), search: `${t("palette.search.account")} ${t("sidebar.allAccounts")}`, icon: <Layers />, keywords: english("palette.search.account"), run: () => visit({ view: "inbox", accountId: null }) });
    }
    for (const a of accounts) {
      add({ id: `account:${a.id}`, group: "goTo", label: a.displayName, hint: a.email, search: `${t("palette.search.account")} ${a.displayName} ${a.email}`, icon: <Layers />, keywords: english("palette.search.account"), run: () => goToAccount(a.id) });
    }
    // plan 108: the sidebar shows only that account, and search looks only in it ("All accounts" leaves)
    if (accounts.length > 1) {
      for (const a of accounts) {
        add({ id: `focus:${a.id}`, group: "goTo", label: t("palette.focusAccount", { account: a.displayName }), hint: a.email, search: `${t("palette.focusAccount", { account: a.displayName })} ${a.email}`, icon: <Focus />, testId: `palette-focus-${a.id}`, keywords: english("account.menu.focus"), run: () => focusAccount(a.id) });
      }
    }
    // plan 86: a Gmail account's Promotions and Social; plan 275: an Outlook account's Other
    for (const a of accounts.filter(separatesTabs)) {
      for (const tab of tabsOf(a.kind)) {
        add({ id: `tab:${a.id}:${tab}`, group: "goTo", label: t(`view.tab.${tab}`), hint: a.displayName, search: `${t(`view.tab.${tab}`)} ${a.displayName} ${a.email}`, icon: tab === "promotions" ? <Tag /> : tab === "social" ? <Users /> : <Mails />, keywords: english(`view.tab.${tab}`), run: () => visit({ accountId: a.id, gmailTab: tab }) });
      }
    }

    // ── plan 475: Calendar (while it's on)
    if (calendarOn) {
      if (inCalendar) {
        add({ id: "surface.mail", group: "goTo", label: t("calendar.surface.mail"), icon: <Mail />, shortcut: keysOf("surface.mail"), testId: "palette-go-mail", keywords: [t("shortcuts.goMail"), ...english("shortcuts.goMail")], run: () => setSurface("mail") });
        add({ id: "calendar.ask", group: "actions", label: t("calendar.ask"), icon: noAi ? <Search /> : <AiMark />, shortcut: keysOf("calendar.ask"), testId: "palette-calendar-ask", page: "calendarAsk" });
        add({ id: "calendar.today", group: "actions", label: t("shortcuts.calendarToday"), icon: <CalendarDays />, shortcut: keysOf("calendar.today"), testId: "palette-calendar-today", keywords: english("shortcuts.calendarToday"), run: calendarCommands.today });
        for (const view of ["day", "week", "month", "list"] as const) {
          const key = view === "day" ? "shortcuts.calendarDay" : view === "week" ? "shortcuts.calendarWeek" : view === "month" ? "shortcuts.calendarMonth" : "shortcuts.calendarList";
          add({ id: `calendar.${view}`, group: "actions", label: t(key), icon: <CalendarDays />, shortcut: keysOf(`calendar.${view}`), testId: `palette-calendar-${view}`, keywords: english(key), run: () => calendarCommands.view(view) });
        }
      } else {
        add({ id: "surface.calendar", group: "goTo", label: t("calendar.surface.calendar"), icon: <CalendarDays />, shortcut: keysOf("surface.calendar"), testId: "palette-go-calendar", keywords: [t("shortcuts.goCalendar"), ...english("shortcuts.goCalendar")], run: () => setSurface("calendar") });
        // the conversation in hand, as its subject's event
        if (replyable && canMakeEventFromMail()) add({ id: "calendar.fromMail", group: "actions", label: t("calendar.fromMail.new"), icon: <CalendarDays />, testId: "palette-event-from-mail", keywords: english("calendar.fromMail.new"), run: () => void newEventFromMail() });
      }
      add({ id: "calendar.new", group: "start", label: t("calendar.new"), icon: <CalendarDays />, shortcut: inCalendar ? keysOf("calendar.new") : undefined, testId: "palette-calendar-new", keywords: english("calendar.new"), run: () => {
        setSurface("calendar");
        calendarCommands.new();
      } });
    }

    // ── actions
    add({ id: "compose.new", group: "start", label: t("palette.compose"), icon: <PenLine />, shortcut: keysOf("compose.new"), testId: "palette-compose", ...synonyms("palette.alias.compose"), keywords: [...english("palette.compose"), ...english("palette.alias.compose").flatMap(words)], run: () => void openCompose("new") });
    // once the closing palette has given focus back (it would take it from the field)
    add({ id: "search.focus", group: "start", label: t("palette.searchMail"), icon: <Search />, shortcut: keysOf("search.focus"), testId: "palette-search-mail", ...synonyms("palette.alias.search", english("palette.searchMail")), run: () => requestAnimationFrame(() => requestAnimationFrame(focusSearchField)) });
    // plan 133: from a conversation or the list, the draft §5.2 opens, with its row
    if (drafting && !draft) add({ id: "compose.ai", group: "actions", label: t("palette.aiDraft"), icon: <AiMark />, shortcut: keysOf("compose.ai"), testId: "palette-ai-draft", ...synonyms("palette.alias.aiDraft", english("palette.aiDraft")), run: () => requestAnimationFrame(() => requestAnimationFrame(() => openAiDraft())) }); // once the closing palette has given focus back: an open whose focus moves under it gives up
    if (targets > 0) {
      const withEnglish = (words: string[], alias: AliasKey) => {
        const s = synonyms(alias);
        return { aliases: s.aliases, keywords: [...words, ...s.keywords] };
      };
      // what would change something, as in the row menu ("select all N" holds rows it hasn't loaded: both read states)
      const rows = targetRows();
      const allStarred = rows.length > 0 && rows.every((r) => r.starred);
      const starKey = allStarred ? "actions.unstar" : "actions.star";
      // plan 179: the selection's pins (a "select all N" has no ids to pin)
      const pinnedIds = usePins.getState().ids;
      const anyPinned = rows.some((r) => pinnedIds.has(r.id));
      const anyUnpinned = rows.some((r) => !pinnedIds.has(r.id));
      const inHand: PaletteGroup = "conversation";
      // in the order they lead an empty root (CONVERSATION_LEAD)
      // plan 483: in an Archive list, the way back in its place (Archive would do nothing there)
      if (inArchiveList(getApp())) add({ id: "thread.moveToInbox", group: inHand, label: t("actions.moveToInbox"), icon: <Inbox />, testId: "palette-move-to-inbox", keywords: english("actions.moveToInbox"), run: () => void act("moveToInbox") });
      else add({ id: "thread.archive", group: inHand, label: t("actions.archive"), icon: <Archive />, shortcut: keysOf("thread.archive"), ...withEnglish(english("palette.archive", { count: targets }), "palette.alias.archive"), run: () => void act("archive") });
      add({ id: "thread.trash", group: inHand, label: t("palette.trash"), icon: <Trash2 />, destructive: true, shortcut: keysOf("thread.trash"), ...withEnglish(english("palette.trash"), "palette.alias.trash"), run: () => void act("trash") });
      // Reply all: beside Reply where it reaches several people, as in the row menu and the toolbar (plan 158), else further down
      const replyAll = () => add({ id: "compose.replyAll", group: inHand, label: t("palette.replyAll"), icon: <ReplyAll />, shortcut: keysOf("compose.replyAll"), testId: "palette-reply-all", keywords: english("palette.replyAll"), takesFocus: true, run: () => reply("replyAll") });
      const several = replyable && openThread !== undefined && reachesSeveral(openThread, ownAddresses(accounts));
      if (replyable) {
        add({ id: "compose.reply", group: inHand, label: t("palette.reply"), icon: <Reply />, shortcut: keysOf("compose.reply"), testId: "palette-reply", ...synonyms("palette.alias.reply", english("palette.reply")), takesFocus: true, run: () => reply("reply") });
        if (several) replyAll();
        add({ id: "compose.forward", group: inHand, label: t("palette.forward"), icon: <Forward />, shortcut: keysOf("compose.forward"), testId: "palette-forward", ...synonyms("palette.alias.forward", english("palette.forward")), takesFocus: true, run: () => reply("forward") });
      }
      add({ id: "thread.star", group: inHand, label: t(starKey), icon: <Star />, shortcut: keysOf("thread.star"), ...withEnglish([t("actions.star"), t("actions.unstar"), ...english("actions.star"), ...english("actions.unstar")], "palette.alias.star"), run: () => toggleStar(undefined, { announce: true }) });
      // each does what it says on a mixed selection (P alone toggles): the key shows on the one P would do
      if (!scoped && anyUnpinned) add({ id: "thread.pin", group: inHand, label: t("actions.pin"), icon: <PinTop />, shortcut: keysOf("thread.pin"), testId: "palette-pin", ...withEnglish([t("actions.pin"), ...english("actions.pin")], "palette.alias.pin"), run: () => void pinThreads() });
      if (!scoped && anyPinned) add({ id: "thread.unpin", group: inHand, label: t("actions.unpin"), icon: <PinTop className="fill-star text-star" />, ...(anyUnpinned ? {} : { shortcut: keysOf("thread.pin") }), testId: "palette-unpin", ...withEnglish([t("actions.unpin"), ...english("actions.unpin")], "palette.alias.unpin"), run: () => void unpinThreads() });
      if (scoped || rows.some((r) => r.unread)) add({ id: "thread.markRead", group: inHand, label: t("palette.markRead"), icon: <MailOpen />, shortcut: keysOf("thread.markRead"), ...withEnglish(english("palette.markRead"), "palette.alias.markRead"), run: () => void act("markRead", undefined, { announce: true }) });
      if (scoped || rows.some((r) => !r.unread)) add({ id: "thread.markUnread", group: inHand, label: t("palette.markUnread"), icon: <Mail />, shortcut: keysOf("thread.toggleRead"), ...withEnglish(english("palette.markUnread"), "palette.alias.markUnread"), run: () => void act("markUnread", undefined, { announce: true }) });
      // plan 210 (iteration 5, R7): with a What matters item in hand its Later is the item's own, so Remind me answers
      // "later" no more (never "Remind me… (later)" above Later…): it's the email's
      const remindWords = withEnglish(english("palette.remind"), "palette.alias.remind");
      if (!scoped) add({ id: "thread.remind", group: inHand, label: t("palette.remind"), icon: <AlarmClock />, shortcut: keysOf("thread.remind"), testId: "palette-remind", ...(itemInHand ? { aliases: notLater(remindWords.aliases), keywords: notLater(remindWords.keywords) } : remindWords), page: "remind" });
      // a "select all N" moves nothing in the palette: the picker says why (moves need selected conversations)
      add({ id: "thread.move", group: inHand, label: t("palette.move"), icon: <FolderInput />, shortcut: keysOf("thread.move"), testId: "palette-move", ...withEnglish(english("palette.move"), "palette.alias.move"), ...(scoped ? { run: () => setApp({ dialog: "categoryPicker", pickerMode: "move" }) } : { page: "move" as const }) });
      add({ id: "thread.addTo", group: inHand, label: t("palette.addToCategory"), icon: <Tag />, testId: "palette-add-to", keywords: english("palette.addToCategory"), page: "addTo" });
      add({ id: "thread.spam", group: inHand, label: t("palette.spam"), icon: <OctagonAlert />, shortcut: keysOf("thread.spam"), ...withEnglish(english("palette.spam"), "palette.alias.spam"), run: () => void act("spam") });
      if (replyable && !several) replyAll();

      const targetIds = scoped ? [] : ids();
      for (const c of categories) {
        const dot = <CategoryDot color={c.color as CategoryColor} className="mx-1" />;
        if (!scoped) {
          const moveTo = () => void moveToCategory(c.id, ids(), { source: "picker" });
          const disabled = targetIds.length > 0 && isExclusivelyIn(c.id, targetIds);
          add({ id: `move:${c.id}`, group: "move", label: c.name, icon: dot, testId: `palette-move-${c.id}`, disabled, run: moveTo });
          add({ id: `move:${c.id}`, group: "actions", label: t("palette.moveTo", { name: c.name }), search: `${t("palette.search.moveTo")} ${c.name}`, icon: dot, keywords: english("palette.search.moveTo").map((w) => `${w} ${c.name}`), disabled, searchOnly: true, scale: 0.5, run: moveTo });
        }
        const addTo = () => {
          const target = currentTargets();
          if ("scope" in target) void addScopeToCategory(c.id, target.scope);
          else void addToCategory(c.id, target.ids, { source: "picker" });
        };
        add({ id: `addTo:${c.id}`, group: "addTo", label: c.name, icon: dot, testId: `palette-add-page-${c.id}`, run: addTo });
        add({ id: `addTo:${c.id}`, group: "actions", label: t("palette.addTo", { name: c.name }), search: `${t("palette.search.addTo")} ${c.name}`, icon: dot, testId: `palette-add-${c.id}`, keywords: english("palette.search.addTo").map((w) => `${w} ${c.name}`), searchOnly: true, scale: 0.5, run: addTo });
      }

      if (!scoped) {
        const kinds: [ReminderKind, PaletteGroup, "remind.menu" | "remind.menuNoReply"][] = [["always", "remindAlways", "remind.menu"], ["noReply", "remindNoReply", "remind.menuNoReply"]];
        for (const [kind, group, kindKey] of kinds) {
          // (plan 210, iteration 5, R7: never a moment past the item in hand's own)
          for (const p of remindPresets(new Date(now), kind).filter((p) => remindBy === null || p.at < remindBy)) {
            const id = `remind:${kind}:${p.id}`;
            const set = () => void setReminder(ids(), p.at, kind);
            const hint = presetWhen(p, now);
            add({ id, group, label: presetLabel(p.id), icon: <AlarmClock />, hint, testId: `palette-remind-${kind}-${p.id}`, run: set });
            // round 15's second morning: with an item in hand, "later" is its Later's alone; a preset ("Remind me: Later
            // today") steps aside for it wherever both match, and answers to "remind…" as ever
            add({ id, group: "actions", label: t("palette.remindAt", { kind: t(kindKey), preset: presetLabel(p.id) }), icon: <AlarmClock />, hint, keywords: [...english(kindKey), ...english("palette.alias.remind").flatMap(words)], searchOnly: true, scale: 0.5, ...(itemInHand && { sameAs: "dated.later" }), run: set });
          }
          add({ id: `remind:${kind}:custom`, group, label: t("remind.pick"), icon: <CalendarClock />, testId: `palette-remind-${kind}-custom`, run: () => openRemind({ kind, custom: true }) });
        }
        if (reminder) add({ id: "remind:clear", group: "remindClear", label: t("remind.clear"), icon: <AlarmClockOff />, testId: "palette-remind-clear", run: () => void clearReminder([reminder.threadId]) });
      }
    }
    // plan 204 §5, after the panel: the selected Today row's task (a date or a promise of yours), Done (D) and Remove.
    // Plan 210 (iteration 5, R7): its own group, first, under its words: Done, Later, Change…, Hand to…, Remove
    if (itemInHand && single !== null) {
      const actOn = (action: "done" | "dismiss") => void (readerItem ? actOnReaderItem(single, readerItem, action) : todayTask && actOnTodayRow(todayTask.rowId, todayTask.task, action));
      const later = () => (readerItem ? openReaderLater(readerItem.key) : todayTask && openLater(todayTask.rowId, todayTask.task));
      add({ id: "dated.done", group: "item", label: t("dated.done"), icon: <CircleCheck />, shortcut: keysOf("today.done"), testId: "palette-dated-done", keywords: english("dated.done"), run: () => actOn("done") });
      // plan 210 (iteration 1): Later's picker for the item as it is now (once the palette has gone), and Remove, with their keys
      add({ id: "dated.later", group: "item", label: t("palette.todayLater"), icon: <Clock />, shortcut: keysOf("today.later"), testId: "palette-dated-later", keywords: english("palette.todayLater"), takesFocus: true, run: () => requestAnimationFrame(later) });
      // plan 210 (iteration 4): Hand to…, the item's forward opening in the reader (its To field focused) once the palette has gone
      // plan 215: Hand to… is an item's: a conversation waiting on you has none
      const item = readerItem ? null : todayTask && todayTask.task.kind !== "waiting" ? todayTask.task : undefined;
      if (item !== undefined) {
        const hand = () => void (readerItem ? handTo(seenOfReaderItem(readerItem)) : item && handTo(seenOfTask(item), todayTask!.rowId, othersOfTask(item)));
        add({ id: "dated.handTo", group: "item", label: t("whatMatters.handTo.action"), icon: <Forward />, shortcut: keysOf("today.handTo"), testId: "palette-dated-hand", ...synonyms("palette.alias.handTo", english("whatMatters.handTo.action")), takesFocus: true, run: () => requestAnimationFrame(hand) });
      }
      // plan 475 §6.2: a dated item with a day, as a new event on it
      const calendarItem = calendarOn ? calendarItemOf({ item: readerItem, task: todayTask?.task }) : null;
      if (calendarItem !== null) add({ id: "dated.calendar", group: "item", label: t("calendar.fromItem.add"), icon: <CalendarDays />, testId: "palette-dated-calendar", keywords: english("calendar.fromItem.add"), run: () => void addItemToCalendar(single, calendarItem) });
      // plan 216: Remove, a conversation waiting on you's too (off What matters only)
      add({ id: "dated.dismiss", group: "item", label: t("palette.todayRemove"), icon: <Ban />, shortcut: keysOf("today.remove"), testId: "palette-dated-dismiss", ...synonyms("palette.alias.todayRemove", english("palette.todayRemove")), run: () => actOn("dismiss") });
    } else if (inToday && targets === 0) {
      // plan 210 (iteration 4, design point 2): with nothing selected in What matters its three acts are still there to be
      // found, unavailable, saying what they need (a row chosen, then D, B, ⇧D or here)
      const first = t("whatMatters.selectFirst");
      const nothing = () => {};
      add({ id: "dated.done", group: "actions", label: t("dated.done"), icon: <CircleCheck />, shortcut: keysOf("today.done"), hint: first, disabled: true, testId: "palette-dated-done", keywords: english("dated.done"), run: nothing });
      add({ id: "dated.later", group: "actions", label: t("palette.todayLater"), icon: <Clock />, shortcut: keysOf("today.later"), hint: first, disabled: true, testId: "palette-dated-later", keywords: english("palette.todayLater"), run: nothing });
      add({ id: "dated.dismiss", group: "actions", label: t("palette.todayRemove"), icon: <Ban />, shortcut: keysOf("today.remove"), hint: first, disabled: true, testId: "palette-dated-dismiss", ...synonyms("palette.alias.todayRemove", english("palette.todayRemove")), run: nothing });
    }
    // plan 132 §7: the open conversation, never in spam or trash; no shortcut of its own
    if (canSummarize && replyable && summarizable(openThread?.thread)) {
      add({ id: "thread.summarize", group: "conversation", label: t("palette.summarize"), icon: <AiMark />, testId: "palette-summarize", ...synonyms("palette.alias.summarize", english("palette.summarize")), run: () => void summarize(openThread!.thread.id) });
    }
    if (printable) {
      add({ id: "thread.print", group: "conversation", label: t("palette.print"), icon: <Printer />, shortcut: keysOf("thread.print"), testId: "palette-print", ...synonyms("palette.alias.print"), keywords: english("palette.print"), run: () => printCommand("print") });
      add({ id: "thread.exportPdf", group: "conversation", label: t("palette.exportPdf"), icon: <FileDown />, shortcut: keysOf("thread.exportPdf"), testId: "palette-pdf", keywords: english("palette.exportPdf"), run: () => printCommand("pdf") });
      // plan 149: the keyboard's way to the reader's menu; the digest's row isn't a conversation
      // plan 317: the conversation's find bar (once the palette has gone: focus goes to its field)
      if (findHost.current) add({ id: "reader.find", group: "conversation", label: t("palette.find"), icon: <Search />, shortcut: keysOf("reader.find"), testId: "palette-find", ...synonyms("palette.alias.find", english("palette.find")), takesFocus: true, run: () => requestAnimationFrame(() => void openFind()) });
      // plan 158: every message open, or folded again, in a conversation of several
      if (conversationKeys.current) add({ id: "message.toggleAll", group: "conversation", label: t(conversationKeys.current.allOpen() ? "reader.collapseAll" : "reader.expandAll"), icon: <Layers />, shortcut: keysOf("message.toggleAll"), testId: "palette-toggle-all", run: () => conversationKeys.current?.toggleAll() });
      if (!onDigest) add({ id: "thread.copyText", group: "conversation", label: t("threadMenu.copyText"), icon: <Copy />, testId: "palette-copy-text", ...synonyms("palette.alias.copyText", english("threadMenu.copyText")), run: copyOpenThread });
      // plan 458: a link to it, for Notes, a CRM, a to-do app (none on the web, where it opens nothing)
      if (!onDigest && MAIL_LINKS_OFFERED && conversationShown) add({ id: "thread.copyLink", group: "conversation", label: t("mailLink.copyConversation"), icon: <Link />, testId: "palette-copy-link", ...synonyms("palette.alias.copyMailLink", english("mailLink.copyConversation")), run: copyOpenThreadLink });
    }
    add({ id: "list.selectAll", group: "actions", label: t("palette.selectAll"), icon: <CheckCheck />, shortcut: keysOf("list.selectAll"), keywords: english("palette.selectAll"), run: selectAll });
    if (filter) {
      const filterWords = (key: FilterKey) => [...english(key), ...english("palette.search.unreadFilter")];
      const filterSearch = (key: FilterKey) => `${t(key)} ${t("palette.search.unreadFilter")}`;
      const toggle = filter === "on" ? "palette.showAll" : "palette.showUnread";
      if (offersUnread) add({ id: "filter.unread", group: "actions", label: t(toggle), search: filterSearch(toggle), icon: <ListFilter />, testId: "palette-unread-filter", keywords: filterWords(toggle), run: toggleUnreadFilter });
      if (active && active !== "unread") add({ id: "filter.all", group: "actions", label: t("palette.showAll"), search: filterSearch("palette.showAll"), icon: <ListFilter />, shortcut: keysOf("list.filterAll"), testId: "palette-filter-all", keywords: filterWords("palette.showAll"), run: () => setListFilter(undefined) });
      if (active !== "people" && supported.includes("people")) add({ id: "filter.people", group: "actions", label: t("palette.showPeople"), search: filterSearch("palette.showPeople"), icon: <Users />, testId: "palette-filter-people", keywords: filterWords("palette.showPeople"), run: () => setListFilter("people") });
      if (active !== "waiting" && supported.includes("waiting")) add({ id: "filter.waiting", group: "actions", label: t("palette.showWaiting"), search: filterSearch("palette.showWaiting"), icon: <Reply />, testId: "palette-filter-waiting", keywords: filterWords("palette.showWaiting"), run: () => setListFilter("waiting") });
      if (active !== "attachments") add({ id: "filter.attachments", group: "actions", label: t("palette.showAttachments"), search: filterSearch("palette.showAttachments"), icon: <Paperclip />, testId: "palette-filter-attachments", keywords: filterWords("palette.showAttachments"), run: () => setListFilter("attachments") });
      if (active !== "starred" && offersStarred) add({ id: "filter.starred", group: "actions", label: t("palette.showStarred"), search: filterSearch("palette.showStarred"), icon: <Star />, testId: "palette-filter-starred", keywords: filterWords("palette.showStarred"), sameAs: "go.starred", run: () => setListFilter("starred") });
      if (archivedChoice) {
        const key = archivedChoice === "on" ? "palette.hideArchived" : "palette.showArchived";
        add({ id: "filter.archived", group: "actions", label: t(key), search: filterSearch(key), icon: <Archive />, testId: "palette-filter-archived", keywords: filterWords(key), run: () => setCategoryArchive(archivedChoice === "off") });
      }
    }
    if (design) {
      for (const d of DESIGNS) {
        if (d.id === design) continue;
        add({ id: `design:${d.id}`, group: "actions", label: t("palette.style", { name: designName(d.id) }), icon: <Palette />, testId: `palette-design-${d.id}`, keywords: [...english("palette.styleKeyword"), t("palette.styleKeyword"), designName(d.id)], run: () => void updateAppearance({ design: d.id }) });
      }
    }
    add({ id: "action.undo", group: "actions", label: t("common.undo"), icon: <Undo2 />, shortcut: keysOf("action.undo"), ...synonyms("palette.alias.undo"), keywords: [...english("common.undo"), ...english("palette.alias.undo").flatMap(words)], run: undoLast });
    // plan 141; plan 147: only where it can run
    if (canAsk) {
      add({ id: "ask.open", group: "actions", label: t("palette.ask"), icon: <AiMark />, shortcut: inCalendar ? undefined : keysOf("ask.open"), testId: "palette-ask", ...synonyms("palette.alias.ask", english("palette.ask")), page: "ask" });
      add({ id: "ask.history", group: "actions", label: t("palette.askHistory"), icon: <Clock />, testId: "palette-ask-history", keywords: english("palette.askHistory"), page: "askHistory" });
    }
    // plan 432: Rules left the sidebar's footer (Ask took its place): here it's one search away, AI or not
    add({ id: "filters.open", group: "actions", label: t("settings.tab.filters"), icon: <Route />, testId: "palette-rules", ...synonyms("palette.alias.rules", english("settings.tab.filters")), run: () => setApp({ dialog: "filters" }) });
    if (canAi) add({ id: "filters.ai", group: "actions", label: t("palette.aiFilter"), icon: <AiMark />, ...synonyms("palette.alias.aiFilter"), keywords: [...english("palette.aiFilter"), ...english("palette.alias.aiFilter").flatMap(words)], run: () => setApp({ dialog: "filters" }) });
    add({
      id: "appearance.theme",
      group: "actions",
      label: t("palette.theme"),
      icon: (
        <>
          <Moon className="dark:hidden" />
          <Sun className="hidden dark:block" />
        </>
      ),
      ...synonyms("palette.alias.theme"),
      keywords: [...english("palette.theme"), ...english("palette.alias.theme").flatMap(words)],
      run: () => void updateAppearance({ theme: document.documentElement.classList.contains("dark") ? "light" : "dark" }),
    });
    add({ id: "help.shortcuts", group: "actions", label: t("shortcuts.title"), icon: <Keyboard />, shortcut: keysOf("help.shortcuts"), testId: "palette-shortcuts", ...synonyms("palette.alias.shortcuts"), keywords: [...english("shortcuts.title"), ...english("palette.alias.shortcuts").flatMap(words)], run: () => setApp({ dialog: "shortcuts" }) });
    // plan 332: About's feedback form, its message field focused
    add({ id: "help.feedback", group: "actions", label: t("palette.sendFeedback"), icon: <MessageSquareText />, testId: "palette-feedback", ...synonyms("palette.alias.feedback", english("palette.sendFeedback")), takesFocus: true, run: openFeedback });
    if (updatesAvailable) add({ id: "updates.check", group: "actions", label: t("updates.palette.check"), icon: <RefreshCw />, testId: "palette-check-updates", keywords: english("updates.palette.check"), run: () => void checkForUpdates() });
    if (readyVersion) add({ id: "updates.restart", group: "actions", label: t("updates.pill.restart"), search: `${t("updates.pill.restart")} ${readyVersion}`, icon: <RotateCw />, testId: "palette-restart-update", keywords: english("updates.pill.restart"), run: () => void installUpdate() });

    // ── settings
    // plan 246: Settings where it was left, as ⌘, and the sidebar's gear open it; plan 158: "preferences" finds it
    add({ id: "settings:open", group: "settings", label: t("common.settings"), icon: <Settings2 />, shortcut: keysOf("settings.open"), testId: "palette-settings", ...synonyms("palette.alias.settings", english("common.settings")), run: () => openSettings() });
    for (const { value: tab, label, icon: Icon } of settingsTabs({ whatMatters: canAi, dev: hasDevMode })) {
      // plan 505: hidden, AI is turned back on in Settings alone
      if (noAi && tab === "ai") continue;
      add({
        id: `settings:${tab}`,
        group: "settings",
        label: `${t("common.settings")} ${label}`,
        display: (
          <>
            {t("common.settings")} <span aria-hidden>→</span> {label}
          </>
        ),
        icon: <Icon />,
        testId: `palette-settings-${tab}`,
        // Rules were Filters: the old word still finds them
        ...(tab === "filters" ? { aliases: words(t("palette.alias.aiFilter")).map((w) => `${t("common.settings")} ${w}`) } : {}),
        keywords: english("common.settings"),
        run: () => openSettings(tab),
      });
    }
    add({ id: "settings.newSnippet", group: "settings", label: t("palette.newSnippet"), icon: <Plus />, testId: "palette-settings-new-snippet", keywords: english("palette.newSnippet"), run: newSnippet });
    // plan 333: as Help → Show Tips Again (the web has no menu bar)
    add({ id: "tips.reset", group: "settings", label: t("palette.showTipsAgain"), icon: <Info />, testId: "palette-tips-reset", ...synonyms("palette.alias.tips", english("palette.showTipsAgain")), run: showTipsAgain });
  }

  const query = value.trim();
  const groups = open ? arrange(inCalendar && !calendarFree ? overCalendar(commands, () => setSurface("mail")) : commands, page, value, usage, now) : [];
  // plan 158: one conversation in hand is named over its actions (the reader may show another, or the row be out of view)
  // (only when it's also the one the reader's actions there act on: a checked row beside another open one isn't named)
  const named = open && targets === 1 && !scoped && (checkedOne === null || checkedOne === openId) ? (targetRows()[0] ?? null) : null;
  const soloId = useApp((s) => s.soloAccountId);
  // (the filter a search from here keeps, which a pill isn't (plan 591): what's offered is what the results will hold)
  const searchFilter = useApp((s) => (open ? activeFilter({ ...s, query }) : undefined));
  const mail = useFoundMail(query, open && page === "root", soloId, searchFilter);
  const drafted = useDrafts((s) => (mail ? draftIndex(s.drafts).written : NO_IDS));
  // plan 158: nothing named outright, so it's about mail: the search leads, and Enter runs it
  const aboutMail = page === "root" && query !== "" && !namesCommand(groups, value);
  // plan 161, pass 3: a sentence that's plainly an instruction ("Archive shipping notices older than a month") is AI's
  // first, and says what it does; any other text keeps the search first, as before
  const preference = page === "root" && canAsk && defaultCommand(query);
  const instruction = !!preference || (aboutMail && canAsk && isInstruction(query));
  // the search that found it, whatever's typed by now: the row opens among its own results, and is what acts on next
  const openFound = (id: number, query: string) => {
    close();
    // as a click on a row: a new message in the pane steps aside (it stays in the drafts), and it's a search, not Review
    // plan 475: found from over Calendar, it opens in Mail
    if (inCalendar) setSurface("mail");
    setApp({ query, checked: new Set(), scope: null, compose: null, reviewCategoryId: null });
    openConversation(id);
  };
  const mailRows = page === "root" && !preference && query && (
    <>
      <CommandGroup value="search" forceMount>
        <CommandItem forceMount value={`search\u0000${value}`} data-testid="palette-search-row" onSelect={() => { close(); if (inCalendar) setSurface("mail"); endSelection(); setApp({ query: value }); }}>
          {/* plan 108: focused, a search looks only in that account (Codex code review #4) */}
          <Search /> <span className="truncate">{soloName === null ? t("palette.searchAll", { query: value }) : t("palette.searchIn", { query: value, account: soloName })}</span>
        </CommandItem>
      </CommandGroup>
      {mail && mail.rows.length > 0 && (
        <CommandGroup value="mail" heading={t("palette.group.mail")} forceMount data-group="mail">
          <FoundMailScroll rows={mail.rows}>
          {mail.rows.map((r, i) => (
            <CommandItem key={r.id} forceMount value={`mail\u0000${r.id}`} data-testid="palette-mail" data-thread-id={r.id} data-below={i >= MAIL_SHOWN || undefined} onSelect={() => openFound(r.id, mail.query)}>
              <Mail />
              <FoundMailWords row={r} match={mail.match} excerpt={mail.excerpts.get(r.id)} />
              {/* plan 158: what tells two alike apart, as their rows in the list do: a draft, and the account */}
              {drafted.has(r.id) && <span data-testid="palette-mail-draft" className="shrink-0 text-xs font-medium text-draft-foreground">{t("list.draft")}</span>}
              {/* the account bounded, so a long one never takes the subject's room */}
              {accounts.length > 1 && <CommandDescription className="max-w-32 shrink-0" data-testid="palette-mail-account">{accounts.find((a) => a.id === r.accountId)?.displayName}</CommandDescription>}
              <CommandDescription className={cn("min-w-14 shrink-0 text-right tabular", accounts.length > 1 && "ms-0")}>{listDate(r.lastDate)}</CommandDescription>
            </CommandItem>
          ))}
          </FoundMailScroll>
        </CommandGroup>
      )}
    </>
  );
  // a page's create row, and the root's search: always there while typing, last (Enter on a match wins)
  const exact = categories.some((c) => normalizeText(c.name) === normalizeText(query));
  const create = (page === "move" || page === "addTo") && query !== "" && !exact;
  const createAnd = async () => {
    const name = query;
    const intoMove = page === "move";
    // the conversations it was picked for, before the create's wait (the selection may move meanwhile)
    const target = currentTargets();
    close();
    let id: number;
    try {
      id = await createCategory(name);
    } catch (error) {
      snack.error(t("category.addFailed", { error: error instanceof Error ? error.message : String(error) }));
      return;
    }
    if (intoMove && "ids" in target) void moveToCategory(id, target.ids, { source: "picker" });
    else if ("scope" in target) void addScopeToCategory(id, target.scope);
    else void addToCategory(id, target.ids, { source: "picker" });
  };

  const askRow = preference ? <DefaultAction request={preference} close={close} /> : (
    <CommandGroup value="ask" forceMount>
      <CommandItem forceMount value={`ask\u0000${value}`} data-testid="palette-ask-row" data-instruction={instruction || undefined} onSelect={() => { askFrom.question = value; goTo("ask"); }}>
        <AiMark /> {t(instruction ? "palette.doRow" : "palette.askRow", { query: value })}
      </CommandItem>
    </CommandGroup>
  );

  // plan 162: one step back, to where the palette was opened from: Ask opened with ⌘⇧K closes (it was two presses)
  const back = () => {
    const to = paletteBack(page, usePalettePage.getState().entry);
    if (to === null) {
      close();
      handBackKeysNow();
    } else goTo(to);
  };
  const pageName: Record<Exclude<PalettePage, "root">, string> = {
    move: t("category.picker.moveTitle"),
    addTo: t("palette.group.addTo", { count: targets }),
    remind: t("remind.title"),
    snippets: t("palette.group.snippets"),
    freeTimes: t("palette.group.freeTimes"),
    calendarAsk: t("calendar.ask"),
    calendarFree: t("calendar.ask.free"),
    ask: t("palette.ask.page"),
    askHistory: t("palette.askHistory"),
  };
  // plan 364: a page whose Esc steps back says where to (the hints said Close): Previous AI questions behind an answer
  // reached from ⌘K, a page reached from all commands
  const escTo = page === "root" ? null : paletteBack(page, entry);
  const hints = page === "ask" ? false : escTo === null ? true : [
    { keys: ["arrowup", "arrowdown"], label: t("ui.command.navigate") },
    { keys: ["enter"], label: t("ui.command.select") },
    { keys: ["escape"], label: escTo === "root" ? t("ask.allCommands") : pageName[escTo] },
  ];
  const calendarPrompt = page === "calendarAsk" ? t("calendar.ask.placeholder") : page === "calendarFree" ? t("palette.freeTimesPlaceholder") : null;
  const placeholder = calendarPrompt ?? (page === "root" ? t("palette.placeholder") : page === "remind" ? t("palette.remindPlaceholder") : page === "snippets" ? t("palette.snippetsPlaceholder") : page === "freeTimes" ? t("palette.freeTimesPlaceholder") : t("category.picker.placeholder"));

  return (
    <CommandDialog open={open}
      onOpenChange={(o) => { if (!o) { close(); handBackKeysNow(); } }}
      finalFocus={() => { const own = tookFocus.current; tookFocus.current = false; return own ? false : paletteReturn(); }}
      title={calendarPage ? pageName[page] : page === "ask" ? t("ask.dialog.title") : page === "askHistory" ? t("palette.askHistory") : t("palette.title")}
      description={calendarPrompt ?? (askPage ? t("ask.dialog.description") : t("palette.description"))}
      hints={hints} className={askPage ? ASK_FITS : undefined}>
      {/* CommandDialog (base-nova) doesn't provide the cmdk root itself */}
      <Command
        className="min-h-0"
        // plan 165: Ask opening on the answer it left comes back to the source row that was chosen
        defaultValue={open && page === "ask" ? askChosen() : undefined}
        // plan 446: and a task's rows open on their first
        {...(askPick !== null ? { value: askPick } : {})}
        // cmdk's Ctrl+J/K/N/P: off the Mac Ctrl+K is the palette's own chord (it closes it)
        vimBindings={isMac}
        // the palette filters and orders (arrange): cmdk keeps the selection and the keys
        shouldFilter={false}
        onKeyDownCapture={(e) => {
          if (page === "root") return;
          // a popup a page opened is portalled out of the palette: its keys are its own, so its
          // Esc closes it and not the page under it (plan 161, pass 3)
          if (!e.currentTarget.contains(e.target as Node)) return;
          // and while it's open, its trigger's Esc is the popup's too: it closes it, not the page (Codex review)
          if (e.key === "Escape" && (e.target as Element | null)?.closest?.("[data-popup-open]")) return;
          // a page: Esc, or Backspace with nothing typed, goes back to all commands (Esc at the root closes)
          // (not while an input method composes, nor a held Backspace that just emptied the text)
          if (imeKey(e.nativeEvent)) return;
          // plan 364: a held Esc is one step back (an answer's goes to Previous AI questions: its repeat closed them)
          if (e.key === "Escape" && e.repeat) {
            e.preventDefault();
            e.stopPropagation();
            return;
          }
          // plan 364: ⌘N on Ask's pages is New question, before cmdk or the app's keys see it (held down, it's one)
          if (paletteKeys.newQuestion && chordOf({ key: e.key, meta: e.metaKey, ctrl: e.ctrlKey, alt: e.altKey, shift: e.shiftKey }, isMac) === NEW_QUESTION_KEYS) {
            e.preventDefault();
            e.stopPropagation();
            if (!e.repeat) paletteKeys.newQuestion();
            return;
          }
          // plan 141: a running answer stops first; a second Esc goes back
          if (e.key === "Escape" && paletteKeys.escape?.()) {
            e.preventDefault();
            e.stopPropagation();
            return;
          }
          // only the palette's own input: a follow-up box types its own Backspace
          const inInput = (e.target as Element | null)?.closest?.("[data-testid=palette-input]") != null;
          if (e.key === "Escape" || (e.key === "Backspace" && inInput && value === "" && !e.repeat && !e.metaKey && !e.ctrlKey)) {
            e.preventDefault();
            e.stopPropagation();
            back();
          }
        }}
      >
        {page === "ask" || page === "askHistory" ? (
          <AskPages page={page} value={value} setValue={setValue} onBack={back} onClose={close} />
        ) : (
        <>
        <CommandInput
          placeholder={placeholder}
          value={value}
          onValueChange={setValue}
          ref={inputRef}
          // plan 188: its name (cmdk labels it with nothing; the placeholder isn't one)
          aria-label={calendarPrompt ?? t("palette.input")}
          data-testid="palette-input"
          addon={
            page !== "root" && (
              // the page's name, its × the way back (Enter and Space on it stay out of the list's keys)
              <Chip
                data-testid="palette-page"
                onRemove={back}
                removeLabel={t("palette.back")}
                removeProps={{ "data-testid": "palette-back", onKeyDown: (e) => (e.key === "Enter" || e.key === " ") && e.stopPropagation() }}
              >
                {pageName[page]}
              </Chip>
            )
          }
        />
        {/* plan 158: as tall as what it holds, up to its maximum: the field stays put, the footer follows the last row.
            Taller than the base list where the window has room, so the places under an open conversation's actions show */}
        <CommandList ref={wholeRows} aria-busy={freeTimes?.kind === "free" && freeTimes.refreshing} label={t("palette.results")} className="relative max-h-[min(30rem,55vh)] data-more:[mask-image:linear-gradient(to_top,transparent,black_0.375rem)]">
          {/* a row offered below says it already: the root's search while typing, a page's create */}
          {page === "calendarAsk" && inCalendar && <CalendarAnswers query={query} onFree={() => goTo("calendarFree")} close={close} />}
          {page !== "calendarAsk" && !(page === "root" && query) && !create && <CommandEmpty>{t("palette.empty")}</CommandEmpty>}
          {instruction && askRow}
          {aboutMail && mailRows}
          {groups.map(({ group, commands: list }) => (
            // an ASCII value: cmdk finds a group to sort it by its URL-encoded value (a heading with spaces never matched)
            <CommandGroup key={group} value={group} heading={group === "snippetsManage" && snippets.length === 0 && !query ? t("palette.snippets.empty") : group === "item" && itemWords ? <ItemHeading words={itemWords} /> : group === "conversation" && named ? <TargetHeading row={named} /> : HEADINGS[group](targets)} data-group={group}>
              {list.map(({ command: c, alias }) => {
                return (
                  <CommandItem key={`${group}:${c.id}`} value={itemValue(c)} disabled={c.disabled} data-testid={c.testId} data-command={c.id} data-variant={c.destructive ? "destructive" : undefined} onSelect={() => select(c)}>
                    {c.icon} <span className="truncate">{c.display ?? c.label}</span>
                    {alias && <span className="shrink-0 text-muted-foreground" data-testid="palette-alias">({alias})</span>}
                    {c.hint && <CommandDescription>{c.hint}</CommandDescription>}
                    {c.shortcut && <CommandShortcut keys={c.shortcut} className={c.hint ? "ms-3" : undefined} />}
                  </CommandItem>
                );
              })}
            </CommandGroup>
          ))}
          {create && (
            <CommandGroup value="create" forceMount>
              <CommandItem forceMount value={`create\u0000${query}`} data-testid="palette-create" onSelect={() => void createAnd()}>
                <Plus /> {t(page === "move" ? "category.picker.createAndMove" : "category.picker.create", { name: query })}
              </CommandItem>
            </CommandGroup>
          )}
          {!aboutMail && mailRows}
          {/* plan 141: last, like search: Enter on a command that matches still wins */}
          {page === "root" && query && canAsk && !instruction && askRow}
        </CommandList>
        </>
        )}
      </Command>
    </CommandDialog>
  );
}
