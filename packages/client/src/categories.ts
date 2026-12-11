import type { Category, ThreadSummary } from "@terno/core";
import { t } from "@terno/i18n";
import type { RpcLike } from "./rpc";
import { inPlainInbox, type Acted, type ActSaid, type ListHolds, type ListPlace } from "./thread-actions";

/**
 * Plan 382 §2: the thread menu's Category ▸ toggles, as the desktop's context menu has them (additive: a conversation may
 * be in several at once), and Settings → Categories' order, for every host. A Move to (exclusive) is `moveToCategory`.
 */

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Is every one of the rows in the category (the menu's check)? */
export const inAllOf = (rows: readonly Pick<ThreadSummary, "categoryIds">[], categoryId: number): boolean => rows.length > 0 && rows.every((r) => r.categoryIds.includes(categoryId));

/**
 * The categories' ids with one moved by `by` places (−1 up, 1 down), for `categories.reorder`; null when it can't move
 * that way (the first up, the last down, or gone).
 */
export function reorderedBy(categories: readonly Pick<Category, "id">[], id: number, by: -1 | 1): number[] | null {
  const ids = categories.map((c) => c.id);
  const at = ids.indexOf(id);
  const to = at + by;
  if (at < 0 || to < 0 || to >= ids.length) return null;
  [ids[at], ids[to]] = [ids[to]!, ids[at]!];
  return ids;
}

/**
 * Add the rows to a category (`categories.addThreads`, which teaches the model). Rows show it at once; in the plain Inbox,
 * a category hidden from it takes them out (back on a failure). The Undo (`categorize.undo`) is offered only when something
 * was added (a batch); a failure puts the rows back and says why (Neon's review, 2).
 */
export async function addToCategory(rpc: RpcLike, rows: readonly ThreadSummary[], to: Pick<Category, "id" | "name" | "showInInbox">, place: ListPlace, list: ListHolds | null, say: ActSaid): Promise<Acted> {
  const ids = rows.map((r) => r.id);
  if (!ids.length) return false;
  const leaves = !place.query.trim() && inPlainInbox(place) && !to.showInInbox;
  const held = list ? (leaves ? list.hide(ids) : list.patch(ids, (r) => (r.categoryIds.includes(to.id) ? r : { ...r, categoryIds: [...r.categoryIds, to.id] }), "category")) : null;
  try {
    const { batchId } = await rpc.call("categories.addThreads", { categoryId: to.id, threadIds: ids, source: "picker" });
    held?.done();
    say.done(
      t("category.filed.added", { count: ids.length, category: to.name }),
      batchId === null
        ? null
        : async () => {
            held?.end();
            return rpc.call("categorize.undo", { batchId });
          },
    );
    return leaves ? "left" : "stayed";
  } catch (error) {
    held?.end();
    say.failed(t("category.addFailed", { error: errorText(error) }));
    return false;
  }
}

/**
 * Take the rows out of a category: a user removal, which the model learns from. As the desktop's, it has no Undo (an
 * add back would teach the opposite); in that category's own list the rows leave it.
 */
export async function removeFromCategory(rpc: RpcLike, rows: readonly ThreadSummary[], from: Pick<Category, "id" | "name">, place: ListPlace, list: ListHolds | null, say: ActSaid): Promise<Acted> {
  const ids = rows.map((r) => r.id);
  if (!ids.length) return false;
  const leaves = !place.query.trim() && place.categoryId === from.id;
  const held = list ? (leaves ? list.hide(ids) : list.patch(ids, (r) => ({ ...r, categoryIds: r.categoryIds.filter((c) => c !== from.id) }), "category")) : null;
  try {
    const { removed } = await rpc.call("categories.removeThreads", { categoryId: from.id, threadIds: ids, reason: "user" });
    held?.done();
    say.done(t("category.removed", { count: removed, category: from.name }), null);
    return leaves ? "left" : "stayed";
  } catch (error) {
    held?.end();
    say.failed(t("category.removeFailed", { error: errorText(error) }));
    return false;
  }
}
