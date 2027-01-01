import { replyReady, useReply } from "~/lib/replies";
import { simulatePurchase } from "~/lib/dev-purchase";
import { closePreviewRow, leavePreview } from "~/state/action-preview";
import { goToFolder } from "~/lib/account-folders";
import { settleGoing, visit } from "~/lib/going";
import { switchToNumber } from "~/lib/spaces";
import { aiFeaturesOffered } from "~/lib/ai";
import { commandOn, resolveKey, type Command } from "@terno/core";
import { act, openCompose, toggleRead, toggleStar, undoLast } from "~/lib/actions";
import { togglePin } from "~/lib/pins";
import { focusReader, movePane } from "~/lib/pane-focus";
import { announce } from "~/lib/announce";
import { clearSelection, extendSelection, isMac, keyThread, selectAll, selectWhere, toggleCurrent } from "~/lib/select";
import { openFocusedMenu, openMenuForSelection } from "~/components/thread-menu";
import { chooseOpenThread, getApp, inArchiveList, markSelectionIntent, noteTravel, setApp, shownSurface } from "~/state/app";
import { calendarCommands } from "~/calendar/state";
import { setSurface } from "~/lib/surface";
import { previewSetup, setupShown } from "~/lib/first-run";
import { openSettings } from "~/lib/settings-place";
import { listAnchor, loadMore, useList } from "~/state/list";
import { clearRapidSelection, loadThread, markRapidSelection, useThreads } from "~/state/threads";
import { warmNext } from "~/lib/warm";
import { acceptSuggestion, answerReview, rejectSuggestion } from "~/lib/categorize";
import { leaveReview } from "~/lib/review";
import { digestMorph } from "~/lib/morph";
import { backToDigest, digestHasKeys, digestKeys, digestListBeside, openFeedRow, useFeedRow, useToday } from "~/state/today";
import { doneOnSelected, handOnSelected, laterOnSelected, removeOnSelected } from "~/lib/today-task";
import { conversationKeys } from "~/lib/conversation-keys";
import { printCommand } from "~/lib/print-open";
import { checkForUpdates } from "~/lib/updates";
import { closeEmptySearch, focusRows, focusSearch, listScroller } from "~/components/thread-list";
import { closeFeedConversation } from "~/lib/feed-pane";
import { backToRow, clearPeopleSearch, closePersonConversation, focusPeopleSearch, leavePerson, movePerson, openPeople, personKeyAct, personWrite, pinPersonHere, returnFromPeople } from "~/lib/people";
import { popupOpen } from "~/components/composer/controller";
import { feedPlace, feedScroller, focusFeed, openFeedKeyRow } from "~/lib/feed-focus";
import { snackbarControls } from "~/components/category-snackbar";
import { setListFilter, toggleUnreadFilter } from "~/lib/unread";
import { showChristmasOfferForDev } from "~/lib/christmas-offer";
import { openProOffer } from "~/lib/pro-offer";
import { useAskOffer } from "~/lib/ask-offer";
import { markKeyed } from "~/lib/input-way";
import { closeReader, currentPage, goBack, goForward, listLayout, menuNav, openThread, readerShown } from "~/lib/page";
import type { DraftMode } from "@terno/core/rpc";
import { t } from "@terno/i18n";
import { snack } from "~/lib/snack";
import { noteOpen, openRemind } from "~/lib/reminders";
import { toggleAsk, toggleCalendarAsk, togglePalette, toggleSnippets } from "~/lib/palette-open";
import { showTipsAgain } from "~/lib/tips";
import { keyUsed } from "~/lib/shortcut-nudge";
import { openAiDraft } from "~/lib/ai-draft";
import { draftCommands, draftKeyOf } from "~/lib/draft-commands";
import { stopSummary, useSummaries } from "~/lib/summaries";
import { openFind, stepMatches } from "~/lib/reader-find";

/** Toggles act once per press: no key repeat, and the desktop menu's echo of a key just handled is dropped. */
// (plan 333: ⌘⇧K held down asks once: a repeat would open and close Ask, or stack its snack; Help → Command Palette shows
// ⌘K as its accelerator, so the menu may echo the key, in either order: the second within ECHO_MS is dropped)
const TOGGLES = new Set<Command>(["nav.back", "nav.forward", "ask.open", "calendar.ask", "palette.open", "thread.pin"]);
const ECHO_MS = 300;
const lastKey = new Map<Command, number>();
const lastMenu = new Map<Command, number>();

/** a next page asked for by j at the end of the loaded rows (one at a time) */
let stepping = false;
/** every move: a page that answers after the user moved again (or left the page) doesn't move for them */
let moves = 0;
/** timestamp of the previous keyboard step (plan 360: only rapid repeat steps debounce hydration) */
let lastStepAt = 0;
const RAPID_STEP_MS = 120;

/**
 * Plan 188: a key moved the cursor, so focus comes along or hears where it went. On a control outside the list and the
 * conversation (a sidebar row, a toolbar button) the list takes it, and reads the row; in the conversation, focus the step took
 * away (a header of the conversation that left) goes to the reader, which is named by the new subject; focus that's still
 * there hears the subject.
 */
function followCursor(id: number, before: Element | null): void {
  const reader = () => document.querySelector<HTMLElement>("[data-testid=reader]");
  // (a full message over the conversation is the conversation's too: Codex review)
  const inReader = !!before && (!!reader()?.contains(before) || !!before.closest("[data-testid=full-message]"));
  if (!inReader) {
    // (with focus nowhere, the page itself, nothing is pulled: the list's keys work from there as they always did)
    if (before && before !== document.body && !before.closest("[data-list-section]")) focusRows();
    // plan 210 (Codex code review): the feed's items are buttons of their own: the keys go with the item j/k opened, so
    // Enter and D are that one's
    else if (getApp().today && before?.closest("[data-testid=wm-feed]")) requestAnimationFrame(() => getApp().selectedId === id && focusFeed({ quiet: true }));
    return;
  }
  const said = useList.getState().items.find((t) => t.id === id);
  requestAnimationFrame(() => {
    if (getApp().selectedId !== id) return;
    const active = document.activeElement;
    if (!active || active === document.body) focusReader(reader());
    else if (said) announce(t("reader.announce.opened", { subject: said.subject || t("common.noSubject"), from: said.fromName }));
  });
}

/**
 * Plan 210 (iteration 2): j/k in What matters walk its rows, two of one conversation two steps: the open row (else the one
 * a conversation was put away from) to the next, which opens its conversation (or, a sibling, only moves the reader's
 * target), the history's next page asked for at the end.
 */
function feedMove(delta: number, byKey: boolean): void {
  const { rows } = useToday.getState();
  // (the feed's own answer still on its way: its last rows aren't on screen, Codex code review)
  if (rows.length === 0 || useList.getState().itemsKey !== useList.getState().key) return;
  const from = feedPlace();
  const current = from === null ? -1 : rows.findIndex((r) => r.id === from);
  if (current + delta > rows.length - 1) void loadMore();
  const next = rows[Math.max(0, Math.min(rows.length - 1, current + delta))]!;
  const s = getApp();
  if (next.id === useFeedRow.getState().opened && next.threadId === s.selectedId) {
    markSelectionIntent();
    chooseOpenThread();
    return;
  }
  const now = performance.now();
  const rapid = byKey && now - lastStepAt < RAPID_STEP_MS;
  lastStepAt = byKey ? now : 0;
  if (rapid) markRapidSelection(next.threadId);
  else {
    clearRapidSelection();
    if (readerShown()) void loadThread(next.threadId);
  }
  noteOpen(next.threadId);
  const before = document.activeElement;
  openFeedRow(next.id);
  setApp({ selectedId: next.threadId });
  if (byKey) followCursor(next.threadId, before);
  feedScroller.toRow?.(next.id);
}

export function move(delta: number, byKey = false, fromPagination = false) {
  if (getApp().today) return feedMove(delta, byKey);
  // plan 281: People's list is of people; a conversation open from a person's page has no neighbours to step to
  if (getApp().people) return void (getApp().selectedId === null && movePerson(delta));
  const { items, index, nextCursor } = useList.getState();
  if (items.length === 0) return;
  const s = getApp();
  const from = s.selectedId;
  const current = from !== null ? (index.get(from) ?? -1) : -1;
  const onPage = listLayout() && currentPage() === "thread";
  const pastEnd = onPage && delta > 0 && current + delta > items.length - 1 && nextCursor;
  // the same step again while its page is on its way: one step (it doesn't cancel the first)
  if (pastEnd && stepping) return;
  const mine = ++moves;
  // past the last loaded row with one open beside List: the next page first, then its first row opens
  if (pastEnd) {
    stepping = true;
    void loadMore().then((ok) => {
      stepping = false;
      const still = mine === moves && getApp().selectedId === s.selectedId && listLayout() && currentPage() === "thread";
      if (!ok && still) snack.error(t("reader.olderFailed"));
      else if (still && useList.getState().items.length > items.length) move(delta, byKey, true);
    });
    return;
  }
  // nothing open (plan 578: an Inbox pill just chosen): the first row on screen, either way
  const seen = from === null ? index.get(listAnchor.firstVisible?.() ?? -1) : undefined;
  const next = seen ?? Math.max(0, Math.min(items.length - 1, current + delta));
  const id = items[next]!.id;
  // plan 87: the user stepped onto it (Split shows it; in List's list page the dwell finds no reader and nothing ends)
  noteOpen(id);
  if (id === s.selectedId) { markSelectionIntent(); chooseOpenThread(); return; }
  const now = performance.now();
  const rapid = byKey && !fromPagination && now - lastStepAt < RAPID_STEP_MS;
  lastStepAt = byKey && !fromPagination ? now : 0;
  if (rapid) markRapidSelection(id);
  else {
    clearRapidSelection();
    if (readerShown()) void loadThread(id);
  }
  const before = document.activeElement;
  // the cursor moves; in Split that opens it, in List's list page it's only the cursor (Enter opens)
  setApp({ selectedId: id });
  // plan 395: the way it went (j/k, the arrows, Newer and Older), so a removal of this row steps on the same way
  noteTravel(id, delta < 0 ? -1 : 1);
  if (byKey) followCursor(id, before);
  // where it is now: a read row the filter kept may have just left above it
  listScroller.scrollToIndex?.(useList.getState().index.get(id) ?? next);
  // the next two in the direction of travel, so the next keypress renders from cache (plan 221; R12 is its gate)
  warmNext([next + delta, next + 2 * delta].flatMap((n) => items[n]?.id ?? []));
}

/** A message's header has the keys (N and P put you there): o is its own, as Enter is. */
function onMessageHeader(): boolean {
  const header = document.activeElement;
  return header instanceof HTMLElement && header.dataset.testid === "message-toggle";
}

/** Enter / o: into the conversation; in List, it opens beside the list first. */
function openCurrent() {
  // on a message's header (N and P put you there), o opens it as Enter does
  const header = document.activeElement;
  if (onMessageHeader()) return (header as HTMLElement).click();
  const id = getApp().selectedId;
  if (!listLayout()) {
    if (id !== null) {
      clearRapidSelection();
      void loadThread(id);
      markSelectionIntent();
      chooseOpenThread();
      noteOpen(id);
    }
    setApp({ readerOpen: true });
    // plan 188: into the conversation, as List's page does (the reader is named by its subject)
    if (id !== null) focusReader();
    return;
  }
  if (id === null) return;
  openThread(id);
  if (focusReader()) return;
  // it's drawn by the next frame: the keys go into it then, unless they've gone somewhere else meanwhile
  const from = document.activeElement;
  requestAnimationFrame(() => {
    const at = document.activeElement;
    if (getApp().selectedId === id && readerShown() && (at === from || !at || at === document.body)) focusReader();
  });
}

/** r / a / f (and the palette's Reply): on List's list page, the conversation opens first (its draft is in it; R3). */
/** / and the palette's Search mail: the field, wherever the list is. */
export function focusSearchField(): void {
  // plan 281: People's field finds people
  if (getApp().people) return focusPeopleSearch();
  focusSearch();
}

export function reply(mode: DraftMode) {
  // What matters with nothing open: the conversation of the row the keys are on opens, its reply in it
  if (getApp().selectedId === null) openFeedKeyRow();
  const id = getApp().selectedId;
  // nothing to answer, nothing started: a new message is c's
  if (id === null) return;
  if (listLayout() && currentPage() === "list") openThread(id);
  // plan 144: a reply ready here is what reply means. R is Use, so it answers as the card's Reply | Reply all says (owner's decisions 2); `a` is Reply all
  if (mode !== "forward" && replyReady(id)) return void useReply(id, mode === "reply" ? undefined : mode);
  void openCompose(mode);
}

/** ⇧U / ⇧A: the list's quick filter. */
function filterList(filter: "unread" | undefined) {
  setListFilter(filter);
}

/** Esc: in List, what's open beside the list goes (a selection made beside it first), else a preview's open conversation, else the preview, else the multi-selection ends, else from a search's results to its field (plan 158: the query kept, the field's own Esc leaves). */
function escape() {
  // an open popover or menu takes Esc first (its own document listener closes it), even while the keyboard is still on
  // what opened it: the reader's Change… or Later, opened and Esc'd before focus moved in, never puts the conversation away
  if (popupOpen()) return;
  const s = getApp();
  // plan 162 (after ai162-r03): a summary being written in the reader stops first, as Esc stops ⌘J and Ask
  if (s.selectedId !== null && useSummaries.getState().byThread.get(s.selectedId)?.kind === "running") return void stopSummary(s.selectedId);
  // plan 161, pass 2: a newsletter the digest opened goes back to the digest first (plan 251: the list beside it glides back)
  if (backToDigest(digestMorph)) return;
  // plan 204 (the feed), plan 210: What matters' feed puts away what's open beside it, a conversation or the digest's page
  // (whose keys were the page's), back on its item
  // plan 457: the page's ticks go first, as a list's selection does; the next Esc puts the page away
  if (digestHasKeys() && !digestListBeside() && digestKeys.current!.clearTicks(true)) return;
  if (!s.checked.size && !s.scope && closeFeedConversation()) return;
  // plan 281: a conversation opened from a person's page goes back to the page (Split); in List, it
  // closes as any does, and from a person's page there, Esc goes back to the list
  // (from "Open in People": back to that conversation first)
  if (closePersonConversation() || returnFromPeople() || backToRow() || clearPeopleSearch()) return;
  if (s.people && s.person !== null && listLayout() && currentPage() === "list") return leavePerson();
  const open = listLayout() ? currentPage() : "list";
  // (plan 590: rows checked beside it go first; from inside a new message, Esc is the message's)
  const picked = s.checked.size > 0 || s.scope !== null;
  if (open !== "list" && (!picked || (open === "compose" && document.activeElement?.closest("[data-testid=list-page]")))) closeReader();
  // plan 161, pass 2: a matched conversation open in the reader closes first, back to the rule; then the preview ends
  else if (s.actionPreview) { if (listLayout() || !closePreviewRow()) leavePreview(); }
  else if (picked) clearSelection();
  else if (s.query) focusSearch();
  // plan 159: Review is a place Esc leaves, for where it was entered from
  else if (s.reviewCategoryId !== null) leaveReview();
  else closeEmptySearch();
}

/** y / n answer the reader's first "¿Categoría?" chip; in a category's Review list, that category's (plan 80). */
function answerSuggestion(yes: boolean) {
  const { selectedId: id, reviewCategoryId: review } = getApp();
  if (id !== null && review !== null && useList.getState().index.has(id)) return void answerReview(id, review, yes);
  const s = id === null ? undefined : useThreads.getState().details.get(id)?.categorization?.suggestions[0];
  if (id === null || !s) return;
  void (yes ? acceptSuggestion(id, s.categoryId) : rejectSuggestion(id, s.categoryId));
}

/**
 * ⌘Enter that no form took: from a draft's own controls, or with focus nowhere (a click on the pane's blank space) while
 * a new message is on screen, it's that message's Send, which says at the field what stops it (plan 158). Never from a
 * dialog, a menu or another field: those keep the key.
 */
function shownDraft() {
  const el = document.activeElement, s = getApp();
  const nowhere = !el || el === document.body;
  return draftCommands(draftKeyOf(el) ?? (nowhere && s.dialog === null && !s.menuOpen ? s.compose?.key : null));
}

export function sendShownDraft(): void {
  shownDraft()?.send();
}

/**
 * Plan 573: a key that walks or grows the list from List's selection bar is the rows', at either end of the list too: with
 * a button of the bar still focused (Delete), the next Enter would act on every row selected.
 */
function keysToRows(): void {
  if (document.activeElement?.closest("[data-selection-dock]")) focusRows();
}

const HANDLERS: Partial<Record<Command, () => void>> = {
  // plan 162 (after ai162-r02): the digest page has the list's keys while it has the keys: its rows, not Today's behind it
  "list.next": () => (digestHasKeys() ? digestKeys.current!.step(1) : (keysToRows(), move(1, true))),
  "list.prev": () => (digestHasKeys() ? digestKeys.current!.step(-1) : (keysToRows(), move(-1, true))),
  // a focused message's header keeps o as its own (it toggles, as Enter does), the digest's keys or not (Codex review)
  "list.open": () => (!onMessageHeader() && digestHasKeys() ? digestKeys.current!.open() : openCurrent()),
  "list.toggleSelect": () => (digestHasKeys() ? digestKeys.current!.toggle() : toggleCurrent()),
  // plan 251 (Codex critique): the digest's list beside a newsletter is the list: the feed under it is out of reach, so
  // nothing selects there (its checks would take the reader and what e acts on)
  // plan 457: with the page's keys (the page, or the list beside), ⌘A ticks its rows and * n unticks them; the rest select
  // nothing (the feed behind the page is out of reach there too, Codex critique)
  "list.selectAll": () => (digestHasKeys() ? digestKeys.current!.selectAll() : selectAll()),
  "list.selectNone": () => (digestHasKeys() ? void digestKeys.current!.clearTicks(false) : clearSelection()),
  "list.selectRead": () => !digestHasKeys() && selectWhere((t) => !t.unread),
  "list.selectUnread": () => !digestHasKeys() && selectWhere((t) => t.unread),
  "list.selectStarred": () => !digestHasKeys() && selectWhere((t) => t.starred),
  "list.extendNext": () => !digestHasKeys() && (keysToRows(), extendSelection(1)),
  "list.extendPrev": () => !digestHasKeys() && (keysToRows(), extendSelection(-1)),
  "list.menu": () => {
    // plan 106: a focused sidebar row with a menu of its own opens that one
    if (!openFocusedMenu()) openMenuForSelection();
  },
  "list.toggleUnread": toggleUnreadFilter,
  "list.filterUnread": () => filterList("unread"),
  "list.filterAll": () => filterList(undefined),
  "reader.close": escape,
  "nav.back": goBack,
  // plan 475: the surfaces, and Calendar's own keys
  "surface.mail": () => setSurface("mail"),
  "surface.calendar": () => setSurface("calendar"),
  "calendar.ask": toggleCalendarAsk,
  "calendar.today": calendarCommands.today,
  "calendar.next": calendarCommands.next,
  "calendar.prev": calendarCommands.prev,
  "calendar.day": () => calendarCommands.view("day"),
  "calendar.week": () => calendarCommands.view("week"),
  "calendar.month": () => calendarCommands.view("month"),
  "calendar.list": () => calendarCommands.view("list"),
  "calendar.new": calendarCommands.new,
  "calendar.delete": calendarCommands.delete,
  "calendar.close": calendarCommands.close,
  "nav.forward": goForward,
  // plan 457: on Automated mail (or the digest), e takes the ticked rows, else the page's row; beside, the open newsletter
  // (plan 483: nothing in an Archive list, whose rows are archived)
  "thread.archive": () => void (digestHasKeys() && digestKeys.current!.archive() ? undefined : inArchiveList(getApp()) ? undefined : act("archive")),
  // plan 457: on the page they'd reach the feed's checks behind it; beside, the open newsletter's (it moves on)
  "thread.trash": () => void (digestOnPage() ? undefined : act("trash")),
  "thread.spam": () => void (digestOnPage() ? undefined : act("spam")),
  "thread.star": () => toggleStar(),
  // plan 456: in People, the person (a conversation open over their page keeps p for itself)
  "thread.pin": () => (hasTargets() ? togglePin() : pinPersonHere()),
  "thread.markRead": () => void act("markRead"),
  "thread.markUnread": () => void act("markUnread"),
  "thread.toggleRead": () => toggleRead(),
  "thread.category": () => hasTargets() && setApp({ dialog: "categoryPicker", pickerMode: "toggle" }),
  "thread.move": () => hasTargets() && setApp({ dialog: "categoryPicker", pickerMode: "move" }),
  "thread.remind": () => hasTargets() && openRemind(),
  "message.next": () => conversationKeys.current?.step(1),
  "message.prev": () => conversationKeys.current?.step(-1),
  "message.toggleAll": () => conversationKeys.current?.toggleAll(),
  "action.undo": undoLast,
  "thread.print": () => printCommand("print"),
  "thread.exportPdf": () => printCommand("pdf"),
  // plan 281: on a person's page, a message to them (its New message)
  "compose.new": () => void (personWrite() || openCompose("new")),
  "compose.reply": () => reply("reply"),
  "compose.replyAll": () => reply("replyAll"),
  "compose.forward": () => reply("forward"),
  "compose.send": sendShownDraft,
  "compose.ai": () => openAiDraft(),
  "compose.cc": () => draftCommands(draftKeyOf(document.activeElement) ?? getApp().compose?.key)?.showCc(),
  "compose.bcc": () => draftCommands(draftKeyOf(document.activeElement) ?? getApp().compose?.key)?.showBcc(),
  "search.focus": focusSearchField,
  "palette.open": togglePalette,
  "snippets.open": toggleSnippets,
  "ask.open": () => toggleAsk(),
  "go.inbox": () => goToFolder("inbox"),
  "go.starred": () => goToFolder("starred"),
  "go.sent": () => goToFolder("sent"),
  "go.archive": () => goToFolder("archive"),
  "go.trash": () => goToFolder("trash"),
  "go.reminders": () => visit({ reminders: true }),
  "go.people": () => void (aiFeaturesOffered(getApp()) && openPeople()),
  // plan 326: nothing while spaces are off (switchToNumber finds none to go to)
  "space.all": () => switchToNumber(0),
  "space.1": () => switchToNumber(1),
  "space.2": () => switchToNumber(2),
  "space.3": () => switchToNumber(3),
  "space.4": () => switchToNumber(4),
  "space.5": () => switchToNumber(5),
  "space.6": () => switchToNumber(6),
  "space.7": () => switchToNumber(7),
  "space.8": () => switchToNumber(8),
  "space.9": () => switchToNumber(9),
  "help.shortcuts": () => setApp({ dialog: "shortcuts" }),
  // plan 246: where Settings was left
  "settings.open": () => openSettings(),
  "suggestion.accept": () => answerSuggestion(true),
  "suggestion.reject": () => answerSuggestion(false),
  "snackbar.action1": () => snackbarControls.current?.action(1),
  "snackbar.action2": () => snackbarControls.current?.action(2),
  "snackbar.action3": () => snackbarControls.current?.action(3),
  "snackbar.action4": () => snackbarControls.current?.action(4),
  "snackbar.action5": () => snackbarControls.current?.action(5),
  "snackbar.only": () => snackbarControls.current?.only?.(),
  "snackbar.undo": () => snackbarControls.current?.undo(),
  "snackbar.close": () => snackbarControls.current?.close(),
};

/** Plan 188: commands whose handler says whether it did anything: a key nothing took is left to the browser (F6 on the web). */
const DECIDES: Partial<Record<Command, () => boolean>> = {
  // not from a dialog or menu: the panes are under them
  "pane.next": () => getApp().dialog === null && !getApp().menuOpen && movePane(1),
  "pane.prev": () => getApp().dialog === null && !getApp().menuOpen && movePane(-1),
  // plan 204 (after the panel): Done on Today's selected row with a date or a promise; elsewhere the key is left alone
  "today.done": () => !digestHasKeys() && (personKeyAct("done") || doneOnSelected()),
  // plan 210 (iteration 1, the owner): Later (b) and Remove (⇧D) on that same item, by the same rule
  "today.later": () => !digestHasKeys() && (personKeyAct("later") || laterOnSelected()),
  "today.remove": () => !digestHasKeys() && (personKeyAct("dismiss") || removeOnSelected()),
  // plan 210 (iteration 5): Change… (⇧B) and Hand to… (⇧F) on that same item
  "today.handTo": () => !digestHasKeys() && handOnSelected(),
  // plan 317: the open conversation's find bar, and the reader's next and previous match; with nothing to find in, ⌘F is
  // the browser's (the web) and ⌘G nothing
  "reader.find": () => getApp().dialog === null && !getApp().menuOpen && openFind(),
  "reader.findNext": () => getApp().dialog === null && !getApp().menuOpen && stepMatches(1),
  "reader.findPrevious": () => getApp().dialog === null && !getApp().menuOpen && stepMatches(-1),
};

/** Plan 317: keys the desktop's menu holds (Edit → Find): its accelerators fire wherever focus is, so the renderer leaves them. */
const MENU_OWNED = new Set<Command>(["reader.find", "reader.findNext", "reader.findPrevious"]);
const menuOwns = (command: Command): boolean => MENU_OWNED.has(command) && window.ternoDesktop?.menuOwnsFind === true;

const hasTargets = () => keyThread() !== null || getApp().checked.size > 0;
/** Plan 457: the digest's page (not the list beside a newsletter) has the keys: what acts on a conversation reaches none. */
const digestOnPage = () => digestHasKeys() && !digestListBeside();

function isEditable(el: Element | null, e: KeyboardEvent): boolean {
  if (!el) return false;
  const tag = el.tagName;
  // plan 469: a select (Base UI's trigger is a combobox) types to choose, as a native one does: e on "week" isn't
  // Archive. Only what it types: Esc on a closed one still leaves Review (Codex review)
  if (el.getAttribute("role") === "combobox" && e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) return true;
  // a recipient chip has focus inside its field (plan 34): Backspace, Delete and letters are the field's, never the conversation's
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (el as HTMLElement).isContentEditable || el.closest("[data-recipient-field]") !== null;
}

/** a text field has focus (what it types is its own) */
const typingIn = (el: Element | null): boolean => !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || (el as HTMLElement).isContentEditable);

/**
 * Plan 188: where arrows, Delete and Backspace aren't the conversation's: a sidebar row (the pane of places, where a
 * screen reader user stands on "Inbox", and Delete took the open conversation with it), and a control with its own use
 * for them (a tab, a switch, a slider, a pane's edge, a menu item). Elsewhere a button keeps them for the mail, as it
 * always did: a click leaves focus on Select all, Star or Archive, and Backspace or ↓ goes on acting on the selection.
 */
const OWN_KEYS = "select, summary, [role=tab], [role=menuitem], [role=menuitemradio], [role=menuitemcheckbox], [role=switch], [role=checkbox], [role=radio], [role=slider], [role=separator], [role=treeitem], [role=combobox], [role=spinbutton]";
function onControl(el: Element | null): boolean {
  if (!el || el === document.body) return false;
  // plan 272: a view over the conversation that scrolls by them (Show original) marks itself data-own-keys
  return !!el.closest("#app-sidebar, [data-own-keys]") || el.matches(OWN_KEYS);
}

/** A focused control that Enter and Space activate natively (disclosures, buttons, links). */
function activates(el: Element | null, e: KeyboardEvent): boolean {
  if (!el || e.metaKey || e.ctrlKey || e.altKey || (e.key !== "Enter" && e.key !== " ")) return false;
  return el.tagName === "BUTTON" || el.tagName === "A" || el.tagName === "SUMMARY" || el.getAttribute("role") === "button";
}

/**
 * While the setup (or its preview over a real mailbox) is up, a command that passes over dialogs stays out too: ⌘J or ⌘P in
 * its sample would reach the real draft or conversation behind it (plan 501, Codex's code review). Settings and the palette
 * are asked for by name.
 */
const behindSetup = (command: Command): boolean => setupShown() && command !== "settings.open" && command !== "palette.open";

/**
 * One document-level handler; commands are resolved by the pure resolver in
 * @terno/core. The desktop's menu commands run through the same handlers.
 */
export function installKeyboard(): () => void {
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing) return;
    // a blocking screen (the web's lifecycle) makes the app inert: its shortcuts wait with it
    if (document.getElementById("root")?.inert) return;
    // Enter / Space on a focused button or link is that control's own (native activation)
    if (activates(document.activeElement, e)) return;
    const s = getApp();
    const result = resolveKey(
      { key: e.key, meta: e.metaKey, ctrl: e.ctrlKey, alt: e.altKey, shift: e.shiftKey, altGraph: e.getModifierState("AltGraph") },
      {
        editable: isEditable(document.activeElement, e),
        composing: s.compose !== null && document.activeElement?.closest("[data-testid=composer]") !== null,
        // the context menu is modal for the keyboard: its arrows, Enter and typeahead apply
        // the setup, and its preview over a real mailbox, are modal too (the Codex code review: Delete behind it trashed mail)
        // plan 432: so is Ask's offer from the footer (the Codex code review: Delete in it trashed the open conversation)
        dialogOpen: s.dialog !== null || s.menuOpen || setupShown() || useAskOffer.getState().open,
        snackbar: s.snackbar,
        onControl: onControl(document.activeElement),
        characterKeys: s.settings?.characterKeys !== false,
        // plan 475: Mail's keys never reach Calendar, nor Calendar's Mail
        surface: shownSurface(s),
        calendar: s.settings?.calendarEnabled === true,
      },
      s.pendingKeys,
      undefined,
      isMac,
    );
    if (result.pending !== s.pendingKeys) setApp({ pendingKeys: result.pending });
    if (!result.command) return;
    if (behindSetup(result.command)) return e.preventDefault();
    if (menuOwns(result.command)) return;
    const decides = DECIDES[result.command];
    if (decides) {
      if (decides()) {
        e.preventDefault();
        keyUsed(result.command);
      }
      return;
    }
    const handler = HANDLERS[result.command];
    if (!handler) return;
    // with no draft to send, ⌘Enter is left to whoever else takes it (an action preview's Apply)
    if (result.command === "compose.send" && !shownDraft()) return;
    e.preventDefault();
    if (TOGGLES.has(result.command)) {
      if (e.repeat) return;
      // the menu's echo came first (plan 333): the key is the same press
      if (performance.now() - (lastMenu.get(result.command) ?? -Infinity) < ECHO_MS) return;
      lastKey.set(result.command, performance.now());
    }
    performance.mark(`key:${result.command}`);
    handler();
    // plan 333: someone who uses the key never gets its hint
    keyUsed(result.command);
  };
  document.addEventListener("keydown", onKeyDown);
  // Archivo → Imprimir… / Exportar como PDF…, Ver → Filtrar por no leídos: the handler decides like it does for the key
  // (the accelerator may have fired from a mail's frame); a toggle's menu echo of a key just handled is dropped
  const offMenu = window.ternoDesktop?.onCommand?.((command) => {
    // Terno → Check for Updates…: not a key, answered with a snack
    if (command === "updates.check") return void checkForUpdates();
    // plan 333: Help → Show Tips Again
    if (command === "tips.reset") return showTipsAgain();
    // Help → Keyboard Shortcuts: as `?`, only over nothing (Settings may hold an edit it would close; Codex code review #1)
    if (command === "help.shortcuts") return void (getApp().dialog === null && setApp({ dialog: "shortcuts" }));
    // Help → Show Setup Again… (plan 297, a local build only): over whatever dialog is open
    if (command === "setup.show") {
      setApp({ dialog: null });
      return previewSetup();
    }
    // plan 345: Dev Stuff → Simulate a Pro Purchase (a local build only)
    if (command === "dev.simulatePurchase") return void simulatePurchase();
    // plan 348: Dev Stuff → Show Pro Offer (a local build only): in place of whatever dialog is open
    if (command === "dev.showProOffer") return void openProOffer();
    // plan 465: Dev Stuff → Show Christmas Offer (a local build only): the sidebar's card, whatever the month
    if (command === "dev.showChristmasOffer") return void showChristmasOfferForDev();
    if (behindSetup(command)) return;
    // plan 473: Back leaves the place now; while typing, ⌘[ and ⌘] are the field's (the composer's outdent and indent),
    // and the accelerator's echo of them is dropped, as the key itself is
    if ((command === "nav.back" || command === "nav.forward") && (typingIn(document.activeElement) || !menuNav(command === "nav.back"))) return;
    if (TOGGLES.has(command) && performance.now() - (lastKey.get(command) ?? -Infinity) < ECHO_MS) return;
    if (TOGGLES.has(command)) lastMenu.set(command, performance.now());
    // the menu's accelerators are keys too (Edit → Find's, Help → Command Palette's): what they open is there at once
    // (plan 460, the Codex code review: ⌘P's command may come before its key, after a click)
    markKeyed();
    keyUsed(command);
    // plan 475: a command for the surface that isn't shown does nothing (Print, Find, the unread filter on the mail under
    // Calendar: Astra review #2), as its key wouldn't
    if (!commandOn(command, shownSurface(getApp()))) return;
    // (Edit → Find's: the same check as their keys)
    // plan 581: with no key event of its own, it ends a wait for another list here (it's about to act on what's open)
    settleGoing();
    if (DECIDES[command]) return void DECIDES[command]();
    HANDLERS[command]?.();
  });
  return () => {
    document.removeEventListener("keydown", onKeyDown);
    offMenu?.();
  };
}
