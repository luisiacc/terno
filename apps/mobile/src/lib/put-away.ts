import { t } from "@terno/i18n";
import { menuSheet } from "../ui/menu-store";
import { putAwayWriting, stuckWriting } from "./writing";
import { snack } from "../ui/snack-store";
import { clearAsk } from "./ask";
import { clearOpenedAttachments } from "./attachment-open";
import { composer } from "./composer";
import { heldSend } from "./held-send";
import { stopInvitations } from "./invitations";
import { codeHandoff } from "./code-handoff";
import { newslettersArchived } from "./newsletters-archived";
import { clearRemoteConsent } from "./remote-consent";
import { storageJob } from "./storage-job";

/**
 * Plan 379 §1 (Neon 5): what's open of one mailbox, put away before the other opens. A send under way or held for its
 * Undo stays (the reason is said); the open draft is saved first, and if it can't be, the composer comes back with why.
 * Then nothing of this mailbox is left to show in the next: no snack or Undo, no menu, no consent for its messages, no
 * copy of an attachment it opened, no Ask conversation (plan 380).
 */
export async function putAwayForSwitch(): Promise<string | null> {
  if (heldSend.current() || composer.busy()) return t("mobile.mailbox.sendingFirst");
  if (composer.attaching()) return t("mobile.mailbox.filesFirst");
  if (composer.writing()) return t("mobile.mailbox.writingFirst");
  // plan 383 (Neon's review, 7): freeing up space finishes in the mailbox it started in
  if (storageJob.get().removing) return t("mobile.mailbox.storageFirst");
  if (!(await composer.putAway())) return t("mobile.mailbox.draftFirst");
  // plan 382: a snippet or signature still saving is saved first, then forgotten (the other mailbox lists its own); one
  // refused is fixed or discarded first (the switch asks which: Astra's review, 6)
  if (!(await putAwayWriting())) return t(stuckWriting() ? "mobile.mailbox.listsUnsaved" : "mobile.mailbox.listsFirst");
  snack.clear();
  menuSheet.clear();
  clearRemoteConsent();
  newslettersArchived.clear();
  clearOpenedAttachments();
  codeHandoff.clear();
  clearAsk();
  // plan 467: its invitations, and nothing said of an answer that settles after
  stopInvitations();
  return null;
}
