import { normalizeText, subjectIdentity, type Category, type ThreadSummary } from "@terno/core";

/**
 * Plans 159 and 323 (moved from the web for every host, plan 380): To sort's numbers and its folding. Which categories
 * have suggestions waiting and how many in all; and look-alike mail folded into one row: the same account, the same
 * sender and the same subject with its numbers aside (plan 89's identity, the one "Add similar → this subject" and
 * learned filters use), so six "Your receipt from Vercel Inc. #NNNN-NNNN" are one row that answers for all six.
 */

export interface Pending {
  category: Category;
  count: number;
}

/** The categories with suggestions waiting, the most first (ties in the sidebar's order), and their sum: the sidebar's number. */
export function reviewTotals(categories: readonly Category[], suggestions: Readonly<Record<number, number>>): { total: number; pending: Pending[] } {
  let total = 0;
  const pending: Pending[] = [];
  for (const category of categories) {
    const count = suggestions[category.id] ?? 0;
    if (count <= 0) continue;
    total += count;
    pending.push({ category, count });
  }
  // plan 200: in the sidebar's order (the categories' own, as it draws them): where the user looks for one
  return { total, pending };
}

/** The one with the most waiting, the first of them in the sidebar's order when they're level (where Review starts) */
export function mostWaiting(pending: readonly Pending[]): Pending | null {
  let most: Pending | null = null;
  for (const p of pending) if (!most || p.count > most.count) most = p;
  return most;
}

/**
 * Plan 192: where an emptied Review goes on to: the category with the most waiting that isn't the one in view (by id: its
 * own count may not have caught up yet), or none.
 */
export function nextToSort(categories: readonly Category[], suggestions: Readonly<Record<number, number>>, current: number): Category | null {
  return mostWaiting(reviewTotals(categories, suggestions).pending.filter((p) => p.category.id !== current))?.category ?? null;
}

type Row = Pick<ThreadSummary, "id" | "accountId" | "fromEmail" | "subject">;

export interface ReviewGroup<T extends Row = ThreadSummary> {
  /** what its threads share (the account, the sender, the subject's identity) */
  key: string;
  /** every thread it stands for: the shown row first, then the rest newest first */
  rows: T[];
}

/** What a row folds by; null for a row that never folds (no subject to match by) */
export function groupKey(t: Row): string | null {
  const subject = t.subject.trim();
  if (!subject) return null;
  return `${t.accountId}\u0000${t.fromEmail.trim().toLowerCase()}\u0000${subjectIdentity(normalizeText(subject))}`;
}

/**
 * The rows to show, in their order, a group in the place of its newest thread, and each shown group's threads. One
 * pass buckets the rows by key (a regex pass over each subject and a Map insert), one lays them out: linear in the
 * page, no pairwise comparison and no sort. `unfolded`: keys the user opened, whose rows stay apart. `keep`: the open
 * and the checked threads, never folded out of sight (the first of them in a group is its row: newer mail joining the
 * group can't close the reader or drop a row from the selection).
 */
export function foldReview<T extends Row>(rows: readonly T[], { unfolded, keep }: { unfolded: ReadonlySet<string>; keep: ReadonlySet<number> }): { rows: T[]; groups: Map<number, ReviewGroup<T>> } {
  const buckets = new Map<string, T[]>();
  const keyOf = new Map<number, string>();
  for (const t of rows) {
    const key = groupKey(t);
    if (key === null || unfolded.has(key)) continue;
    keyOf.set(t.id, key);
    const bucket = buckets.get(key);
    if (bucket) bucket.push(t);
    else buckets.set(key, [t]);
  }
  const shown: T[] = [];
  const groups = new Map<number, ReviewGroup<T>>();
  for (const t of rows) {
    const key = keyOf.get(t.id);
    const bucket = key === undefined ? undefined : buckets.get(key)!;
    if (!bucket || bucket.length < 2) {
      shown.push(t);
      continue;
    }
    // the group's place is its newest thread's (the first of it in the page); the rest of it isn't a row
    if (bucket[0] !== t) continue;
    const head = (keep.size && bucket.find((m) => keep.has(m.id))) || t;
    shown.push(head);
    groups.set(head.id, { key: key!, rows: [head, ...bucket.filter((m) => m !== head)] });
  }
  return { rows: shown, groups };
}
