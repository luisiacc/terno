import { taskOf, taskSaid, waitingSaid, type TodayTask } from "@terno/client/dated";
import { followupAct, taskAct, type TaskAction } from "@terno/client/today-actions";
import type { FollowupRow, PersonItem } from "@terno/core";
import type { RpcLike } from "@terno/client/rpc";
import { t } from "@terno/i18n";
import { snack } from "../ui/snack-store";

/**
 * Done, Remove and Later on a What matters row, as the phone says them: the act is the shared one (@terno/client,
 * the desktop's too), the snack the phone's, naming the task, with its Undo. False when it failed (the snack said why).
 */
export async function actOnTask(client: RpcLike, task: TodayTask, action: TaskAction, at?: number): Promise<boolean> {
  try {
    const undo = await taskAct(client, task, action, at);
    snack.show(task.kind === "waiting" ? waitingSaid(action, task.name, at) : taskSaid(action, task.text), undo);
    return true;
  } catch (error) {
    snack.error(error instanceof Error && error.message ? error.message : t(task.kind === "promise" ? "followup.actFailed" : "dated.actFailed"));
    return false;
  }
}

/**
 * Done, Remove and Later on an item of a person's page (Astra's step 5 review, 5): a reply owed to you through its
 * follow-up, the rest as What matters acts on them. False when it failed or there's nothing to act on.
 */
export async function actOnPersonItem(client: RpcLike, item: PersonItem, action: TaskAction, at?: number): Promise<boolean> {
  if (item.kind === "today") {
    const task = taskOf(item.item.why, Date.now(), item.item.thread);
    // (a waiting conversation's snack names it by its subject: on their page, who it's with goes without saying)
    return task ? actOnTask(client, task.kind === "waiting" ? { ...task, name: item.item.thread.subject?.trim() || task.name } : task, action, at) : false;
  }
  return actOnFollowup(client, item.row, action, at);
}

/**
 * Done, Remove and Later on a follow-up (a person's page, the reader's rows: plan 380 §7), the act the desktop's, with
 * its words and Undo in the phone's snack. False when it failed (the snack said why).
 */
export async function actOnFollowup(client: RpcLike, row: FollowupRow, action: TaskAction, at?: number): Promise<boolean> {
  try {
    const { undo, said } = await followupAct(client, row, action, at);
    snack.show(said, undo);
    return true;
  } catch (error) {
    snack.error(error instanceof Error && error.message ? error.message : t("followup.actFailed"));
    return false;
  }
}
