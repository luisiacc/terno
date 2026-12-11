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
  /** the row's own conversation: the newest of a folded group */
  thread: Suggestion;
  /** every conversation it answers for */
  threadIds: number[];
  /** the category suggested */
  suggested: number;
}

/** the rows, in the backend's order, a folded group in its newest's place; a suggestion for a category that's gone isn't one */
export function sortRows(items: readonly Suggestion[], categories: readonly Pick<Category, "id">[]): SortRow[] {
  const known = new Set(categories.map((c) => c.id));
  const { rows, groups } = foldReview(
    items.filter((i) => known.has(i.prediction.categoryId)),
    { unfolded: new Set(), keep: new Set() },
  );
  return rows.map((thread) => ({ thread, threadIds: groups.get(thread.id)?.rows.map((r) => r.id) ?? [thread.id], suggested: thread.prediction.categoryId }));
}

/** the rows still to answer: not one being answered (or answered and not yet gone from the backend's list) */
export const rowsLeft = (rows: readonly SortRow[], answered: ReadonlySet<number>): SortRow[] => rows.filter((r) => !answered.has(r.thread.id));

/** how many emails the rows stand for, for the line under the title */
export const emailsIn = (rows: readonly SortRow[]): number => rows.reduce((n, r) => n + r.threadIds.length, 0);

const errorText = (error: unknown) => (error instanceof Error && error.message ? error.message : String(error));

type Filed = { batchId: number | null; added: number };

async function file(client: RpcLike, row: SortRow, categoryId: number): Promise<Filed> {
  const changed = categoryId !== row.suggested;
  const res = await client.call("categories.addThreads", { categoryId, threadIds: row.threadIds, source: changed ? "picker" : "suggestion" });
  // another category than the one suggested: that suggestion was wrong, and is said so (its Undo is the filing's only)
  if (changed) await rejectIds(client, row.threadIds, row.suggested).catch(() => {});
  return { batchId: res.batchId, added: res.added };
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
 * Add: the row's mail into `categoryId`, with its Undo in the snack (`back` puts the row back when it's undone). False
 * when it failed: the snack says why, and the row stays.
 */
export async function addRow(client: RpcLike, row: SortRow, category: Pick<Category, "id" | "name">, back: () => void): Promise<boolean> {
  try {
    const filed = await file(client, row, category.id);
    snack.show(t("category.added", { count: row.threadIds.length, category: category.name }), undoOf(client, [filed.batchId], back));
    return true;
  } catch (error) {
    snack.error(t("category.addFailed", { error: errorText(error) }));
    return false;
  }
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
 * Add All: every row into the category it shows, each row's own filing (as its Add would). The rows that failed are given back (`failed`);
 * what was filed keeps its Undo, also when part of it failed. Resolves to the rows that were filed.
 */
export async function addAll(client: RpcLike, rows: readonly SortRow[], categoryOf: (row: SortRow) => Pick<Category, "id" | "name">, back: (rows: SortRow[]) => void): Promise<SortRow[]> {
  const filed: SortRow[] = [];
  const batches: (number | null)[] = [];
  let failure: unknown = null;
  for (const row of rows) {
    try {
      batches.push((await file(client, row, categoryOf(row).id)).batchId);
      filed.push(row);
    } catch (error) {
      failure ??= error;
    }
  }
  const emails = emailsIn(filed);
  const undo = undoOf(client, batches, () => back(filed));
  if (failure === null) snack.show(t("mobile.toSort.addedAll", { count: emails }), undo);
  else if (undo) snack.failedWithUndo(t("category.addFailed", { error: errorText(failure) }), undo);
  else snack.error(t("category.addFailed", { error: errorText(failure) }));
  return filed;
}
