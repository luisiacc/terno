import { inAllInbox, type ThreadSummary } from "@terno/core";
import type { ReviewGroup } from "@terno/client/review";
import { create } from "zustand";
import { useApp } from "./app";

/**
 * Plan 323: in To sort, look-alike mail folds into one row: the same account, the same sender and the same subject with
 * its numbers aside (plan 89's identity, the one "Add similar → this subject" and learned filters use), so six
 * "Your receipt from Vercel Inc. #NNNN-NNNN" are one row that answers for all six. The row stands for its threads
 * everywhere in Review (its answers, y / n, the reader's chip, any action on it) until "N more" unfolds it.
 */

/** The fold itself moved to @terno/client (plan 380): the phone's To sort folds alike. */
export { foldReview, groupKey, type ReviewGroup } from "@terno/client/review";

/** The threads the fold keeps as rows: the open one and the checked ones */
export function keptInFold(s: { selectedId: number | null; checked: ReadonlySet<number> }): Set<number> {
  const keep = new Set(s.checked);
  if (s.selectedId !== null) keep.add(s.selectedId);
  return keep;
}

/** The groups the Review list shows now, by their row's id (published with the rows they belong to) */
export const useReviewGroups = create<{ groups: ReadonlyMap<number, ReviewGroup> }>(() => ({ groups: new Map() }));

export function publishReviewGroups(groups: ReadonlyMap<number, ReviewGroup>): void {
  if (useReviewGroups.getState().groups.size === 0 && groups.size === 0) return;
  useReviewGroups.setState({ groups });
}

/**
 * A Review row's group (none for an ordinary row, or outside Review). None either once its account left the
 * all-accounts Inbox (another window, a refresh the covered list deferred): its threads are no longer To sort's.
 */
export function groupOf(id: number): ReviewGroup | undefined {
  const s = useApp.getState();
  const group = s.reviewCategoryId === null ? undefined : useReviewGroups.getState().groups.get(id);
  if (!group) return undefined;
  const account = s.accounts.find((a) => a.id === group.rows[0]!.accountId);
  return account && !inAllInbox(account) ? undefined : group;
}

/**
 * Plan 323: an edit of rows (a star, a read, a filing, a row leaving) reaches the threads folded rows stand for too, so
 * what an action reads of them next is what it did (Codex code review #3). One walk of the groups, only when some
 * thread of one is edited.
 */
export function patchMembers(ids: ReadonlySet<number>, patch: (t: ThreadSummary) => ThreadSummary | null): void {
  const { groups } = useReviewGroups.getState();
  if (groups.size === 0) return;
  let next: Map<number, ReviewGroup> | null = null;
  for (const [id, group] of groups) {
    if (!group.rows.some((t) => ids.has(t.id))) continue;
    next ??= new Map(groups);
    next.set(id, { ...group, rows: group.rows.flatMap((t) => (ids.has(t.id) ? (patch(t) ?? []) : [t])) });
  }
  if (next) useReviewGroups.setState({ groups: next });
}

/** The threads a Review row stands for: its group's, or itself */
export function groupIds(id: number): number[] {
  return groupOf(id)?.rows.map((t) => t.id) ?? [id];
}

/** The rows' threads, each folded row's in full, in the rows' order (each once) */
export function groupsOf(ids: readonly number[]): number[] {
  if (useApp.getState().reviewCategoryId === null || useReviewGroups.getState().groups.size === 0) return [...ids];
  return [...new Set(ids.flatMap(groupIds))];
}

/** A thread a folded row stands for, as the page brought it (its row isn't in the list) */
export function memberRow(id: number): ThreadSummary | undefined {
  if (useApp.getState().reviewCategoryId === null) return undefined;
  for (const g of useReviewGroups.getState().groups.values()) {
    const row = g.rows.find((t) => t.id === id);
    if (row) return row;
  }
  return undefined;
}

/**
 * The groups the user unfolded in this Review visit, per category (an object's property, not a module let: the React
 * Compiler). Forgotten when Review is left.
 */
export const unfoldedGroups: { byCategory: Map<number, Set<string>> } = { byCategory: new Map() };

export const unfoldedIn = (categoryId: number): ReadonlySet<string> => unfoldedGroups.byCategory.get(categoryId) ?? new Set();

export function markUnfolded(categoryId: number, key: string): void {
  const keys = unfoldedGroups.byCategory.get(categoryId);
  if (keys) keys.add(key);
  else unfoldedGroups.byCategory.set(categoryId, new Set([key]));
}

useApp.subscribe((s, prev) => {
  if (s.reviewCategoryId !== null || prev.reviewCategoryId === null) return;
  unfoldedGroups.byCategory = new Map();
  publishReviewGroups(new Map());
});
