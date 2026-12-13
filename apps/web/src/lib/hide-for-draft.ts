import type { DraftChecks } from "@terno/core";
import { t } from "@terno/i18n";
import { registerUndo, snack } from "~/lib/snack";
import { setDraftChecks, unsetDraftChecks, useDrafts } from "~/lib/drafts";

/**
 * Plans 433 and 434 (rating round 2): a line's × is never silent. What it puts away is kept with the draft, and a snack
 * says so with an Undo that takes back just that (as "Add Bob to Cc"'s does), never anything put away since. False when
 * the draft can't change now (it's being sent).
 */
export function hideForDraft(key: string, checks: DraftChecks, words: { done: string; undo: string }): boolean {
  if (!setDraftChecks(key, checks)) return false;
  const undo = registerUndo(() => {
    // a draft sent or discarded since: nothing to show the line in
    if (!useDrafts.getState().drafts[key]) return;
    if (!unsetDraftChecks(key, checks)) throw new Error(t("compose.cantChangeNow"));
  });
  snack(words.done, { action: { label: t("common.undo"), name: words.undo, undo } });
  return true;
}
