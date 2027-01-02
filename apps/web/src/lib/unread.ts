/**
 * The quick filter, bound to the app: the header button and its menu,
 * Lumen's chips, the palette and the desktop's View menu all set it here; and
 * in a filtered list a row that stops matching leaves once it is neither open nor checked (lib/unread-filter
 * holds the state's rules, state/list asks the store to keep those rows).
 */
import { reflowRemoval } from "~/lib/flash";
import { matchesFilter, type ListFilter } from "@terno/core";
import { activeFilter, archivable, inCategoryArchive, isUnreadOnly, mailboxKey, offersFilter, offersPeoplePill, saveListFilters, withFilter } from "~/lib/unread-filter";
import { visit } from "~/lib/going";
import { goToPill } from "~/lib/pill-way";
import { getApp, setApp, useApp, ownList } from "~/state/app";
import { listPill } from "~/state/inbox-pills";
import { listKey, patchRows, useList } from "~/state/list";

/** The toggle applies: the app is up, nothing modal is open, and the list is a mailbox ("Revisar" and Reminders aren't). */
export function canToggleUnread(s = getApp()): boolean {
  return s.ready && s.dialog === null && !s.menuOpen && s.reviewCategoryId === null && !ownList(s) && !document.getElementById("root")?.inert;
}

/** The current mailbox's quick filter (none: everything); remembered across launches. */
export function setListFilter(filter: ListFilter | undefined): void {
  const s = getApp();
  if (!canToggleUnread(s)) return;
  // (plan 395: one the mailbox doesn't offer does nothing, as ⇧U in Sent)
  if (activeFilter(s) === filter || (filter && !offersFilter(s, filter))) return;
  // plan 591: where From people is a pill, that's how it's chosen, and another filter (or none) leaves it for All
  const pill = listPill(s);
  if (pill !== null && filter === "people" && offersPeoplePill(s)) return goToPill("people");
  if (pill === "people") return goToPill("all", filter);
  const listFilters = withFilter(s.listFilters, mailboxKey(s), filter);
  saveListFilters(listFilters);
  // a multi-selection was taken on the other list; the open thread stays open
  setApp({ listFilters, checked: new Set(), anchorId: null, scope: null });
}

/** What the filter controls choose: All or a filter (the segments, the chips, their menus). */
export type QuickChoice = ListFilter | "all";

/** One choice of the segments, the chips and their menus. */
export function chooseQuick(choice: QuickChoice): void {
  setListFilter(choice === "all" ? undefined : choice);
}

/**
 * Plan 483: a category's Archived on or off, beside whatever filter is on (both views share the category's filter, so
 * the switch is one load of the other view, filtered).
 */
export function setCategoryArchive(on: boolean): void {
  const s = getApp();
  if (!canToggleUnread(s) || !archivable(s) || inCategoryArchive(s) === on) return;
  visit({ view: on ? "archive" : "inbox", categoryId: s.categoryId });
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
  // (another mailbox's rows, until this one's come: they go by themselves, and an edit now would age its answer: plan 581)
  if (useList.getState().itemsKey !== listKey(s)) return;
  const leaving = useList
    .getState()
    .items.filter((t) => !matchesFilter(filter, t) && t.id !== s.selectedId && !s.checked.has(t.id))
    .map((t) => t.id);
  if (leaving.length === 0) return;
  reflowRemoval(leaving);
  patchRows(leaving, () => null);
});
