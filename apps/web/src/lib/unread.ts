/**
 * The quick filter, bound to the app: the header button and its menu,
 * Lumen's chips, the palette and the desktop's View menu all set it here; and
 * in a filtered list a row that stops matching leaves once it is neither open nor checked (lib/unread-filter
 * holds the state's rules, state/list asks the store to keep those rows).
 */
import { reflowRemoval } from "~/lib/flash";
import { matchesFilter, type ListFilter } from "@terno/core";
import { activeFilter, archivable, inCategoryArchive, isUnreadOnly, mailboxKey, offersFilter, saveListFilters, withFilter } from "~/lib/unread-filter";
import { getApp, navigate, setApp, useApp, ownList } from "~/state/app";
import { patchRows, useList } from "~/state/list";

/** The toggle applies: the app is up, nothing modal is open, and the list is a mailbox ("Revisar" and Reminders aren't). */
export function canToggleUnread(s = getApp()): boolean {
  return s.ready && s.dialog === null && !s.menuOpen && s.reviewCategoryId === null && !ownList(s) && !document.getElementById("root")?.inert;
}

/** The current mailbox's quick filter (none: everything); remembered across launches. */
export function setListFilter(filter: ListFilter | undefined): void {
  const s = getApp();
  if (!canToggleUnread(s)) return;
  if (inCategoryArchive(s)) return void filterCategoryInbox(filter);
  // (plan 395: one the mailbox doesn't offer does nothing, as ⇧U in Sent)
  if (activeFilter(s) === filter || (filter && !offersFilter(s, filter))) return;
  const listFilters = withFilter(s.listFilters, mailboxKey(s), filter);
  saveListFilters(listFilters);
  // a multi-selection was taken on the other list; the open thread stays open
  setApp({ listFilters, checked: new Set(), anchorId: null, scope: null });
}

/** What the filter controls choose: All, a filter, or (plan 483, in a category) its Archived. */
export type QuickChoice = ListFilter | "all" | "archived";

/** One choice of the segments, the chips, their menus and the palette. */
export function chooseQuick(choice: QuickChoice): void {
  if (choice === "archived") showCategoryArchive();
  else setListFilter(choice === "all" ? undefined : choice);
}

/**
 * Plan 483: from a category's Archived, a filter (All too) is its Inbox's: back there, with it, in one load. The filter is
 * written first (Archived has none, so its list doesn't change), then the move loads the Inbox with it. A search there is
 * the same search (it looks everywhere in the category): it and its open conversation stay.
 */
function filterCategoryInbox(filter: ListFilter | undefined): void {
  const s = getApp();
  const home = { ...s, view: "inbox" as const };
  if (filter && !offersFilter(home, filter)) return;
  const listFilters = withFilter(s.listFilters, mailboxKey(home), filter);
  saveListFilters(listFilters);
  if (s.query.trim()) return void setApp({ view: "inbox", listFilters, checked: new Set(), anchorId: null, scope: null });
  setApp({ listFilters });
  navigate({ view: "inbox", categoryId: s.categoryId });
}

/** Plan 483: the category's Archived, beside its Inbox (a place of its own: no filter applies there). */
export function showCategoryArchive(): void {
  const s = getApp();
  if (!canToggleUnread(s) || !archivable(s) || inCategoryArchive(s)) return;
  navigate({ view: "archive", categoryId: s.categoryId });
}

/** The button, the palette and the View menu: unread ↔ everything (another filter on: unread). */
export function toggleUnreadFilter(): void {
  setListFilter(isUnreadOnly(getApp()) ? undefined : "unread");
}

/** The open thread moved (j/k, a click) or the checks changed: rows that no longer match, held by nobody, leave the filtered list. */
useApp.subscribe((s, prev) => {
  if (s.selectedId === prev.selectedId && s.checked === prev.checked) return;
  // a change of filter reloads the list itself (with the open thread kept)
  const filter = activeFilter(s);
  if (!filter || filter !== activeFilter(prev)) return;
  const leaving = useList
    .getState()
    .items.filter((t) => !matchesFilter(filter, t) && t.id !== s.selectedId && !s.checked.has(t.id))
    .map((t) => t.id);
  if (leaving.length === 0) return;
  reflowRemoval(leaving);
  patchRows(leaving, () => null);
});
