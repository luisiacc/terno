/**
 * Plan 310: after a filing whose rows stay on screen, the category's dot says its name for a moment: an outlined pill
 * that grows out of the dot, holds, and goes back into it. Keyed by thread in a store, so a row that scrolls away and
 * back mid-hold still shows it (at rest: only `opening` moves), and only the filed rows render.
 */
import { create } from "zustand";
import { onFiled, type Filed } from "~/lib/categorize";
import { motionNow, rowSelector } from "~/lib/flash";
import { useList } from "~/state/list";

/** How long the pill shows (the owner: "like 4 seconds") */
export const FILED_PILL_MS = 4000;
/** After the pointer leaves a row it held open */
const AFTER_LEAVE_MS = 1000;

export type FiledPhase = "opening" | "open" | "closing";
export interface FiledPill {
  categoryId: number;
  phase: FiledPhase;
  /** the filing it belongs to: an older filing's timers leave a newer one's pill alone */
  key: number;
}

export const useFiledPills = create<{ byThread: ReadonlyMap<number, FiledPill> }>(() => ({ byThread: new Map() }));

let filings = 0;

/** Sets the phase of this filing's entries (those a newer filing hasn't taken), or drops them; returns the ids still its own. */
function update(ids: readonly number[], key: number, phase: FiledPhase | null): number[] {
  const byThread = new Map(useFiledPills.getState().byThread);
  const mine = ids.filter((id) => byThread.get(id)?.key === key);
  if (!mine.length) return mine;
  for (const id of mine) {
    if (phase) byThread.set(id, { ...byThread.get(id)!, phase });
    else byThread.delete(id);
  }
  useFiledPills.setState({ byThread });
  return mine;
}

/** The pill on these rows, for this category, for FILED_PILL_MS (longer while the pointer is on one of them); its key. */
export function showFiledPill(threadIds: readonly number[], categoryId: number): number | null {
  const ids = [...new Set(threadIds)];
  if (!ids.length) return null;
  const key = ++filings;
  const ms = motionNow();
  const byThread = new Map(useFiledPills.getState().byThread);
  for (const id of ids) byThread.set(id, { categoryId, phase: ms ? "opening" : "open", key });
  useFiledPills.setState({ byThread });
  // the growth's length (--motion-slow), then at rest: a row mounted later doesn't grow again
  if (ms) setTimeout(() => update(ids, key, "open"), Math.min(Math.round(ms * 1.33), 100));
  setTimeout(() => close(ids, key), FILED_PILL_MS);
  return key;
}

function close(ids: readonly number[], key: number): void {
  let mine = ids.filter((id) => useFiledPills.getState().byThread.get(id)?.key === key);
  if (!mine.length) return;
  // the row under the pointer stays open by itself (where it shows the pill: a wide row doesn't); the rest closes now
  const held = document.querySelector<HTMLElement>(rowSelector(mine, ":hover"));
  const heldId = Number(held?.dataset.threadId);
  if (held?.querySelector("[data-category-pill]") && mine.includes(heldId)) {
    holdWhileHovered(held, () => close([heldId], key));
    mine = mine.filter((id) => id !== heldId);
    if (!mine.length) return;
  }
  const ms = motionNow();
  if (!ms) return void update(mine, key, null);
  update(mine, key, "closing");
  // the close's length (--motion-base) and a frame, so its last (the dot's circle, held) paints; then the plain dot
  setTimeout(() => update(mine, key, null), ms + 20);
}

/**
 * Waits for the pointer to leave the row, then a second; back on the row meanwhile, that second starts again at the next
 * leave. A row unmounted under the pointer (a scroll) fires no leave, so after another hold it looks again (and holds
 * again only while it's still hovered).
 */
function holdWhileHovered(row: HTMLElement, then: () => void): void {
  let grace: ReturnType<typeof setTimeout> | undefined;
  const finish = () => {
    row.removeEventListener("pointerleave", left);
    row.removeEventListener("pointerenter", back);
    clearTimeout(grace);
    clearTimeout(fallback);
    then();
  };
  const left = () => {
    clearTimeout(grace);
    grace = setTimeout(finish, AFTER_LEAVE_MS);
  };
  const back = () => clearTimeout(grace);
  row.addEventListener("pointerleave", left);
  row.addEventListener("pointerenter", back);
  const fallback = setTimeout(finish, FILED_PILL_MS);
}

/** What a filing pills: a move, every thread it moved (other dots may have gone); an add, only the ones it added. */
export const filedRows = (filed: Filed): number[] => (filed.moved ? filed.threadIds : filed.addedIds);

/** Each filing's pills, by its key, for its Undo */
const keys = new WeakMap<Filed, number>();

/**
 * Undo takes the filing back: its own pills go at once (a move undone may leave the category's dot, which says nothing
 * now), never an earlier filing's of the same rows.
 */
export function withdrawFiledPills(filed: Filed): void {
  const key = keys.get(filed);
  const { byThread } = useFiledPills.getState();
  const gone = filed.threadIds.filter((id) => key !== undefined && byThread.get(id)?.key === key);
  if (!gone.length) return;
  const next = new Map(byThread);
  for (const id of gone) next.delete(id);
  useFiledPills.setState({ byThread: next });
}

/**
 * Every successful filing pills its rows; where they left the list, or the list is the category's own, nothing draws. A
 * pill belongs to the list it was filed in: another list (a search, a folder, another view) starts with none.
 */
export function installFiledPills(): () => void {
  const off = onFiled((filed) => {
    const key = showFiledPill(filedRows(filed), filed.categoryId);
    if (key !== null) keys.set(filed, key);
  });
  const offList = useList.subscribe((s, before) => {
    if (s.key !== before.key && useFiledPills.getState().byThread.size) useFiledPills.setState({ byThread: new Map() });
  });
  return () => {
    off();
    offList();
  };
}
