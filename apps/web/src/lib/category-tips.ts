import type { CategorizeSource } from "@terno/core/rpc";
import { getApp } from "~/state/app";
import { categoryNoteRead } from "./ai";
import { onFiled, onUnfiled, type Filed } from "./categorize";
import { retireTip, tipMoment } from "./tips";

/** Plan 333: Move to… a third time, and a drag would have done it. */
export const DRAG_AFTER = 3;
/** Plan 333: mail taken out of a category a second time, and a line for the AI would help it file. */
export const NOTE_AFTER = 2;

/**
 * Plan 333: what the UI filed (only what the server changed) as the two category tips' moments. A gesture counts once. A
 * move that's both (Move to… out of another category) offers the AI note's last, so it's the one that waits: the newest
 * offer wins.
 */
export function countFiled(filed: Filed, source: CategorizeSource): void {
  if (source === "dnd") retireTip("category-drag");
  if (!filed.moved) return;
  const left = filed.left ?? [];
  if (source === "picker" && (filed.addedIds.length > 0 || left.length > 0)) tipMoment("category-drag", filed.categoryId, DRAG_AFTER);
  // (Codex code review #11: what it left is read from the rows on screen, so only a move the server made counts)
  if (left.length > 0 && filed.addedIds.length > 0) countUnfiled(left[0]!);
}

/** Mail taken out of a category: the AI note's moment, while the AI reads notes. */
export function countUnfiled(categoryId: number): void {
  if (categoryNoteRead(getApp())) tipMoment("category-ai-note", categoryId, NOTE_AFTER);
}

export function installCategoryTips(): () => void {
  const offFiled = onFiled(countFiled);
  const offUnfiled = onUnfiled(countUnfiled);
  return () => {
    offFiled();
    offUnfiled();
  };
}
