import type { DigestItem, FollowupRow, ItemSeen, NotNewsletter, RemindPreset } from "@terno/core";
import { t } from "@terno/i18n";
import { laterChoices, taskSaid, type DatedRef, type TodayTask } from "./dated";
import type { RpcLike } from "./rpc";
import { reminderDated } from "./when";

/**
 * Plan 375 (Neon's review, 8): Done, Remove and Later on a What matters row, as every host sends them: a dated item, a
 * promise of yours (with the reply's other promises it shows) and a conversation waiting on you each through its own act,
 * at the revision drawn. Each returns its Undo's run, or null when there's none. What the host says about it (the snack,
 * its words, an offer beside it) is the host's.
 */

export type TaskAction = "done" | "dismiss" | "later";
export type UndoRun = () => Promise<void>;

/** `others`: its mail's other questions its row shows (plan 537), acted on with it. */
export async function datedAct(rpc: RpcLike, item: Pick<DatedRef, "id" | "revision">, action: TaskAction, until?: number, others: readonly ItemSeen[] = []): Promise<UndoRun | null> {
  const { undoId } = await rpc.call("dated.act", { id: item.id, revision: item.revision, action, ...(until !== undefined ? { until } : {}), ...(others.length ? { with: others.map((o) => ({ source: "dated" as const, id: o.id, revision: o.revision })) } : {}) });
  return undoId === null ? null : () => rpc.call("dated.undo", { undoId }).then(() => undefined);
}

/**
 * Plan 142: Done, Remove or Later on a follow-up row (a reply owed to you, a promise of theirs), with its Undo and the words
 * its snack says, the desktop's and the phone's.
 */
export async function followupAct(rpc: RpcLike, row: FollowupRow, action: TaskAction, dueAt?: number): Promise<{ undo: UndoRun | null; said: string }> {
  const { undoId } = await rpc.call("followups.act", { id: row.id, revision: row.revision, action, ...(dueAt !== undefined ? { dueAt } : {}) });
  return { undo: undoId === null ? null : () => rpc.call("followups.undo", { undoId }).then(() => undefined), said: followupSaid(row, action, dueAt) };
}

/** What a follow-up's act says: a promise by its words; else done, not a promise (theirs) or dismissed, or when it's back */
export function followupSaid(row: Pick<FollowupRow, "kind" | "text" | "dueAt">, action: TaskAction, dueAt?: number): string {
  if (row.kind === "promise") return taskSaid(action, row.text);
  if (action === "done") return t("followup.snack.done");
  if (action === "dismiss") return t(row.kind === "theirs" ? "followup.snack.notAPromise" : "followup.snack.dismissed");
  return t("followup.snack.later", { date: reminderDated(dueAt ?? row.dueAt) });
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
  if (task.kind === "dated") return datedAct(rpc, task.item, action, at, task.with);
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

/**
 * Plan 466: one newsletter archived from its page (a swipe, its menu): the conversation's Archive, as the Inbox's, not plan
 * 145's checks for Archive all (a person picking one row means it, read or starred), with the threads' Undo.
 */
export async function archiveNewsletter(rpc: RpcLike, threadId: number): Promise<UndoRun | null> {
  const { undoId } = await rpc.call("threads.act", { threadIds: [threadId], action: "archive" });
  return undoId === null ? null : () => rpc.call("threads.undo", { undoId }).then(() => undefined);
}

/**
 * Plan 466, by plan 312's rule: a newsletter archived from its page stays off it while it's out of the Inbox (the truth, so
 * an Undo anywhere, or an act that failed, brings it back); one archived elsewhere stays, muted (plan 145).
 */
export const newsletterShown = (threadId: number, inInbox: ReadonlySet<number>, archivedHere: ReadonlySet<number>): boolean => !archivedHere.has(threadId) || inInbox.has(threadId);

/**
 * Plan 419: "Not a newsletter" for conversations (the phone's Newsletters pill, the desktop's, plan 576): the backend names
 * the sender it classified each by, never the row's last sender (`emails`: every one added), and the Undo is plan 166's.
 * Null when every sender was listed already.
 */
export async function notNewsletterThreads(rpc: RpcLike, threadIds: number[]): Promise<{ sender: string; emails: string[]; undo: UndoRun } | null> {
  const r = await rpc.call("today.notNewsletterThreads", { threadIds });
  if (!r.added.length) return null;
  return { sender: r.added[0]!.name || r.added[0]!.email, emails: r.added.map((e) => e.email), undo: listUndo(rpc, r) };
}

/**
 * Plan 166's Undo in one unit: off come only the entries this added (by their ids), and back what the cap dropped to make
 * room for them (Astra's review of plan 419, 5), as the desktop's digest does.
 */
const listUndo = (rpc: RpcLike, r: { added: NotNewsletter[]; evicted: NotNewsletter[] }): UndoRun => async () => {
  await rpc.call("today.notNewslettersUndo", { remove: r.added.map((e) => ({ email: e.email, id: e.id })), restore: r.evicted });
};

/** Plan 166: "Not a newsletter", with an Undo that lets back in only the entries this added (by their ids). */
export async function notNewsletter(rpc: RpcLike, senders: { email: string; name: string }[]): Promise<UndoRun | null> {
  const r = await rpc.call("today.notNewsletter", { senders });
  return r.added.length ? listUndo(rpc, r) : null;
}
