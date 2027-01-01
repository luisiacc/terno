/**
 * Plan 24, 590: what List has open beside its list, and whether several checked rows stand where the conversation would.
 * Apart from lib/page (the ways in and out of it), so what page itself needs (compose, held sends) can read it too.
 */
import type { Page } from "~/lib/nav-history";
import type { AppState } from "~/state/app";

/** Whether the layout is List: lib/page says (it reads the appearance, which needs a document; compose and held sends don't). */
export const layoutNow: { list: () => boolean } = { list: () => false };

export function pageOf(s: Pick<AppState, "compose" | "heldView" | "readerOpen" | "selectedId">, list = layoutNow.list()): Page {
  if (!list) return "list";
  // plan 182: a new message just sent stays on its page through its Undo window
  return s.compose || s.heldView !== null ? "compose" : s.readerOpen && s.selectedId !== null ? "thread" : "list";
}

/** Several checked, and no conversation or message on screen for it: Split shows the selection in the reader's place, List's list alone has none open. Beside something open in List, the selection keeps to the list. */
export const selectionInstead = (s: Pick<AppState, "scope" | "checked" | "compose" | "heldView" | "readerOpen" | "selectedId">): boolean => (s.scope !== null || s.checked.size >= 2) && pageOf(s) === "list";
