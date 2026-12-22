import type { ItemSeen } from "@terno/core";
import { t } from "@terno/i18n";
import type { DatedRef, TodayTask } from "@terno/client/dated";
import { SAID, shortened, taskSaid, waitingSaid } from "@terno/client/dated";
import { datedAct, promiseAct, waitingAct, type UndoRun } from "@terno/client/today-actions";
import type { LeftRows } from "~/lib/actions";
import { muteOfferAction } from "~/lib/dated-mutes";
import { registerUndo, snack, type SnackAction, type Undo } from "~/lib/snack";
import { client } from "~/rpc/connection";

/** The words (tasks, their days, Later's window) moved to @terno/client (plan 375), so the phone says them alike; the acts stay here. */
export * from "@terno/client/dated";

/**
 * Done, Remove and Later (plan 204 §5, after the panel; the acts themselves @terno/client's, plan 375), each with Undo that puts the exact item back, as follow-ups'
 * act. Today reloads on the backend's `todayChanged`. `left`: the Today row it took out of the list (after the second
 * panel round), which its Undo puts back selected, and a failure brings back. `others`: its mail's other questions the row
 * shows (plan 537).
 */
export async function actOnDated(item: Pick<DatedRef, "id" | "revision"> & { text?: string | null }, action: "done" | "dismiss" | "later", until?: number, left?: LeftRows, others?: readonly ItemSeen[]): Promise<Acted> {
  // its words now, before the act's reload replaces them
  const text = item.text;
  try {
    const run = await datedAct(client, item, action, until, others);
    // plan 210 (iteration 4, the owner; iteration 5 narrows it): after Remove, once, the snack offers to hide that kind from that sender
    const offer = action === "dismiss" ? await muteOfferAction(item.id) : undefined;
    return { undo: said(action, text, run, "dated.undo", left, offer) };
  } catch (error) {
    left?.failed();
    snack.error((error as { message?: string }).message ?? t("dated.actFailed"));
    return false;
  }
}

/** Plan 215: Done, Later and (plan 216) Remove on a conversation waiting on you, with an Undo that puts it back exactly (or says it changed). */
async function actOnWaiting(task: Extract<TodayTask, { kind: "waiting" }>, action: "done" | "dismiss" | "later", at?: number, left?: LeftRows): Promise<Acted> {
  try {
    const run = await waitingAct(client, task, action, at);
    const undo = registerUndo(() => (left ? left.undo(run) : run()));
    snack.success(waitingSaid(action, task.name, at), { action: { label: t("common.undo"), name: t("common.undo"), undo } });
    return { undo };
  } catch (error) {
    left?.failed();
    snack.error((error as { message?: string }).message ?? t("dated.actFailed"));
    return false;
  }
}

/** The same three on a Today row's task: a promise through follow-ups' act (its revision, its Undo), in Today's words. */
export async function actOnTask(task: TodayTask, action: "done" | "dismiss" | "later", at?: number, left?: LeftRows): Promise<Acted> {
  if (task.kind === "dated") return actOnDated({ ...task.item, text: task.text }, action, at, left, task.with);
  // plan 215: a conversation waiting on you, its own act (plan 216: Remove too, off What matters only)
  if (task.kind === "waiting") return actOnWaiting(task, action, at, left);
  try {
    return { undo: said(action, task.text, await promiseAct(client, task, action, at), "followup.undo", left) };
  } catch (error) {
    left?.failed();
    snack.error((error as { message?: string }).message ?? t("followup.actFailed"));
    return false;
  }
}

/** The snack, naming the task, with Undo when there's one (the row it took out back with it). */
function said(action: "done" | "dismiss" | "later", text: string | null | undefined, run: UndoRun | null, name: "dated.undo" | "followup.undo", left?: LeftRows, secondary?: SnackAction): Undo | null {
  const undo = run && registerUndo(() => (left ? left.undo(run) : run()));
  const undoing = undo ? { action: { label: t("common.undo"), name: t(name), undo } } : {};
  // plan 210 (iteration 4): with Mute's offer beside Undo the first line has little room, so it says what happened and
  // the task's words go under it
  const words = text?.trim();
  // (iteration 5) the narrow offer names a kind and a sender, so the line before it is one word: "Removed"
  if (secondary) snack.success(t(action === "dismiss" ? "dated.snack.removedOffer" : SAID[action]), { ...undoing, secondary, ...(words ? { description: shortened(words) } : {}) });
  else snack.success(taskSaid(action, text), undoing);
  return undo;
}

/**
 * What an act on an item comes to: false when it failed (the snack said why), else its Undo, the snack's and z's own
 * (null when there's none). Plan 355 (iteration 5): a struck row's tick unticks with it.
 */
export type Acted = false | { undo: Undo | null };
