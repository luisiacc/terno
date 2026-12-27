import { breadcrumb, captureUi } from "~/lib/diag";
import { parseAddressList, type SimilarAction, type ThreadAction, type ThreadSummary } from "@terno/core";
import type { ThreadScope } from "@terno/core/rpc";
import { t } from "@terno/i18n";
import { reflowRemoval } from "~/lib/flash";
import { client } from "~/rpc/connection";
import { currentTargets, scopeRows } from "~/lib/select";
import { dismissSnack, registerUndo, snack, snackPublication, withdrawSnack, type Undo } from "~/lib/snack";
import { activeFilter } from "~/lib/unread-filter";
import { forgetReturned } from "~/state/put-away";
import type { ListFilter } from "@terno/core";
import { getApp, getSelectionWriteRevision, inPlainInbox, inSeparateTab, noteTravel, openedByApp, setApp, setAppOpened, travelOf, type AppState, type ScopeSelection, type Travel, ownList } from "~/state/app";
import { leavingTop, letGoOfTop, listKey, listRow, moveNextRows, onlyOnTop, patchRows, reloadList, useList } from "~/state/list";
import { invalidateThreads, keepOpening, loadThread, useThreads } from "~/state/threads";
import { WAIT_MS } from "~/lib/going";
import { closePage, currentPage, listLayout, readerShown } from "~/lib/page";
import { placeActions } from "~/lib/places";
import { listPill, listPlace } from "~/state/inbox-pills";
import { ACTION_DOING as DOING, ACTION_UNDO_NAME as UNDO_NAME, patched, said, SNACK_ALWAYS, staysInView } from "@terno/client/thread-actions";
import { showSimilarSnackbar } from "~/components/similar-snackbar";
import { leaveToDigest, reopenFromDigest, useFeedRow, useToday } from "~/state/today";
import { dropFeedRows, feedBefore, feedRowsLeaving, onToFirstRow, reopenFeedRow, type FeedBefore } from "~/lib/feed-leave";
import { focusFeed } from "~/lib/feed-focus";
import { readSetByHand } from "~/lib/read-by-hand";

export { patched, said };

/** z / ⌘Z (the dock's store keeps it: one undo, run once by z or by a snack's Undo). */
export { undoLast } from "~/lib/snack";

/** A snack's Undo for an undo token. */
export const undoAction = (undo: Undo, name: string) => ({ label: t("common.undo"), name, undo });

const failed = (error: unknown) => t("actions.failed", { error: error instanceof Error ? error.message : String(error) });

/** Does the action make its threads stop matching the list's filter (read under Unread, unstarred under Starred)? */
function unmatches(action: ThreadAction, filter: ListFilter | undefined): boolean {
  return (filter === "unread" && action === "markRead") || (filter === "starred" && action === "unstar");
}

function listFilterOfScope(scope: { filter?: ListFilter; unreadOnly?: boolean }): ListFilter | undefined {
  return scope.filter ?? (scope.unreadOnly ? "unread" : undefined);
}

/** On List's page, these are done with the conversation even where its row stays (a search keeps results in place): back to the list. */
const DONE_READING = new Set<ThreadAction>(["archive", "trash", "spam", "markUnread"]);
/** Plan 145 (owner's decisions 2): these, on the newsletter the digest opened, go back to the digest. */
const toDigest = (action: ThreadAction): action is "archive" | "trash" | "spam" => action === "archive" || action === "trash" || action === "spam";

/**
 * Applies a triage action optimistically: the list updates in the same frame,
 * selection advances to the next thread, and the backend persists + syncs.
 * Without explicit ids it acts on the selection: a "select all N" scope, the
 * checked rows, or the open thread.
 */
export async function act(action: ThreadAction, ids?: number[], options: { quiet?: boolean; automation?: "none"; /** plan 158: said even for one, where nothing else on screen shows it (the palette, a row the reader isn't on) */ announce?: boolean } = {}): Promise<void> {
  if (!ids) {
    const target = currentTargets();
    if ("scope" in target) return action === "moveToInbox" && !movesToInbox(target.scope.scope) ? undefined : actScope(action, target.scope);
    ids = target.ids;
  }
  // plan 64: a search's rows can span places: a place action takes the rows it fits, read now (buttons, menu and keys alike)
  const targets = fitting(action, ids);
  if (targets.length === 0) return;
  breadcrumb("action", "action.thread", { action, count: targets.length });
  const before = selectionBefore();
  // plan 225: read or unread by hand is the user's; the reader's dwell leaves it so
  if (!options.quiet && (action === "markRead" || action === "markUnread")) readSetByHand(targets);
  before.digested = leaveList(action, targets, options);
  settled(before);
  // z right after the key: this action is the last one already, its undo waits for the backend's answer
  const connection = client.connectionVersion;
  const undoIds = deferred<number[]>();
  // (what's been said is read when Undo is asked for, before the action's own answer is awaited)
  // (plan 271: the rows it brings back come back as they left: they arrive, the rest slide down; owed from when the undo
  // itself starts, however long the action's own answer took)
  const undo = options.quiet ? null : registerUndo(() => { const published = snackPublication(), focus = focusAtUndo(); return undoIds.promise.then((ids) => (ids.length ? (moveNextRows(targets), undoActions(ids, targets.length, { opens: before.selectedId, run: () => restoreSelection(before, focus) }, RESTORES.has(action), published)) : undefined)); });
  try {
    // the contract takes ≤ 5,000 ids a call (the backend slices each); each call can be undone exactly
    const ids: number[] = [];
    for (let i = 0; i < targets.length; i += 5000) {
      const r = await client.call("threads.act", { threadIds: targets.slice(i, i + 5000), action });
      if (r.undoId !== null) ids.push(r.undoId);
      if (connection !== client.connectionVersion) { undoIds.resolve(ids); return; }
    }
    undoIds.resolve(ids);
    invalidateThreads(targets);
    // the read-after-dwell: nothing to announce or to undo
    if (options.quiet) return;
    // undone with z before the answer came: nothing to say
    if (!undo || undo.state !== "ready") return;
    if (SNACK_ALWAYS.has(action) || targets.length > 1 || options.announce) {
      const id = snack(said(action, targets.length), { action: ids.length ? undoAction(undo, t(UNDO_NAME[action])) : undefined });
      // plan 63: the same snack offers the rest from this sender, subject, domain or list
      if (ids.length && SIMILAR.has(action) && targets.length <= 200) void offerSimilar(id, action as SimilarAction, targets, undo, options.automation);
    }
  } catch (error) {
    undoIds.resolve([]);
    if (connection !== client.connectionVersion) return;
    captureUi(error, { code: "action.failed", fields: { action, count: targets.length } });
    snack.error(failed(error));
    void reloadList({ keepSelection: true });
  }
}

const SIMILAR = new Set<ThreadAction>(["archive", "trash", "spam"]);
/** What took conversations out of where they were: undoing it brings them back ("Restored"); anything else is "Undone" */
const RESTORES = new Set<ThreadAction>(["archive", "trash", "spam", "notSpam", "moveToInbox", "toPrimary", "toPromotions", "toSocial", "toOther"]);
/** an undo's word that it worked: short, there's nothing to do with it */
const UNDONE_MS = 2500;

const FITS = { archive: "archive", trash: "trash", spam: "spam", notSpam: "notSpam", moveToInbox: "toInbox" } as const;

/**
 * In a search, the rows a place action fits (Restore the trashed ones…); elsewhere, all of them (the view's own rule).
 * Plan 576 (Codex's critique, 3): the Newsletters and All pills mix the Inbox's rows with a tab's, so Move to Inbox
 * takes only those in a tab there.
 */
export function fitting(action: ThreadAction, ids: number[]): number[] {
  const kind = FITS[action as keyof typeof FITS];
  if (!kind) return ids;
  // (by each row's own place, so one opened over the pill from elsewhere, a trashed one, is still restored: Codex's review, 7)
  const mixed = action === "moveToInbox" && listPill(getApp()) !== null;
  if (!getApp().query.trim() && !mixed) return ids;
  // (a pill's rows are the Inbox's: a row without its place is in it)
  const rows = targetRows(ids);
  const places = placeActions(mixed ? rows.map((r) => ({ ...r, inInbox: r.inInbox ?? true })) : rows, tabbedTest());
  return places ? places[kind] : ids;
}

/**
 * Whether a "select all N" can be moved to the Inbox: only out of a Gmail tab (or another place). The Inbox's own scope,
 * a pill's included, holds Inbox conversations, and Move to Inbox on those would also restore their trashed or archived
 * older messages (plan 576, Codex's review, 1): the rows a pill shows from a tab move when checked, not by scope.
 */
export const movesToInbox = (scope: ThreadScope): boolean => !(scope.kind === "view" && scope.view === "inbox" && !scope.tab);

/** What was selected before an action, and the open row the action left behind. */
interface SelectionBefore {
  key: string;
  checked: AppState["checked"];
  scope: ScopeSelection | null;
  selectedId: number | null;
  anchorId: number | null;
  left: number | null;
  /** the open row was the app's (plan 158): Undo puts it back as the app's */
  byApp: boolean;
  /** plan 395: the way the cursor was moving onto it: Undo puts that back too */
  travel: Travel;
  /** the open row was the newsletter the digest opened (plan 145): an action that went back to the digest is undone by opening it from there again */
  fromDigest: boolean;
  /** plan 457: the action took it away from the digest (back to the page, or on to the next newsletter) */
  digested: boolean;
  /** the selection the action left, as written: any choice since (even back to the same row, or a check taken off again) is newer */
  revision: number;
  leftChecked: AppState["checked"];
  leftScope: ScopeSelection | null;
  /** What matters' open row and the keys' row (plan 210): what Undo puts back with the conversation */
  feed: FeedBefore | null;
  /** the feed's own choices the action left (a sibling row opened since is a newer choice the selection doesn't show) */
  feedMoves: number;
}

const selectionBefore = (): SelectionBefore => {
  const s = getApp();
  return { key: listKey(), checked: s.checked, scope: s.scope, selectedId: s.selectedId, anchorId: s.anchorId, left: s.selectedId, byApp: s.selectedId !== null && openedByApp(s.selectedId), travel: travelOf(s.selectedId), fromDigest: s.selectedId !== null && useToday.getState().fromDigest === s.selectedId, digested: false, revision: -1, leftChecked: s.checked, leftScope: s.scope, feed: s.today ? feedBefore() : null, feedMoves: useFeedRow.getState().moves };
};

/** What the action itself left selected: the line a newer choice is measured from. */
function settled(before: SelectionBefore): void {
  const s = getApp();
  Object.assign(before, { left: s.selectedId, revision: getSelectionWriteRevision(), leftChecked: s.checked, leftScope: s.scope, feedMoves: useFeedRow.getState().moves });
}

/** Where the keyboard was when Undo was asked for: focus that has moved on by its end is the user's newer choice. */
const focusAtUndo = (): Element | null => (typeof document === "undefined" ? null : document.activeElement);

/**
 * Undo puts the selection back so a cleanup can resume: what was checked, the row that was open, where a range grows
 * from, and the keyboard in the list. Not over what the user has chosen since (another list, a new selection, another
 * row: the next action would hit the old batch), and focus only from where nothing is being typed. After the rows are
 * back: a reload drops checks on rows it doesn't hold.
 */
function restoreSelection(before: SelectionBefore, focusAtStart: Element | null = null): void {
  const s = getApp();
  if (listKey() !== before.key) return;
  // a row opened since and the cursor back on the same one is still a newer choice, as is a check made and taken off
  if (getSelectionWriteRevision() !== before.revision || s.checked !== before.leftChecked || s.scope !== before.leftScope || s.selectedId !== before.left || useFeedRow.getState().moves !== before.feedMoves) return;
  // (List: only rows it shows: one Split's filter kept while open may not be, and the next action would hit it unseen)
  const shown = (id: number) => !listLayout() || s.today || s.people || useList.getState().index.has(id);
  const checks = () => setApp({ checked: new Set([...before.checked].filter(shown)), scope: before.scope, anchorId: before.anchorId !== null && shown(before.anchorId) ? before.anchorId : null });
  // the keyboard goes back to the list only from where Undo was asked (or from nowhere, the snack's button gone), never
  // out of a draft, its recipients, or anything being typed in
  const keysBack = (feed = false) => {
    const active = document.activeElement;
    if (active && active !== focusAtStart && active !== document.body) return;
    if (active?.closest("input, textarea, select, [contenteditable=true], [role=dialog], [data-draft-key], [data-recipient-field]")) return;
    if (feed) focusFeed({ quiet: true });
    else document.querySelector<HTMLElement>("[data-testid=thread-list] [data-keep-scroll=list]")?.focus({ preventScroll: true });
  };
  // plan 457: the action went back to the digest's page, or on to the next newsletter the digest opened (only one that did:
  // a star on a newsletter never moved, Codex critique)
  const fromDigest = before.fromDigest && before.digested && before.selectedId !== null && s.today;
  // What matters: its row back too, once the feed holds it, the checks and the keys with it (checked before the read
  // brings their rows, they'd be pruned)
  if (before.feed && s.today && !fromDigest)
    return reopenFeedRow(before.feed, () => {
      checks();
      keysBack(true);
    });
  checks();
  // only an action that went back to the digest: a star undone on the open newsletter leaves it as it is (Codex review)
  if (fromDigest && before.selectedId !== null) reopenFromDigest(before.selectedId, before.byApp);
  // plan 578 (Codex code review): it was open over Split's list, and List shows since: the cursor stays on its row
  else if (before.selectedId !== null && !s.readerOpen && !shown(before.selectedId)) return keysBack();
  else if (before.byApp) setAppOpened(before.selectedId);
  else setApp({ selectedId: before.selectedId });
  noteTravel(before.selectedId, before.travel);
  keysBack();
}

/** Plan 86: a row in a Gmail tab its account keeps apart (Move to Inbox fits it). */
export const tabbedTest = () => {
  const accounts = getApp().accounts;
  return (r: Partial<Pick<ThreadSummary, "accountId" | "tab">>) => inSeparateTab(r, accounts);
};

/** The similar snackbar comes with its offers: the plain snack grows into it, or stays as it is. */
async function offerSimilar(snackId: string, action: SimilarAction, targets: readonly number[], undo: Undo, automation?: "none"): Promise<void> {
  try {
    const offers = await client.call("offers.forAction", { threadIds: [...targets], action });
    showSimilarSnackbar(snackId, { action, undoName: t(UNDO_NAME[action]), targets, offers, undo, automation });
  } catch {
    // the plain snack already says what happened
  }
}

/**
 * The optimistic side of an action on these threads: the list updates in the
 * same frame (rows that leave the view go, a filter's open row stays), the
 * cursor moves to the next thread, List's page closes when done reading, and
 * what the user acted on stops being selected.
 */
export function leaveList(action: ThreadAction, targets: readonly number[], options: { quiet?: boolean } = {}): boolean {
  const s = getApp();
  // in a filtered list a row that stops matching leaves (a search too), except the open one: it stays put until the selection moves
  const reading = unmatches(action, activeFilter(s));
  // plan 282 (the owner): what Put away brings back stays in its place, saying so (one or several alike; nothing opens and
  // reads the next): its rows go once you leave Put away
  const leaving = !(s.putAway && action === "moveToInbox") && (reading || (s.query ? false : !staysInView(listPlace(s), action)));
  // plan 578 (Codex code review): one open over a pill's list (a notice's) isn't of it, so only what takes it from the Inbox
  // takes it away (a star takes a newsletter off its pill, not this)
  const over = s.selectedId !== null && listPill(s) !== null && !useList.getState().index.has(s.selectedId) && staysInView(s, action);
  const stays = reading || over ? s.selectedId : null;
  // plan 145 (owner's decisions 2): the newsletter the digest opened, taken away: back to the digest, on whatever page it is
  // (only while the reader shows it: List's Back keeps the selection with the reader closed, and an action there is the list's, Codex review)
  const backToDigest = !options.quiet && toDigest(action) && readerShown() && leaveToDigest(targets);
  // plan 457: moved on to the next newsletter, which is opened from the digest, so read now as the page's own opening is (plan 162)
  const movedOn = backToDigest ? useToday.getState().fromDigest : null;
  if (movedOn !== null && movedOn !== s.selectedId) void act("markRead", [movedOn], { quiet: true });
  // plan 282: a row Put away kept after bringing it back says so only until something else moves it (Codex review)
  if (s.putAway && action !== "moveToInbox" && !staysInView(listPlace(s), action)) forgetReturned(targets);
  // List's conversation page (plan 24): an action that takes the open thread away, or marks it unread, is done reading it
  const backToList = !backToDigest && s.selectedId !== null && targets.includes(s.selectedId) && ((leaving && s.selectedId !== stays) || DONE_READING.has(action)) && listLayout() && currentPage() === "thread";

  // back on the list first (focus with it), then the cursor moves: the page closes even when no thread is left to move to
  if (backToList) closePage({ focus: true });
  if (s.today && !backToDigest) leaveFeed(action, targets);
  else {
    if (!backToDigest && leaving && stays === null) stepPast(targets);
    if (leaving) reflowRemoval(targets.filter((id) => id !== stays));
    patchRows(targets, (t): ThreadSummary | null => (leaving && t.id !== stays ? null : patched(t, action)));
  }

  // what the user acted on stops being selected; automatic and undo actions never touch the selection
  const onTargets = !options.quiet && targets.some((id) => s.checked.has(id));
  if (onTargets && (s.checked.size || s.scope)) setApp({ checked: new Set(), scope: null });
  return backToDigest;
}

/**
 * What matters (plan 210): its rows leave, not its conversations: those the action ends (`feedRowsLeaving`: Archive a person
 * waiting on your answer and what's shown of its mail's (plan 410), Trash and Spam everything), at once, the open one moving
 * on to the next row as after Done. A conversation leaves the list once none of its rows is left; one with a promise of
 * yours or something coming up stays, its mail filed.
 */
function leaveFeed(action: ThreadAction, targets: readonly number[]): void {
  const s = getApp();
  const elsewhere = s.selectedId !== null && targets.includes(s.selectedId) && !useToday.getState().rows.some((r) => r.threadId === s.selectedId) && !staysInView(listPlace(s), action);
  dropFeedRows(feedRowsLeaving(action, targets));
  if (elsewhere) onToFirstRow();
  const left = new Set(useToday.getState().rows.map((r) => r.threadId));
  patchRows(targets, (t) => (left.has(t.id) ? patched(t, action) : null));
}

/**
 * The open row is being removed, so the cursor moves on to the nearest thread that isn't: the way the user was moving
 * first (plan 395: up after k, else down), the other way when there's none. The app opened it, not the user (plan 158):
 * Undo puts that back as the app's. The row it lands on keeps the way, so a run of removals goes on as it started.
 */
function stepPast(targets: readonly number[]): void {
  const { selectedId } = getApp();
  if (selectedId === null || !targets.includes(selectedId)) return;
  // (read before the move: a new selection forgets the way it went, Codex code review)
  const dir = travelOf(selectedId);
  const next = successorOf(selectedId, targets);
  setAppOpened(next?.id ?? null);
  if (next) noteTravel(next.id, dir);
}

/**
 * The row the cursor moves to once these leave the list: the nearest that stays the way it last travelled, else the other
 * way. Plan 472 warms it ahead (the open one's, alone) in Split.
 */
export function successorOf(selectedId: number, targets: readonly number[] = [selectedId]): ThreadSummary | undefined {
  const { items, index } = useList.getState();
  // (a conversation that isn't among the loaded rows sits before the first: down finds the first that stays, Codex critique)
  const at = index.get(selectedId) ?? -1;
  const removed = new Set(targets);
  const nearest = (dir: Travel): ThreadSummary | undefined => {
    for (let i = at + dir; i >= 0 && i < items.length; i += dir) if (!removed.has(items[i]!.id)) return items[i];
    return undefined;
  };
  const dir = travelOf(selectedId);
  return nearest(dir) ?? nearest(dir === 1 ? -1 : 1);
}

/** Rows an action outside the thread actions took out of the list, and how it puts them back. */
export interface LeftRows {
  /** Undo's run, wrapped: once it's done and the list holds the rows again, the selection is put back as Archive's Undo puts it */
  undo(run: () => Promise<void>): Promise<void>;
  /** the action didn't happen: the rows come back with the list, the selection with them */
  failed(): void;
}

/**
 * Plan 204 (after the second panel round): rows taken out of the list by an action that isn't a thread action (Today's
 * Done, Remove and Later), as Archive takes them: gone in the same frame, the cursor on the next row, List's
 * conversation page closed if it showed one, and checks on them let go.
 */
export function leaveRows(targets: readonly number[]): LeftRows {
  const s = getApp();
  const before = selectionBefore();
  if (s.selectedId !== null && targets.includes(s.selectedId) && listLayout() && currentPage() === "thread") closePage({ focus: true });
  stepPast(targets);
  reflowRemoval(targets);
  patchRows(targets, () => null);
  if (targets.some((id) => s.checked.has(id))) setApp({ checked: new Set(), scope: null });
  settled(before);
  const back = (focus: Element | null) => reloadList({ keepSelection: true }).then(() => restoreSelection(before, focus));
  return {
    async undo(run) {
      const focus = focusAtUndo();
      // plan 271: the rows come back as they left (they arrive, the rest slide down)
      moveNextRows(targets);
      await run();
      await back(focus);
    },
    failed: () => void back(null),
  };
}

/**
 * Plan 87 (the owner, 2026-12-06): clearing the reminder of the open conversation on the Inbox's top (never a new time,
 * which only puts it off) takes it off the top as Archive takes a row: the cursor on the row below (the next reminder),
 * the conversation to its place with the refresh. The rows it left, for the act's Undo to put the selection back with;
 * none when the open one stays where it is (the refresh still lets go of it).
 */
export function leaveTop(threadIds: readonly number[]): LeftRows | undefined {
  // (all of them a batch takes off it: the cursor never lands on one that's going too, Codex review)
  const leaving = leavingTop(threadIds);
  if (!leaving.length) {
    letGoOfTop(threadIds);
    return undefined;
  }
  const left = leaveRows(leaving);
  void reloadList({ keepSelection: true });
  return left;
}

export function deferred<T>(): { promise: Promise<T>; resolve(v: T): void } {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

let job = 0;
/** Progress of a backend job in a loading snack ("Archiving… 1,234 / 5,678"); its result takes the same id. */
export function trackJob(title: string): { jobId: string; snackId: string; stop(): void } {
  const jobId = `job-${Date.now()}-${++job}`;
  const snackId = snack.loading(t("actions.job", { title }), { id: jobId });
  const off = client.on("bulkProgress", (p) => {
    if (p.jobId === jobId && p.done < p.total) snack.progress(snackId, t("actions.jobProgress", { title, done: p.done, total: p.total }));
  });
  return { jobId, snackId, stop: off };
}

/**
 * "Select all N" + an action: the loaded rows change at once, the backend
 * applies it to the whole scope in slices with a progress snack, and one
 * Undo takes back exactly what changed.
 */
async function actScope(action: ThreadAction, sel: ScopeSelection): Promise<void> {
  const connection = client.connectionVersion;
  const s = getApp();
  const before = selectionBefore();
  // the scope's loaded rows: with the unread filter, not a read row it kept (the open one)
  const loaded = scopeRows(useList.getState().items, sel.scope).map((t) => t.id);
  const reading = unmatches(action, listFilterOfScope(sel.scope));
  const leaving = reading || (sel.scope.kind === "search" ? false : !staysInView(listPlace(s), action));
  // the open thread stays open when it isn't leaving: kept outside the scope, or read in place (the filter keeps it)
  const stays = s.selectedId !== null && (reading || !loaded.includes(s.selectedId)) ? s.selectedId : null;
  if (leaving) {
    reflowRemoval(loaded.filter((id) => id !== stays));
    if (stays === null) setApp({ selectedId: null });
  }
  patchRows(loaded, (t) => (leaving && t.id !== stays ? null : patched(t, action)));
  setApp({ checked: new Set(), scope: null });
  settled(before);
  const progress = trackJob(t(DOING[action], { count: sel.count }));
  const undoId = deferred<{ id: number | null; n: number }>();
  const undo = registerUndo(() => { const published = snackPublication(), focus = focusAtUndo(); return undoId.promise.then((u) => (u.id === null ? undefined : undoActions([u.id], u.n, { opens: before.selectedId, run: () => restoreSelection(before, focus) }, RESTORES.has(action), published))); });
  try {
    const r = await client.call("threads.actScope", { scope: sel.scope, action, jobId: progress.jobId });
    undoId.resolve({ id: r.undoId, n: r.affected });
    if (connection !== client.connectionVersion) return;
    invalidateThreads(loaded);
    const offer = r.undoId !== null && undo.state === "ready";
    snack.success(said(action, r.affected), { id: progress.snackId, duration: 8000, action: offer ? undoAction(undo, t(UNDO_NAME[action])) : undefined });
  } catch (error) {
    undoId.resolve({ id: null, n: 0 });
    if (connection !== client.connectionVersion) return;
    snack.error(failed(error), { id: progress.snackId });
  } finally {
    progress.stop();
    if (connection === client.connectionVersion) void reloadList({ keepSelection: true });
    else withdrawSnack(progress.snackId);
  }
}

/**
 * Plan 106: an account's Mark All as Read: every unread thread in its Inbox as its sidebar count counts them
 * (not the categories hidden from the Inbox, not the Gmail tabs it keeps apart), applied by the backend in
 * slices with one Undo. Not an action on the selection: what's checked stays checked. The rows shown change at
 * once only where the list is an Inbox that holds them (Codex R1: elsewhere a loaded row's membership is
 * unknown); every list reloads after.
 */
export async function markAccountRead(accountId: number, count: number): Promise<void> {
  const connection = client.connectionVersion;
  const s = getApp();
  // the rows shown are the Inbox's, not a previous view's still showing while it loads (Codex code review round 2 #3)
  const listed = inPlainInbox(s) && !ownList(s) && (s.accountId === null || s.accountId === accountId) && useList.getState().itemsKey === listKey();
  // a row there only for its reminder, or in a Gmail tab the account keeps apart, isn't in its Inbox (Codex code review #4)
  const loaded = listed ? useList.getState().items.filter((t) => t.accountId === accountId && t.unread && !onlyOnTop(t) && !inSeparateTab(t, s.accounts)).map((t) => t.id) : [];
  // under the list's Unread filter they go; the open and the checked ones are read in place, as the filter keeps
  // them (Codex code review #2: the selection isn't what this acts on, so it stays)
  const leaving = activeFilter(s) === "unread";
  const stays = (id: number) => id === s.selectedId || s.checked.has(id);
  if (leaving) reflowRemoval(loaded.filter((id) => !stays(id)));
  patchRows(loaded, (t) => (leaving && !stays(t.id) ? null : patched(t, "markRead")));
  breadcrumb("action", "action.thread", { action: "markRead", count });
  const progress = trackJob(t(DOING.markRead, { count }));
  const undoId = deferred<{ id: number | null; n: number }>();
  const undo = registerUndo(() => undoId.promise.then((u) => (u.id === null ? undefined : undoActions([u.id], u.n, undefined, false))));
  try {
    const r = await client.call("threads.actScope", { scope: { kind: "view", view: "inbox", accountId, filter: "unread" }, action: "markRead", jobId: progress.jobId });
    undoId.resolve({ id: r.undoId, n: r.affected });
    if (connection !== client.connectionVersion) return;
    invalidateThreads(loaded);
    const offer = r.undoId !== null && undo.state === "ready";
    snack.success(said("markRead", r.affected), { id: progress.snackId, duration: 8000, action: offer ? undoAction(undo, t(UNDO_NAME.markRead)) : undefined });
  } catch (error) {
    undoId.resolve({ id: null, n: 0 });
    if (connection !== client.connectionVersion) return;
    snack.error(failed(error), { id: progress.snackId });
  } finally {
    progress.stop();
    if (connection === client.connectionVersion) void reloadList({ keepSelection: true });
    else withdrawSnack(progress.snackId);
  }
}

/**
 * Undo: the backend puts back each message the action changed, exactly
 * as it was (read, star, place). Large ones show their progress. `restored`
 * runs once the list holds those rows again.
 */
/** `published`: what the dock had said when Undo was asked for; anything said since keeps the dock, and this waits behind it */
export async function undoActions(undoIds: readonly number[], n: number, restored?: Restored, back = true, published = snackPublication(), said?: (count: number) => string): Promise<void> {
  const progress = n > 200 ? trackJob(t("actions.undoing", { count: n })) : null;
  let undone = false;
  try {
    let count = 0;
    for (const undoId of undoIds) count += (await client.call("threads.undo", { undoId, jobId: progress?.jobId })).restored;
    undone = true;
    // plan 158: an undo says it worked, briefly: the rows coming back alone could be anything
    // plan 162: what came back by its own noun where the caller knows it ("Moved 14 newsletters back to the Inbox")
    snack.success(said ? said(count) : t(back ? "actions.restored" : "actions.undone", { count }), { id: progress?.snackId, duration: UNDONE_MS, background: !progress && snackPublication() !== published });
  } catch (error) {
    // the undo token says so, with a retry (z points back at it too)
    if (progress) dismissSnack(progress.snackId);
    throw error;
  } finally {
    progress?.stop();
    const opens = undone && !listLayout() ? (restored?.opens ?? null) : null;
    void Promise.all([reloadList({ keepSelection: true }), opens === null ? null : readBack(opens)]).then(() => {
      if (undone) restored?.run();
      if (opens !== null) keepOpening(null, "undo");
    });
  }
}

/** What an undo puts back once the list holds its rows again: the conversation that opens, and how. */
export interface Restored {
  opens: number | null;
  run: () => void;
}

/** Plan 581: the conversation Split opens again, read beside its row (kept through the news of the undo itself), so it's never blank on the way. */
function readBack(id: number): Promise<unknown> {
  keepOpening(id, "undo");
  return Promise.race([loadThread(id), new Promise((done) => setTimeout(done, WAIT_MS))]);
}

/** The rows an action would apply to now, loaded (a scope's are its loaded rows). */
export function targetRows(ids?: readonly number[]): ThreadSummary[] {
  const target = ids ? { ids } : currentTargets();
  if ("scope" in target) return scopeRows(useList.getState().items, target.scope.scope);
  return target.ids.flatMap((id) => {
    // a conversation the list doesn't hold (List's reload on one, a draft's): what the reader shows of it
    // (plan 323: or a thread a folded To sort row stands for, as its page brought it)
    const row = listRow(id) ?? useThreads.getState().details.get(id)?.thread;
    return row ? [row] : [];
  });
}

/** s / ⌘⇧L: stars the targets unless every one already is. */
export function toggleStar(ids?: number[], options?: { announce?: boolean }): void {
  const rows = targetRows(ids);
  void act(rows.length && rows.every((t) => t.starred) ? "unstar" : "star", ids, options);
}

/** ⌘⇧U: marks the targets read when any is unread, else unread. */
export function toggleRead(ids?: number[]): void {
  void act(targetRows(ids).some((t) => t.unread) ? "markRead" : "markUnread", ids);
}


// ───────────────────────────── compose ─────────────────────────────

// Structured formatting/parsing (quoted display names) so a crafted sender name can't add recipients.
export const parseAddresses = parseAddressList;
export { openCompose, sendDraft } from "./compose";
