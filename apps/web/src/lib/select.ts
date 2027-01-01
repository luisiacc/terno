import { toggleRow } from "~/state/action-preview";
import { listFilterOf, matchesFilter } from "@terno/core";
/**
 * The selection, bound to the app: clicks with their modifiers, ⌘A and the
 * `*` sequences, ⇧J/⇧K, Esc, and "select all N" (a scope the backend acts
 * on). The rules themselves are the pure functions in lib/selection.ts.
 */
import { listScroller } from "~/components/thread-list";
import { feedKeyThread } from "~/lib/feed-focus";
import type { ThreadScope } from "@terno/core/rpc";
import { t } from "@terno/i18n";
import { forgetTravel, getApp, markSelectionIntent, noteTravel, setApp, type AppState } from "~/state/app";
import { currentScope, listKey, onlyOnTop, useList } from "~/state/list";
import { pillScopeName } from "~/state/inbox-pills";
import { groupsOf } from "~/state/review-groups";
import { warmNext } from "~/lib/warm";
import { clearRapidSelection, loadThread } from "~/state/threads";
import { folderName } from "~/lib/account-folders";
import { viewLabel } from "~/lib/format";
import { addRange, categoryScopeName, extend, pick, scopeLabel, targetsOf, toggle, type Order } from "~/lib/selection";
import { inCategoryArchive } from "~/lib/unread-filter";
import { currentPage, listHidden, listLayout, openThread, readerShown } from "~/lib/page";
import { noteOpen } from "~/lib/reminders";

export const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

export function listOrder(): Order {
  const { items, index } = useList.getState();
  return { ids: items.map((t) => t.id), index };
}

const EMPTY: ReadonlySet<number> = new Set();
/** Clears the multi-selection (one write, none if already clear). */
export function clearSelection(): void {
  const s = getApp();
  if (s.checked.size || s.scope) setApp({ checked: EMPTY, scope: null });
}

/** Another list is coming under the selection (a new search, a wider one): it ends, the anchor ⇧J would extend from with it. */
export function endSelection(): void {
  clearSelection();
  if (getApp().anchorId !== null) setApp({ anchorId: null });
}

/** ⌘/⇧ meaning of a press on a row (Ctrl-click is the platform's right click on a Mac, so only ⌘ toggles there). */
export interface PressModifiers {
  meta: boolean;
  ctrl: boolean;
  shift: boolean;
}

let collapseOnClick: number | null = null;

/**
 * Primary-button press on a row. Plain: open it and drop the multi-selection,
 * except on a row that is part of it (the press may start a drag of the
 * group; a click without dragging collapses it, see `releaseRow`).
 * ⌘-click (Ctrl-click off Mac) toggles; ⇧-click adds the anchor→row range.
 */
export function pressRow(id: number, m: PressModifiers): void {
  const s = getApp();
  // plan 143: a preview's rows have their own check; multi-select is off there (revision 3)
  if (s.actionPreview || id === 0) m = { meta: false, ctrl: false, shift: false };
  const toggleKey = isMac ? m.meta : m.ctrl;
  collapseOnClick = null;
  // the open thread counts as selected when a multi-selection starts from it; with List's list alone the cursor is only a place, nothing's open
  // (plan 578: a row of this list, not one opened over it, a newsletter's over Important: a selection is of what shows)
  const base = (): ReadonlySet<number> => (s.checked.size ? s.checked : readerShown() && s.selectedId !== null && s.selectedId !== 0 && s.selectedId !== id && useList.getState().index.has(s.selectedId) ? new Set([s.selectedId]) : EMPTY);
  // the open thread (the cursor) stays where it is: a toggle re-renders the one row it changes
  if (m.shift) {
    setApp({ checked: addRange(base(), listOrder(), s.anchorId ?? s.selectedId, id), scope: null });
    return;
  }
  if (toggleKey) {
    const from = base();
    // nothing of the list open or checked (the reader shows none, or one open over it): the row checked is the one it shows, which
    // is what its buttons act on (plan 578, Codex's re-check)
    if (!listLayout() && !from.size && s.selectedId !== id && (s.selectedId === null || !useList.getState().index.has(s.selectedId))) {
      clearRapidSelection();
      void loadThread(id);
      noteOpen(id);
      setApp({ checked: toggle(from, id), selectedId: id, readerOpen: true, anchorId: id, scope: null });
      return;
    }
    setApp({ checked: toggle(from, id), anchorId: id, scope: null });
    return;
  }
  // plan 395: a plain click chooses the row, so a removal steps down from it again (the keys' way up is forgotten)
  forgetTravel();
  if (s.checked.size > 1 && s.checked.has(id)) {
    collapseOnClick = id;
    // (List, one open beside: it stays through a drag of the group; the click that ends the press opens)
    if (s.selectedId !== id && currentPage() === "list") {
      clearRapidSelection();
      if (!listLayout()) void loadThread(id);
      setApp({ selectedId: id, anchorId: id });
    } else markSelectionIntent();
    return;
  }
  // List with no conversation open (plan 24): the press only moves the cursor; the click that ends it opens (a press may be
  // a drag starting, and the list makes room as it opens)
  if (!readerShown()) {
    // (a new message open beside the list stays through a drag: the click is what leaves it)
    if (currentPage() === "list") setApp({ selectedId: id, anchorId: id });
    return;
  }
  clearRapidSelection();
  void loadThread(id);
  const patch: Partial<AppState> = { selectedId: id, readerOpen: true, anchorId: id };
  noteOpen(id);
  if (s.checked.size || s.scope) Object.assign(patch, { checked: EMPTY, scope: null });
  // a new message in the reader steps aside for the conversation clicked (it stays in the drafts strip)
  if (s.compose) patch.compose = null;
  setApp(patch);
}

/** The click that ends a plain press without a drag: List opens the conversation (or has: one was open beside); on a selected row (Split) the selection becomes that row. */
export function releaseRow(id: number): void {
  if (listLayout()) {
    collapseOnClick = null;
    const s = getApp();
    // (one already open beside: the press opened it)
    return readerShown() && s.selectedId === id && !s.checked.size && !s.scope ? undefined : openThread(id);
  }
  if (collapseOnClick !== id) return;
  collapseOnClick = null;
  clearRapidSelection();
  void loadThread(id);
  noteOpen(id);
  setApp({ checked: EMPTY, scope: null, selectedId: id, readerOpen: true });
}

/**
 * Whether the rows a selection is made of are on screen, or the selection itself is. In List, What matters and People have
 * neither (Split's reader lists what's selected): nothing is selected there that an action would then take unseen (plan 590). Nor in a list what's open is over.
 */
const selectable = (s: AppState = getApp()): boolean => !s.actionPreview && !(listLayout() && (s.today || s.people)) && !listHidden();

/** x */
export function toggleCurrent(): void {
  const s = getApp();
  if (s.selectedId === null || s.selectedId === 0) return;
  if (s.actionPreview) return toggleRow(s.selectedId);
  if (!selectable(s)) return;
  // (plan 578: a row of the list, as pressRow's: one open over it, from a notice, has no row to show its check)
  if (!s.today && !s.people && !s.checked.has(s.selectedId) && !useList.getState().index.has(s.selectedId)) return;
  setApp({ checked: toggle(s.checked, s.selectedId), anchorId: s.selectedId, scope: null });
}

/**
 * List's checkbox, a row's avatar or gutter under the pointer: checks or unchecks the row without opening it or moving
 * the cursor. With ⇧, and something already checked, the range from the last one clicked joins it (Gmail's, Finder's).
 */
export function pickRow(id: number, shift: boolean): void {
  const s = getApp();
  if (s.actionPreview || id === 0) return;
  // "all N" shows every loaded row of it checked, those paged in since too: what's shown is what a click starts from
  const shown = s.scope ? new Set([...s.checked, ...scopeRows(useList.getState().items, s.scope.scope).map((t) => t.id)]) : s.checked;
  const checked = shift && shown.size ? addRange(shown, listOrder(), s.anchorId, id) : toggle(shown, id);
  setApp({ checked, anchorId: id, scope: null });
}

/** ⌘A / `* a`: every loaded row (more may exist: the banner offers the whole view). */
export function selectAll(): void {
  const { items } = useList.getState();
  if (items.length === 0 || !selectable()) return;
  const s = getApp();
  setApp({ checked: pick(items), anchorId: s.anchorId ?? items[0]!.id, scope: null });
}

/** `* r` / `* u` / `* s` */
export function selectWhere(keep: (t: { unread: boolean; starred: boolean }) => boolean): void {
  if (!selectable()) return;
  setApp({ checked: pick(useList.getState().items, keep), scope: null });
}

/** ⇧J / ⇧K: the cursor moves and the anchor→cursor range is selected. */
export function extendSelection(delta: number): void {
  if (!selectable()) return;
  // nothing to extend over while the list asked for hasn't come (another mailbox's rows aren't on screen, Codex code review)
  if (useList.getState().itemsKey !== useList.getState().key) return;
  const s = getApp();
  const order = listOrder();
  const r = extend(s.checked, order, s.anchorId ?? s.selectedId, s.selectedId, delta);
  setApp({ checked: r.checked, selectedId: r.cursor, anchorId: r.anchor, scope: null });
  // plan 395: ⇧J/⇧K move the cursor too: a removal of the range steps on the way it grew
  if (r.cursor !== s.selectedId) noteTravel(r.cursor, delta < 0 ? -1 : 1);
  const i = r.cursor === null ? undefined : order.index.get(r.cursor);
  if (i !== undefined) {
    listScroller.scrollToIndex?.(i);
    const next = useList.getState().items[i + delta];
    // plan 221 (R12 is its gate: no conversation shows on List's list page)
    if (next) warmNext([next.id]);
  }
}

/** "Select all N conversations in “…”": the whole view or search, by scope. */
export function selectScope(count: number): void {
  const scope = currentScope();
  if (!scope || !selectable()) return;
  const s = getApp();
  const name = s.categories.find((c) => c.id === s.categoryId)?.name;
  const category = name === undefined ? undefined : categoryScopeName(name, inCategoryArchive(s));
  // (as the banner names it: a folder or a Gmail tab by its own name, never the wider mailbox under it)
  const label = scope.kind === "search" ? t("list.scope.quoted", { label: s.query.trim() }) : (folderName(s) ?? category ?? pillScopeName(s) ?? viewLabel(s.view));
  setApp({ scope: { key: listKey(), scope, label: scopeLabel(label, listFilterOf(scope)), count }, checked: new Set(scopeRows(useList.getState().items, scope).map((t) => t.id)) });
}

/**
 * A scope's loaded rows: with a filter, the ones it keeps (a row the filter
 * kept in place, the open one, is shown but isn't part of "all N unread").
 */
export function scopeRows<T extends { id: number; unread: boolean; starred: boolean; hasAttachments: boolean; inInbox?: boolean; categoryIds: readonly number[] }>(items: readonly T[], scope: ThreadScope): T[] {
  const filter = listFilterOf(scope);
  // plan 87: a row there only for its reminder isn't one of the scope's
  return items.filter((t) => (!filter || matchesFilter(filter, t)) && !onlyOnTop(t));
}

/** What an action applies to now: a scope, the checked rows (in list order), or the open thread (What matters: its key's row's). */
export function currentTargets(): { scope: NonNullable<AppState["scope"]> } | { ids: number[] } {
  const s = getApp();
  if (s.scope && s.scope.key === listKey()) return { scope: s.scope };
  // plan 323: a folded To sort row is its threads
  return { ids: groupsOf(targetsOf(s.checked, keyThread(), s.checked.size ? listOrder() : undefined)) };
}

/** The one conversation the keys act on with nothing checked: the open one, or in What matters the row the keys are on. */
export const keyThread = (): number | null => feedKeyThread() ?? getApp().selectedId;
