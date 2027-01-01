/**
 * Plan 24: what the List layout shows with its list (nothing, a conversation, a
 * new message: its "page"), derived from app state, and the ways in and out of
 * it. Plan 590: the page is beside the list, as Split's reader is, and while a
 * conversation is open List behaves as Split does (`readerShown`). Split has no
 * pages. Plan 473: Back and Forward also go through places, in
 * both layouts (lib/nav-history).
 */
import { flushSync } from "react-dom";
import { useDateReturn } from "~/calendar/date-return";
import { dwellOn, resumeDwell } from "~/lib/open-dwell";
import { returnFromMailReaderView } from "~/components/mail-reader-back";
import { focusSearch } from "~/components/thread-list";
import { useAppearance } from "~/lib/appearance";
import { leaveNewDraft, supersedeCompose } from "~/lib/compose";
import { createNavHistory, entryOf, renameInList, type NavHistory, type Page } from "~/lib/nav-history";
import { go, landAhead, stopGoing } from "~/lib/going";
import { layoutNow, pageOf } from "~/lib/page-of";
import { PLACE_KEYS, placeOf, placeValid, samePlace, type Place } from "~/lib/place";
import { getApp, mailHidden, markSelectionIntent, setApp, shownSurface, takeVisit, useApp, type AppState } from "~/state/app";
import { leftOnPill } from "~/state/inbox-pills";
import { setSurface } from "~/lib/surface";
import { followedRename, landCursor, listKey, positionOf, refreshPolicy, rememberShown, seedPosition, soloSearch, type ListPosition } from "~/state/list";
import { noteOpen } from "~/lib/reminders";
import { closePreviewRow } from "~/state/action-preview";
import { backToDigest } from "~/state/today";
import { closeFeedConversation, reopenFeedRow } from "~/lib/feed-pane";
import { setHeldThreadOpener } from "~/lib/held-sends";
import { clearRapidSelection, keepOpening, loadThread, useThreads } from "~/state/threads";
import { digestMorph, morph } from "~/lib/morph";

export type { Page };

const EMPTY: ReadonlySet<number> = new Set();

export const listLayout = (): boolean => useAppearance.getState().layout === "list";
layoutNow.list = listLayout;

export { pageOf };

export const currentPage = (): Page => pageOf(getApp());

export function usePage(): Page {
  const layout = useAppearance((s) => s.layout);
  return useApp((s) => pageOf(s, layout === "list"));
}

/** The selected conversation is the one being read, and moving the cursor opens: always in Split, in List while one is open beside the list. */
export const readerShown = (): boolean => !listLayout() || currentPage() === "thread";
// (plan 475: and Mail is seen, not under Calendar; one that ends there waits for Mail to show again)
dwellOn.shown = () => readerShown() && !mailHidden();
dwellOn.hidden = mailHidden;
useApp.subscribe((s, p) => (shownSurface(p) === "calendar" && shownSurface(s) === "mail" ? resumeDwell() : undefined));

/**
 * Plan 590: List's list is under what's open, the window too narrow for both (app.tsx: `max-[879px]`; the web's only, the
 * desktop's least is 980). Nothing is selected in it then: what's checked, and the bar that says so, couldn't be seen.
 */
export const listHidden = (): boolean => listLayout() && currentPage() !== "list" && typeof window !== "undefined" && window.innerWidth < 880;
/** Nor in List's What matters and People, which have no bar to say so: a selection left from Split, or brought back by Undo. */
const dropHiddenSelection = () => {
  const { checked, scope, today, people } = getApp();
  if ((checked.size || scope) && (listHidden() || ((today || people) && listLayout()))) setApp({ checked: EMPTY, scope: null });
};
useApp.subscribe(dropHiddenSelection);

/** What's asked of the list itself (its search, Skip to list) needs it on screen: what's over it in a narrow window goes first. */
export function showList(): void {
  if (!listHidden()) return;
  flushSync(() => {
    if (currentPage() !== "thread" || !closeFeedConversation()) closePage();
  });
}

/**
 * Opens a conversation. In List it comes in beside the list, and a
 * multi-selection ends, as a click on a row ends it; a new message steps aside
 * like it does for a click.
 */
export function openThread(id: number): void {
  const s = getApp();
  clearRapidSelection();
  void loadThread(id);
  // plan 87: the user opened it (a due reminder ends after the dwell)
  noteOpen(id);
  // plan 182: a new message's sent view gives way to what was opened (its own conversation, once it went)
  if (!listLayout()) return void setApp({ selectedId: id, readerOpen: true, heldView: null });
  if (s.compose) leaveNewDraft();
  setApp({ selectedId: id, readerOpen: true, anchorId: id, heldView: null, ...(s.checked.size || s.scope ? { checked: EMPTY, scope: null } : {}) });
}

// plan 182: a new message's pane opens the conversation it started, once it went; plan 271: once it can draw the copy
setHeldThreadOpener({
  open: openThread,
  // read, and kept until it's open (or let go): it draws at once, with its copy
  ready: (threadId, messageId) => {
    keepOpening(threadId);
    return loadThread(threadId).then(() => useThreads.getState().details.get(threadId)?.messages.some((m) => m.id === messageId) === true);
  },
  letGo: () => keepOpening(null),
  morph,
});

/** focus goes back to the list once it shows again (Esc, Back, an action that took the thread away; not a sidebar click) */
let restoreFocus = false;
/** what had focus in the list when the page opened */
let returnTo: HTMLElement | null = null;

/** The digest's page's Close, as Esc: beside What matters' feed it goes and the feed has the room again. */
export function closeDigestPage(): void {
  if (closeFeedConversation() || !listLayout()) return;
  markSelectionIntent();
  closePage({ focus: true });
}

/** List: what's open beside the list goes (×, Esc, Back): What matters' own way where it's the feed's, back on its item. */
export function closeReader(): void {
  markSelectionIntent();
  if (currentPage() === "thread" && closeFeedConversation()) return;
  closePage({ focus: true });
}

/** The list has the whole width again (List only). The history follows (§2.3); `focus` puts focus back where it was in the list. */
export function closePage(options: { focus?: boolean } = {}): void {
  const s = getApp();
  // what's open, not what the page says: the cursor may already be gone (the list's last thread just archived)
  if (!listLayout() || (!s.readerOpen && !s.compose && s.heldView === null)) return;
  if (options.focus) restoreFocus = true;
  // an r / a / f still waiting for its conversation opens nothing once the page is gone (no draft, no focus later)
  supersedeCompose();
  if (s.draftFocus) setApp({ draftFocus: null });
  if (s.compose) leaveNewDraft();
  if (getApp().heldView !== null) setApp({ heldView: null });
  if (getApp().readerOpen) setApp({ readerOpen: false });
  // plan 281: back on a person's page, no conversation stays selected behind it (its keys would act on one not shown)
  if (getApp().people && getApp().person !== null && getApp().selectedId !== null) setApp({ selectedId: null, anchorId: null });
}

const listSection = () => document.querySelector<HTMLElement>("[data-list-section]");
const listScroller = () => document.querySelector<HTMLElement>("[data-testid=thread-list] [data-keep-scroll=list]");

function focusList() {
  // (the list was there all along: what has focus in it keeps it)
  if (listSection()?.contains(document.activeElement)) return void (returnTo = null);
  const el = returnTo?.isConnected && returnTo.checkVisibility?.() !== false && !returnTo.closest("[inert]") ? returnTo : listScroller();
  returnTo = null;
  el?.focus({ preventScroll: true });
}

let history: NavHistory<ListPosition> | null = null;
/** the place a search or a preview was started from (typing may clear What matters, Review or People): it stays the place */
const searchOrigin: { place: Place | null; list: string } = { place: null, list: "" };

// List's same-list refreshes keep the whole loaded window (an undo, a bulk result, new mail); Split keeps its cap
refreshPolicy.keepWindow = listLayout;
// and its cursor is on a row whatever is open
refreshPolicy.cursor = listLayout;

// Another list with something open beside it (a search, a sender's "more from", a folder or category while writing):
// the list has the whole width, with its rows; a new message is left the way Esc leaves it (kept if written).
useApp.subscribe((s, p) => {
  // plan 107 (Codex code review round 2 #4): the folder you're in renamed is the same list: the page stays
  const renamed = s.folder !== p.folder && followedRename.from === p.folder && followedRename.to === s.folder;
  // a folder of the same account is another list too (plan 68, Codex R5)
  const otherList = !renamed && (s.query !== p.query || s.view !== p.view || s.categoryId !== p.categoryId || s.accountId !== p.accountId || s.folder !== p.folder || s.gmailTab !== p.gmailTab || s.inboxPill !== p.inboxPill || s.reviewCategoryId !== p.reviewCategoryId || s.reminders !== p.reminders || s.followups !== p.followups || s.putAway !== p.putAway || s.today !== p.today || s.people !== p.people || soloSearch(s) !== soloSearch(p));
  if (otherList && (s.readerOpen || s.compose || s.heldView !== null) && listLayout()) closePage();
});
// List's page closed (Esc, Back, g i): the cursor is a row of the list, not the conversation a notice opened over it
// (plan 578, Codex's re-check). (Nothing selected is the open one just gone with no row left: its row isn't landed on)
useApp.subscribe((s, p) => {
  if (p.readerOpen && !s.readerOpen && s.selectedId !== null && listLayout()) landCursor();
});
// plan 590: in List, nothing selected is nothing open (the last row archived, What matters' conversation put away): the
// list has its width back, and the next row the cursor lands on doesn't open by itself
useApp.subscribe((s) => {
  if (!s.readerOpen || s.selectedId !== null || !listLayout()) return;
  // (What matters and People send the keys on themselves)
  if (s.today || s.people) return setApp({ readerOpen: false });
  const active = document.activeElement;
  closePage({ focus: !active || active === document.body || active.closest("[data-testid=list-page]") !== null });
});
// Split → List lands on the list (the cursor kept): Split's open thread is its cursor, not a page.
useAppearance.subscribe((s, p) => {
  if (s.layout === p.layout) return;
  // List → Split: one row checked with the cursor elsewhere has no bar there, and the open one's buttons would act on it
  // (plan 578, Codex code review); several keep theirs
  if (s.layout !== "list") {
    const { checked, scope, selectedId } = getApp();
    if (!scope && checked.size === 1 && !checked.has(selectedId ?? 0)) setApp({ checked: EMPTY });
    return;
  }
  dropHiddenSelection();
  if (getApp().readerOpen) setApp({ readerOpen: false });
  // (as `closePage`: a person's page shows, and the conversation it had open isn't what a key acts on)
  if (getApp().people && getApp().person !== null && getApp().selectedId !== null) setApp({ selectedId: null, anchorId: null });
  landCursor();
});

/**
 * ⌘[ inside a mail's frame on the desktop is one press however it arrives: the frame's key and the menu accelerator's
 * command may both come, in either order (lib/keyboard drops its own key's echo). Each notes when it acted; the other,
 * within this long, is that same press.
 */
const navEcho = { frame: -Infinity, menu: -Infinity };
const ECHO_MS = 300;
/** The menu's Back (`back`) or Forward: false when it's the echo of a ⌘[ a mail's frame just handled. */
export function menuNav(back: boolean): boolean {
  if (!back) return true;
  if (performance.now() - navEcho.frame < ECHO_MS) return false;
  navEcho.menu = performance.now();
  return true;
}
/** a search's results, or a sentence's preview: outside history (only Esc leaves them, plan 473) */
const searching = (s: Pick<AppState, "query" | "actionPreview"> = getApp()) => s.query.trim() !== "" || s.actionPreview !== null;

/** ⌘[ / the menu's Back / the mouse's back button / a swipe. */
export function goBack(): void {
  // plan 475: Back from Calendar is Mail, where it was (Mail's own history is untouched)
  if (shownSurface(getApp()) === "calendar") {
    const { go } = useDateReturn.getState();
    return go ? go() : setSurface("mail");
  }
  if (returnFromMailReaderView()) return;
  if (listLayout() && currentPage() !== "list") {
    // plan 251: List's Back from a newsletter the digest opened is the digest's page (the button above it went); only from
    // the newsletter's own page (a new message's page over it closes as it always has: Codex review)
    if (currentPage() === "thread" && backToDigest()) return;
    return closeReader();
  }
  // plan 473: the place before (a search stays put: Esc is its way out)
  if (!searching()) traverse(-1);
}

/** Plan 581: the place's list is asked for first, then it's shown (a page's entry, or one it can't name: the browser goes there). */
function traverse(dir: -1 | 1): void {
  const to = history?.neighbour(dir);
  const step = () => {
    if (!history?.step(dir)) void (dir < 0 ? history?.back() : history?.forward());
  };
  if (!to) return step();
  // (`restorePlace` lands it)
  go({ writes: (s) => placeWrites(s, to.place), left: () => to.position ?? undefined }, step, { lands: false });
}

/** ⌘] / the menu's Forward / the mouse's forward button / a swipe: the browser's own Forward (a page or a place). */
export function goForward(): void {
  if (shownSurface(getApp()) === "calendar") return;
  if (!searching()) traverse(1);
}

/** plan 107: the list on screen was renamed (a folder's new key): the open page's history entry follows it */
export function relistPage(from: string, to: string): void {
  history?.relist(from, to);
}

/** plan 107: a folder renamed, shown or not: history entries over its lists follow it (and a search's place, plan 473) */
export function refolderPage(accountId: number, from: string, to: string): void {
  history?.refolder(accountId, from, to);
  const o = searchOrigin.place;
  if (o && from !== to && o.accountId === accountId && o.folder === from) {
    searchOrigin.place = { ...o, folder: to };
    searchOrigin.list = renameInList(searchOrigin.list, accountId, from, to);
  }
}

/** The mailbox this document opens: its path and query (?mailbox=, a demo's flags): entries of another never apply here. */
const mailboxOf = () => `${location.pathname}${location.search}`;

/**
 * Binds the page to the window: history, and focus across pages. Before the first list load, it also says which thread a
 * reload on a conversation reopens.
 */
export function installPage(): () => void {
  const h = createNavHistory<ListPosition>({
    history: window.history,
    mailbox: mailboxOf(),
    hash: () => location.hash,
    // (plan 581: the browser's own Back or Forward, over a visit still waiting for its list: that visit is off)
    open: (id) => { stopGoing(); reopenFeedRow(id); openThread(id); },
    close: () => { stopGoing(); closeReader(); },
    restore: restorePlace,
    valid: (p) => placeValid(p, getApp()),
    pages: listLayout,
    list: listKey,
    held: () => searching(),
    position: (list, live) => {
      if (live) rememberShown();
      return positionOf(list);
    },
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (t) => clearTimeout(t as ReturnType<typeof setTimeout>),
    now: () => performance.now(),
  });
  history = h;
  searchOrigin.place = placeOf(getApp());
  searchOrigin.list = listKey();
  const snapshot = () => {
    const s = getApp();
    const page = pageOf(s);
    const list = listKey();
    if (!searching(s) || searchOrigin.place === null) {
      searchOrigin.place = placeOf(s);
      searchOrigin.list = list;
    }
    return { page, id: page === "thread" ? s.selectedId : null, list, place: searchOrigin.place, placeList: searchOrigin.list };
  };
  let prev = snapshot();
  const onChange = () => {
    const next = snapshot();
    const was = prev.page;
    const moved = !samePlace(next.place, prev.place);
    prev = next;
    if (next.page !== "list") {
      // (the list is live beside it: another row of it chosen is where focus goes back to)
      const a = document.activeElement as HTMLElement | null;
      if (a && a !== document.body && listSection()?.contains(a)) returnTo = a;
      else if (was === "list") returnTo = null;
    }
    h.sync(next, moved && takeVisit());
    if (was !== "list" && next.page === "list" && restoreFocus) {
      restoreFocus = false;
      // once what had focus has gone with the page
      requestAnimationFrame(focusList);
    }
  };
  const offApp = useApp.subscribe((s, p) => (s.compose !== p.compose || s.heldView !== p.heldView || s.readerOpen !== p.readerOpen || s.selectedId !== p.selectedId || s.query !== p.query || s.listFilters !== p.listFilters || s.actionPreview !== p.actionPreview || PLACE_KEYS.some((k) => s[k] !== p[k]) ? onChange() : undefined));
  const offLayout = useAppearance.subscribe((s, p) => (s.layout !== p.layout ? onChange() : undefined));
  // plan 475: the browser's own Back or Forward under Calendar moves Mail: Mail comes up to show it (Astra review #14)
  const onPop = (e: PopStateEvent) => {
    if (mailHidden()) setSurface("mail");
    h.onPop(e.state);
  };
  window.addEventListener("popstate", onPop);
  window.addEventListener("resize", dropHiddenSelection);
  // the desktop's mouse side buttons (the web's browser handles them itself, with a popstate)
  const onMouse = (e: MouseEvent) => {
    if (e.button !== 3 && e.button !== 4) return;
    e.preventDefault();
    if (e.button === 3) goBack();
    else goForward();
  };
  if (window.ternoDesktop) window.addEventListener("mouseup", onMouse, true);
  return () => {
    offApp();
    offLayout();
    window.removeEventListener("popstate", onPop);
    window.removeEventListener("resize", dropHiddenSelection);
    window.removeEventListener("mouseup", onMouse, true);
    history = null;
  };
}

/**
 * Plan 473: a Back or Forward to an entry written before a reload loads the page again (its document is gone): it opens
 * on the place that entry names, if it's still there (its view, account, category, folder, focus and space), in boot's
 * first write. A reload itself, or a launch, is null: the app's own first place, as before (What matters at launch, a
 * remembered focus or space).
 */
const navigationType = () => (performance.getEntriesByType?.("navigation")[0] as PerformanceNavigationTiming | undefined)?.type;
export function reloadedPlace(s: Parameters<typeof placeValid>[1]): Place | null {
  if (navigationType() !== "back_forward") return null;
  const e = entryOf(window.history.state, mailboxOf());
  return e && placeValid(e.place, s) ? e.place : null;
}

/** Plan 207: a reload in List that `bootPage` will bring a conversation back from (its own reading of the entry, before it's installed). */
export const reloadsConversation = (): boolean => listLayout() && entryOf(window.history.state, mailboxOf())?.kind === "thread";

/**
 * At boot, before the first list load: the entry the app opens on becomes its place's (plan 473: Back from there goes
 * to the places before a reload). In List, the thread a reload on a conversation reopens, or null.
 */
export function bootPage(): number | null {
  if (!history) return null;
  // a Forward or Back that loaded the page reopens a conversation only over the place and list it was opened on (Codex
  // code review); a reload on one reopens it, as plan 24 does
  const e = entryOf(window.history.state, mailboxOf());
  const over = !e || navigationType() !== "back_forward" || (samePlace(e.place, placeOf(getApp())) && e.list === listKey());
  const id = history.boot({ list: listKey(), place: placeOf(getApp()), placeList: listKey() }, listLayout() && over);
  if (id !== null) setApp({ selectedId: id, readerOpen: true });
  return id;
}

/**
 * Plan 473: a traversal to another place: every part written (nulls included), where that visit was left put back
 * first (its conversation in Split, its cursor and scroll), as a mailbox opens on another (selection, checks, a search
 * and a preview end). The app state's own rules then hold it to what's valid.
 */
function restorePlace(place: Place, list: string, position: ListPosition | null): void {
  // (plan 581: a visit still waiting is off, whatever place this is; a step's own wait is over by now, its list kept)
  stopGoing();
  if (position) seedPosition(list, position);
  markSelectionIntent();
  supersedeCompose();
  if (getApp().compose) leaveNewDraft();
  // (one write: a second selection write would read as the user's own, and the list's first page would no longer open
  // where the visit was left)
  landAhead(() => setApp(placeWrites(getApp(), place)));
}

/**
 * What coming back to a place writes. The same list (only the focus differs; a search or preview never comes here): what's
 * open and checked stays, as nothing else moves (Codex code review #6).
 */
function placeWrites(s: AppState, place: Place): Partial<AppState> {
  const sameList = PLACE_KEYS.every((k) => k === "soloAccountId" || s[k] === place[k]);
  return { ...place, ...leftOnPill(s, place), actionPreview: null, query: "", readerOpen: false, heldView: null, draftFocus: null, ...(sameList ? {} : { selectedId: null, checked: new Set<number>(), anchorId: null, scope: null }) };
}

/**
 * Keys pressed inside a mail's frame never reach the document's handler:
 * Esc and ⌘[ (Ctrl+[ off Mac) go back from List's page there too (and Esc from a preview's open conversation), like ⌘P
 * is handed over (a menu accelerator covers ⌘[ on desktop anyway).
 */
export function forwardNavKey(e: KeyboardEvent): void {
  if (e.defaultPrevented || e.isComposing) return;
  const mac = /Mac|iPhone|iPad/.test(navigator.platform);
  const mod = mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
  const back = (e.key === "Escape" && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) || (e.key === "[" && mod && !e.altKey && !e.shiftKey);
  if (!back) return;
  if (e.key === "[") {
    // the menu accelerator's command for this same press came first: done
    if (performance.now() - navEcho.menu < ECHO_MS) return void e.preventDefault();
    navEcho.frame = performance.now();
  }
  if (returnFromMailReaderView()) { e.preventDefault(); return; }
  // plan 161, pass 2 (Codex review): from inside a newsletter's own document too, Esc goes back to the digest that opened it
  // plan 251: and ⌘[ in List, as its toolbar's Back does
  if ((e.key === "Escape" || (listLayout() && currentPage() === "thread")) && backToDigest(digestMorph)) { e.preventDefault(); return; }
  if (!listLayout() || currentPage() === "list") {
    // plan 473: ⌘[ from inside a mail goes back as it does outside (the desktop menu's echo of it is dropped)
    if (e.key === "[") {
      e.preventDefault();
      goBack();
      return;
    }
    // plan 161, pass 2: a preview's matched conversation closes back to its rule from inside its mail too (Split)
    if (e.key === "Escape" && !listLayout() && closePreviewRow()) {
      e.preventDefault();
      return;
    }
    // plan 210 (Codex code review): What matters' conversation beside the feed goes, as Esc does outside the mail
    if (e.key === "Escape" && !getApp().query && closeFeedConversation()) {
      e.preventDefault();
      return;
    }
    // plan 158: Esc from a search's results, whichever part of them has focus
    if (e.key === "Escape" && getApp().query) {
      e.preventDefault();
      focusSearch();
    }
    return;
  }
  e.preventDefault();
  // plan 590: rows checked beside it go first, as Esc outside the mail has it (lib/keyboard `escape`)
  const { checked, scope } = getApp();
  if (e.key === "Escape" && currentPage() === "thread" && (checked.size || scope)) return void setApp({ checked: EMPTY, scope: null });
  closeReader();
}

/** A mail frame's own document: its side buttons go back and forward too (desktop). */
export function forwardMouseNav(e: MouseEvent): void {
  if (!window.ternoDesktop || (e.button !== 3 && e.button !== 4)) return;
  e.preventDefault();
  if (e.button === 3) goBack();
  else goForward();
}
