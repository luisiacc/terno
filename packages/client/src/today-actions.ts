import type { DigestItem, RemindPreset } from "@terno/core";
import { laterChoices, type DatedRef, type TodayTask } from "./dated";
import type { RpcLike } from "./rpc";

/**
 * Plan 375 (Neon's review, 8): Done, Remove and Later on a What matters row, as every host sends them: a dated item, a
 * promise of yours (with the reply's other promises it shows) and a conversation waiting on you each through its own act,
 * at the revision drawn. Each returns its Undo's run, or null when there's none. What the host says about it (the snack,
 * its words, an offer beside it) is the host's.
 */

export type TaskAction = "done" | "dismiss" | "later";
export type UndoRun = () => Promise<void>;

export async function datedAct(rpc: RpcLike, item: Pick<DatedRef, "id" | "revision">, action: TaskAction, until?: number): Promise<UndoRun | null> {
  const { undoId } = await rpc.call("dated.act", { id: item.id, revision: item.revision, action, ...(until !== undefined ? { until } : {}) });
  return undoId === null ? null : () => rpc.call("dated.undo", { undoId }).then(() => undefined);
}

export async function promiseAct(rpc: RpcLike, task: Extract<TodayTask, { kind: "promise" }>, action: TaskAction, at?: number): Promise<UndoRun | null> {
  const { undoId } = await rpc.call("followups.act", { id: task.id, revision: task.revision, action, ...(at !== undefined ? { dueAt: at } : {}), ...(task.with ? { with: task.with } : {}) });
  return undoId === null ? null : () => rpc.call("followups.undo", { undoId }).then(() => undefined);
}

/** Plan 215: Done, Later and (plan 216) Remove, off What matters only, on a conversation waiting on you. */
export async function waitingAct(rpc: RpcLike, task: Extract<TodayTask, { kind: "waiting" }>, action: TaskAction, at?: number): Promise<UndoRun> {
  const { undoId } = await rpc.call("today.waitingAct", { threadId: task.threadId, since: task.since, message: task.message, rev: task.rev, action: action === "dismiss" ? "remove" : action, ...(at !== undefined ? { until: at } : {}) });
  return () => rpc.call("today.waitingUndo", { undoId }).then(() => undefined);
}

export function taskAct(rpc: RpcLike, task: TodayTask, action: TaskAction, at?: number): Promise<UndoRun | null> {
  if (task.kind === "dated") return datedAct(rpc, task.item, action, at);
  if (task.kind === "waiting") return waitingAct(rpc, task, action, at);
  return promiseAct(rpc, task, action, at);
}

/**
 * What a row's menu holds, in order, on every host (Astra's review, 10): Open, Done, Later's choices (when it has any) and
 * Remove. The host draws it in its own manner (iOS's menu, Android's sheet, the desktop's right-click) and names each.
 */
export type TaskMenuItem = { id: "open" } | { id: "done" } | { id: "later"; choices: RemindPreset[] } | { id: "remove" };

export function taskMenu(task: TodayTask | null | undefined, now: number): TaskMenuItem[] {
  if (!task) return [{ id: "open" }];
  const choices = laterChoices(task, now);
  return [{ id: "open" }, { id: "done" }, ...(choices.length ? [{ id: "later" as const, choices }] : []), { id: "remove" }];
}

/**
 * Plan 145: the newsletters' Archive all, of the rows shown unread (the backend takes only what's still unread in the
 * Inbox: one read meanwhile stays), with the threads' Undo.
 */
export async function archiveNewsletters(rpc: RpcLike, items: readonly DigestItem[]): Promise<{ archived: number; undo: UndoRun | null }> {
  const r = await rpc.call("today.digestArchive", { items: items.map((i) => ({ threadId: i.threadId, lastDate: i.lastDate, messageCount: i.messageCount, ...(i.fromEmail ? { fromEmail: i.fromEmail } : {}) })) });
  const undoId = r.undoId;
  return { archived: r.archived, undo: undoId === null ? null : () => rpc.call("threads.undo", { undoId }).then(() => undefined) };
}

/** Plan 166: "Not a newsletter", with an Undo that lets back in only the entries this added (by their ids). */
export async function notNewsletter(rpc: RpcLike, senders: { email: string; name: string }[]): Promise<UndoRun | null> {
  const { added } = await rpc.call("today.notNewsletter", { senders });
  if (!added.length) return null;
  return async () => {
    for (const e of added) await rpc.call("today.newsletterAgain", { email: e.email, id: e.id });
  };
}
