import { taskSaid, waitingSaid, type TodayTask } from "@terno/client/dated";
import { taskAct, type TaskAction } from "@terno/client/today-actions";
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
