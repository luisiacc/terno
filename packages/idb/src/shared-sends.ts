import type { ReplyContext } from "@terno/core/rpc";
import { RpcError } from "@terno/core/rpc";
import { L } from "@terno/i18n";
import { detachedReply, SEND_REASON_CHARS, type SendCancelRow, type SendReportRow, type SendThreading, type SharedSendRow } from "@terno/store";
import { T, type Ctx, type R } from "./mail";

/** Plan 371: like SQL's `shared_sends` and `send_reports` (packages/db/src/shared-sends.ts). */

const toShared = (r: R): SharedSendRow => ({ sendId: r.send_id, acct: r.acct ?? "", accountId: r.account_id, revision: r.revision, sendAt: r.send_at, recordJson: r.record_json, updatedAt: r.updated_at });

export function listSharedSends(c: Ctx): SharedSendRow[] {
  return [...T(c, "shared_sends").all()].map(toShared).sort((a, b) => a.sendAt - b.sendAt || (a.sendId < b.sendId ? -1 : a.sendId > b.sendId ? 1 : 0));
}

export function getSharedSend(c: Ctx, sendId: string): SharedSendRow | null {
  const r = T(c, "shared_sends").get(sendId);
  return r ? toShared(r) : null;
}

export function putSharedSend(c: Ctx, row: Omit<SharedSendRow, "updatedAt">, now: number): boolean {
  if (!T(c, "accounts").get(row.accountId)) return false;
  const had = T(c, "shared_sends").get(row.sendId);
  if (had && had.revision >= row.revision) return false;
  T(c, "shared_sends").put({ send_id: row.sendId, acct: row.acct, account_id: row.accountId, revision: row.revision, send_at: row.sendAt, record_json: row.recordJson, updated_at: now });
  return true;
}

export function deleteSharedSend(c: Ctx, sendId: string): boolean {
  return T(c, "shared_sends").delete(sendId) !== undefined;
}

const toReport = (r: R): SendReportRow => ({ sendId: r.send_id, acct: r.acct ?? "", accountId: r.account_id, revision: r.revision, attempt: r.attempt, opId: r.op_id ?? null, outcome: r.outcome ?? null, detail: r.detail ?? null, at: r.at });

export function listSendReports(c: Ctx): SendReportRow[] {
  return [...T(c, "send_reports").all()].map(toReport).sort((a, b) => a.at - b.at || (a.sendId < b.sendId ? -1 : a.sendId > b.sendId ? 1 : 0));
}

export function getSendReport(c: Ctx, sendId: string): SendReportRow | null {
  const r = T(c, "send_reports").get(sendId);
  return r ? toReport(r) : null;
}

export function sendReportByOp(c: Ctx, opId: string): SendReportRow | null {
  const r = T(c, "send_reports").by("op", opId)[0];
  return r ? toReport(r) : null;
}

export function beginSendReport(c: Ctx, r: { sendId: string; acct: string; accountId: number; revision: number; attempt: string; at: number }): SendReportRow {
  const table = T(c, "send_reports");
  const had = table.get(r.sendId);
  if (had && (had.op_id || (had.outcome ?? null) !== null)) return toReport(had);
  return toReport(table.put({ send_id: r.sendId, acct: r.acct, account_id: r.accountId, revision: r.revision, attempt: r.attempt, op_id: null, outcome: null, detail: null, at: r.at }));
}

export function settleSendReport(c: Ctx, sendId: string, outcome: "sent" | "givenBack", detail: string | null): boolean {
  const table = T(c, "send_reports");
  const r = table.get(sendId);
  if (!r || r.op_id || (r.outcome ?? null) !== null) return false;
  table.update(r, { outcome, detail });
  return true;
}

/** as SQL's `settleOpReport` (Astra's review 9) */
export function settleOpReport(c: Ctx, opId: string, outcome: "sent" | "givenBack", detail: string | null): void {
  const table = T(c, "send_reports");
  const r = table.by("op", opId)[0];
  if (r && (r.outcome ?? null) === null) table.update(r, { outcome, detail: detail === null ? null : detail.slice(0, SEND_REASON_CHARS) });
}

export function listSendCancels(c: Ctx): SendCancelRow[] {
  return [...T(c, "send_cancels").all()].map((r) => ({ sendId: r.send_id as string, acct: r.acct as string })).sort((a, b) => (a.sendId < b.sendId ? -1 : a.sendId > b.sendId ? 1 : 0));
}

export function deleteSendCancel(c: Ctx, sendId: string): boolean {
  return T(c, "send_cancels").delete(sendId) !== undefined;
}

export function deleteSendReport(c: Ctx, sendId: string): boolean {
  return T(c, "send_reports").delete(sendId) !== undefined;
}

/** queueSend's fence for a shared send, as SQL's `assertSharedOpen` */
export function assertSharedOpen(c: Ctx, shared: { sendId: string; revision?: number }): void {
  const report = T(c, "send_reports").get(shared.sendId);
  const held = shared.revision === undefined || T(c, "shared_sends").get(shared.sendId)?.revision === shared.revision;
  if (!report || report.op_id || (report.outcome ?? null) !== null || !held) throw new RpcError("STALE", L("errors.draftGone"), { reason: "unscheduled" });
}

export function linkSharedSend(c: Ctx, shared: { sendId: string; revision?: number }, opId: string): void {
  const table = T(c, "send_reports");
  const r = table.get(shared.sendId);
  if (r) table.update(r, { op_id: opId });
  if (shared.revision !== undefined) T(c, "shared_sends").delete(shared.sendId);
}

/** as SQL's `replyThreading` */
export function replyThreading(c: Ctx, p: { accountId: number; subject: string; inReplyToMessageId?: number; draftRevision?: number }, draft: R | undefined): SendThreading & { replyThreadId: number | null; answered: number | null } {
  const context = draft?.reply_context_json ? (JSON.parse(draft.reply_context_json) as ReplyContext) : null;
  if (context && (p.draftRevision === undefined || p.subject !== draft?.subject || draft?.in_reply_to_message_id !== context.sourceId || p.inReplyToMessageId !== context.sourceId || (draft.mode !== "reply" && draft.mode !== "replyAll"))) throw new RpcError("BAD_REQUEST", L("errors.replySourceGone"));
  const none = { inReplyTo: null, references: [], providerThreadId: null, replyThreadId: null, answered: null };
  if (!p.inReplyToMessageId || draft?.mode === "forward") return none;
  const original = T(c, "messages").get(p.inReplyToMessageId);
  if (!original || (context && original.account_id !== context.sourceAccountId)) throw new RpcError("BAD_REQUEST", L("errors.replySourceGone"));
  // plan 392: a reply answers its source even when a new subject sends it apart from the thread
  if (context && detachedReply(p.subject, context)) return { ...none, answered: p.inReplyToMessageId };
  return {
    answered: p.inReplyToMessageId,
    inReplyTo: original.rfc_message_id,
    references: [...(JSON.parse(original.references_json) as string[]), ...(original.rfc_message_id ? [original.rfc_message_id] : [])],
    replyThreadId: original.thread_id,
    providerThreadId: original.account_id === p.accountId ? (T(c, "threads").get(original.thread_id)?.provider_thread_id ?? null) : null,
  };
}
