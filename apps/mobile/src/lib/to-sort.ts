import { foldReview } from "@terno/client/review";
import type { RpcLike } from "@terno/client/rpc";
import type { Category, Prediction, ThreadSummary } from "@terno/core";
import { t } from "@terno/i18n";
import { snack } from "../ui/snack-store";

/**
 * Plan 380 §7 (design 16): To sort on the phone, apart from its drawing. The categories' suggestions in one list,
 * look-alike mail folded into one row (the desktop's `foldReview`: "Amazon · 4 emails" answers for all four), each with
 * its category as a choice. Add files a row's mail into the category shown (an accepted suggestion when it's the one
 * suggested; the user's own filing, and "not that one" for the suggestion, when they changed it), with the exact Undo;
 * Not says no to the suggestion (the desktop's, which has no Undo); Add All does Add for every row shown.
 */

export type Suggestion = ThreadSummary & { prediction: Prediction };

export interface SortRow {
  /**
   * the suggestion's own key: its conversation and the category suggested. A conversation can be suggested for two
   * categories at once, so its id alone names neither (Astra's review of steps 5 and 6, 1)
   */
  key: string;
  /** the row's own conversation: the newest of a folded group */
  thread: Suggestion;
  /** every conversation it answers for */
  threadIds: number[];
  /** the category suggested */
  suggested: number;
}

export const rowKey = (threadId: number, categoryId: number): string => `${threadId}:${categoryId}`;

/**
 * the rows, in the backend's order, a folded group in its newest's place; a suggestion for a category that's gone isn't
 * one. Look-alike mail folds only with mail suggested for the same category: one row's Add and Not answer for one
 * suggestion, never another category's (Astra's review of steps 5 and 6, 1).
 */
export function sortRows(items: readonly Suggestion[], categories: readonly Pick<Category, "id">[]): SortRow[] {
  const known = new Set(categories.map((c) => c.id));
  const byCategory = new Map<number, Suggestion[]>();
  const place = new Map<Suggestion, number>();
  items.forEach((item, n) => {
    const id = item.prediction.categoryId;
    if (!known.has(id)) return;
    place.set(item, n);
    const list = byCategory.get(id);
    if (list) list.push(item);
    else byCategory.set(id, [item]);
  });
  const rows: SortRow[] = [];
  for (const [suggested, list] of byCategory) {
    const { rows: shown, groups } = foldReview(list, { unfolded: new Set(), keep: new Set() });
    for (const thread of shown) rows.push({ key: rowKey(thread.id, suggested), thread, threadIds: groups.get(thread.id)?.rows.map((r) => r.id) ?? [thread.id], suggested });
  }
  return rows.sort((a, b) => place.get(a.thread)! - place.get(b.thread)!);
}

/** the rows still to answer: not one being answered (or answered and not yet gone from the backend's list), by its key */
export const rowsLeft = (rows: readonly SortRow[], answered: ReadonlySet<string>): SortRow[] => rows.filter((r) => !answered.has(r.key));

/** how many emails the rows stand for, for the line under the title */
export const emailsIn = (rows: readonly SortRow[]): number => rows.reduce((n, r) => n + r.threadIds.length, 0);

const errorText = (error: unknown) => (error instanceof Error && error.message ? error.message : String(error));

type Named = Pick<Category, "id" | "name">;

/** what filing a row did: filed, and (into another category than suggested) whether its no to the suggestion was kept */
type Filed = { batchId: number | null; notRejected: unknown };

async function file(client: RpcLike, row: SortRow, categoryId: number): Promise<Filed> {
  const changed = categoryId !== row.suggested;
  const res = await client.call("categories.addThreads", { categoryId, threadIds: row.threadIds, source: changed ? "picker" : "suggestion" });
  // another category than the one suggested: that suggestion was wrong, and is said so (its Undo is the filing's only).
  // When that fails, the filing stands and the failure is said: the suggestion would come back (Astra's review, 7)
  const notRejected = changed ? await rejectIds(client, row.threadIds, row.suggested).then(() => null, (error: unknown) => error ?? new Error("")) : null;
  return { batchId: res.batchId, notRejected };
}

const rejectIds = (client: RpcLike, threadIds: readonly number[], categoryId: number) =>
  threadIds.length === 1 ? client.call("categorize.feedback", { threadId: threadIds[0]!, categoryId, verdict: "reject" }) : client.call("categorize.reject", { categoryId, threadIds: [...threadIds] });

const undoOf = (client: RpcLike, batches: readonly (number | null)[], after: () => void) => {
  const ids = batches.filter((b): b is number => b !== null);
  if (!ids.length) return null;
  return async () => {
    for (const batchId of ids) await client.call("categorize.undo", { batchId });
    after();
  };
};

/**
 * What Add did: `filed`; `failed` (nothing was filed: the row stays); or `notRejected`: filed into the category chosen,
 * but the no to the one suggested wasn't saved. The row stays then, and its Add tries only that no again (`filed`).
 */
export type Added = "filed" | "failed" | "notRejected";

/**
 * Add: the row's mail into `to`, with its Undo in the snack (`back` puts the row back when it's undone); `from` is the
 * category suggested. `filed`: the row is already in `to` from an Add whose no to `from` failed, so only that no is
 * tried again. A failure is said in the snack, with the filing's Undo when the filing stood.
 */
export async function addRow(client: RpcLike, row: SortRow, to: Named, from: Named, back: () => void, filed = false): Promise<Added> {
  if (filed) {
    try {
      await rejectIds(client, row.threadIds, row.suggested);
      return "filed";
    } catch (error) {
      snack.error(t("mobile.toSort.notRejected", { category: to.name, suggested: from.name, error: errorText(error) }));
      return "notRejected";
    }
  }
  let done: Filed;
  try {
    done = await file(client, row, to.id);
  } catch (error) {
    snack.error(t("category.addFailed", { error: errorText(error) }));
    return "failed";
  }
  const undo = undoOf(client, [done.batchId], back);
  if (done.notRejected === null) {
    snack.show(t("category.added", { count: row.threadIds.length, category: to.name }), undo);
    return "filed";
  }
  const text = t("mobile.toSort.notRejected", { category: to.name, suggested: from.name, error: errorText(done.notRejected) });
  if (undo) snack.failedWithUndo(text, undo);
  else snack.error(text);
  return "notRejected";
}

/** Not: no to the suggestion, for every conversation the row stands for. False when it failed (said). */
export async function rejectRow(client: RpcLike, row: SortRow): Promise<boolean> {
  try {
    await rejectIds(client, row.threadIds, row.suggested);
    return true;
  } catch (error) {
    snack.error(t("category.saveFailed", { error: errorText(error) }));
    return false;
  }
}

/**
 * Add All: every row into the category it shows, each row's own filing (as its Add would). The rows that failed are given
 * back; what was filed keeps its Undo, also when part of it failed. Resolves to the rows filed, and of those the ones
 * whose no to the suggestion wasn't saved (`notRejected`: they stay, and their Add tries that no again).
 */
export async function addAll(client: RpcLike, rows: readonly SortRow[], categoryOf: (row: SortRow) => Named, back: (rows: SortRow[]) => void): Promise<{ filed: SortRow[]; notRejected: SortRow[] }> {
  const filed: SortRow[] = [];
  const notRejected: SortRow[] = [];
  const batches: (number | null)[] = [];
  let failure: unknown = null;
  let rejectFailure: unknown = null;
  for (const row of rows) {
    try {
      const done = await file(client, row, categoryOf(row).id);
      batches.push(done.batchId);
      filed.push(row);
      if (done.notRejected !== null) {
        notRejected.push(row);
        rejectFailure ??= done.notRejected;
      }
    } catch (error) {
      failure ??= error;
    }
  }
  const emails = emailsIn(filed);
  const undo = undoOf(client, batches, () => back(filed));
  const text =
    failure !== null
      ? t("category.addFailed", { error: errorText(failure) })
      : rejectFailure !== null
        ? t("mobile.toSort.notRejectedAll", { count: emailsIn(notRejected), error: errorText(rejectFailure) })
        : null;
  if (text === null) snack.show(t("mobile.toSort.addedAll", { count: emails }), undo);
  else if (undo) snack.failedWithUndo(text, undo);
  else snack.error(text);
  return { filed, notRejected };
}
