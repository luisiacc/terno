import { taskSaid, waitingSaid, type TodayTask } from "@terno/client/dated";
import { t } from "@terno/i18n";
import { client } from "../rpc";
import { snack } from "../ui/snack";

export type TaskAction = "done" | "dismiss" | "later";

/**
 * Done, Remove and Later on a What matters row (the desktop's `actOnTask`, plan 375): a dated item, a promise of yours, or
 * a conversation waiting on you, each through its own act, with a snack naming it and an Undo that puts it back exactly.
 * False when it failed (the snack said why).
 */
export async function actOnTask(task: TodayTask, action: TaskAction, at?: number): Promise<boolean> {
  try {
    if (task.kind === "dated") {
      const { undoId } = await client.call("dated.act", { id: task.item.id, revision: task.item.revision, action, ...(at !== undefined ? { until: at } : {}) });
      snack.show(taskSaid(action, task.text), undoId === null ? undefined : () => client.call("dated.undo", { undoId }));
    } else if (task.kind === "promise") {
      const { undoId } = await client.call("followups.act", { id: task.id, revision: task.revision, action, ...(at !== undefined ? { dueAt: at } : {}), ...(task.with ? { with: task.with } : {}) });
      snack.show(taskSaid(action, task.text), undoId === null ? undefined : () => client.call("followups.undo", { undoId }));
    } else {
      const { undoId } = await client.call("today.waitingAct", { threadId: task.threadId, since: task.since, message: task.message, rev: task.rev, action: action === "dismiss" ? "remove" : action, ...(at !== undefined ? { until: at } : {}) });
      snack.show(waitingSaid(action, task.name, at), () => client.call("today.waitingUndo", { undoId }));
    }
    return true;
  } catch (error) {
    snack.error(error instanceof Error && error.message ? error.message : t(task.kind === "promise" ? "followup.actFailed" : "dated.actFailed"));
    return false;
  }
}
