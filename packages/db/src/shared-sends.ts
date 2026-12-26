import type { ReplyContext } from "@terno/core/rpc";
import type { SendCancelRow, SendReportRow, SendThreading, SharedSendRow } from "@terno/store";
import { detachedReply, SEND_REASON_CHARS } from "@terno/store";
import { RpcError } from "@terno/core/rpc";
import { L } from "@terno/i18n";
import type { Db } from "./sqlite";

/** Plan 371: other devices' shared sends held here (`shared_sends`) and this device's claims (`send_reports`), v94. */

interface SharedRow {
  send_id: string;
  acct: string;
  account_id: number;
  revision: number;
  send_at: number;
  record_json: string;
  updated_at: number;
}

const toShared = (r: SharedRow): SharedSendRow => ({ sendId: r.send_id, acct: r.acct, accountId: r.account_id, revision: r.revision, sendAt: r.send_at, recordJson: r.record_json, updatedAt: r.updated_at });

export function listSharedSends(db: Db): SharedSendRow[] {
  return db.all<SharedRow>("SELECT * FROM shared_sends ORDER BY send_at, send_id").map(toShared);
}

export function getSharedSend(db: Db, sendId: string): SharedSendRow | null {
  const r = db.get<SharedRow>("SELECT * FROM shared_sends WHERE send_id = ?", sendId);
  return r ? toShared(r) : null;
}

/** another device's send, or a newer revision of it; an account not here, or an older revision, writes nothing */
export function putSharedSend(db: Db, row: Omit<SharedSendRow, "updatedAt">, now: number): boolean {
  return db.tx(() => {
    if (!db.get("SELECT 1 AS x FROM accounts WHERE id = ?", row.accountId)) return false;
    const had = db.get<{ revision: number }>("SELECT revision FROM shared_sends WHERE send_id = ?", row.sendId);
    if (had && had.revision >= row.revision) return false;
    db.run("INSERT OR REPLACE INTO shared_sends (send_id, acct, account_id, revision, send_at, record_json, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)", row.sendId, row.acct, row.accountId, row.revision, row.sendAt, row.recordJson, now);
    return true;
  });
}

export function deleteSharedSend(db: Db, sendId: string): boolean {
  return db.run("DELETE FROM shared_sends WHERE send_id = ?", sendId).changes > 0;
}

interface ReportRow {
  send_id: string;
  acct: string;
  account_id: number;
  revision: number;
  attempt: string;
  op_id: string | null;
  outcome: string | null;
  detail: string | null;
  at: number;
}

const toReport = (r: ReportRow): SendReportRow => ({ sendId: r.send_id, acct: r.acct, accountId: r.account_id, revision: r.revision, attempt: r.attempt, opId: r.op_id, outcome: r.outcome, detail: r.detail, at: r.at });

export function listSendReports(db: Db): SendReportRow[] {
  return db.all<ReportRow>("SELECT * FROM send_reports ORDER BY at, send_id").map(toReport);
}

export function getSendReport(db: Db, sendId: string): SendReportRow | null {
  const r = db.get<ReportRow>("SELECT * FROM send_reports WHERE send_id = ?", sendId);
  return r ? toReport(r) : null;
}

export function sendReportByOp(db: Db, opId: string): SendReportRow | null {
  const r = db.get<ReportRow>("SELECT * FROM send_reports WHERE op_id = ?", opId);
  return r ? toReport(r) : null;
}

/** a claim kept before it's asked; one whose send is queued, or whose report still waits, keeps its own attempt */
export function beginSendReport(db: Db, r: { sendId: string; acct: string; accountId: number; revision: number; attempt: string; at: number }): SendReportRow {
  return db.tx(() => {
    const had = db.get<ReportRow>("SELECT * FROM send_reports WHERE send_id = ?", r.sendId);
    if (had && (had.op_id || had.outcome !== null)) return toReport(had);
    db.run("INSERT OR REPLACE INTO send_reports (send_id, acct, account_id, revision, attempt, op_id, outcome, detail, at) VALUES (?, ?, ?, ?, ?, NULL, NULL, NULL, ?)", r.sendId, r.acct, r.accountId, r.revision, r.attempt, r.at);
    return toReport(db.get<ReportRow>("SELECT * FROM send_reports WHERE send_id = ?", r.sendId)!);
  });
}

export function settleSendReport(db: Db, sendId: string, outcome: "sent" | "givenBack", detail: string | null): boolean {
  return db.run("UPDATE send_reports SET outcome = ?, detail = ? WHERE send_id = ? AND outcome IS NULL AND op_id IS NULL", outcome, detail, sendId).changes > 0;
}

/** Astra's review 9: the claim of the send this op is, settled in the transaction that ends the op */
export function settleOpReport(db: Db, opId: string, outcome: "sent" | "givenBack", detail: string | null): void {
  db.run("UPDATE send_reports SET outcome = ?, detail = ? WHERE op_id = ? AND outcome IS NULL", outcome, detail === null ? null : detail.slice(0, SEND_REASON_CHARS), opId);
}

export function listSendCancels(db: Db): SendCancelRow[] {
  return db.all<{ send_id: string; acct: string }>("SELECT send_id, acct FROM send_cancels ORDER BY send_id").map((r) => ({ sendId: r.send_id, acct: r.acct }));
}

export function deleteSendCancel(db: Db, sendId: string): boolean {
  return db.run("DELETE FROM send_cancels WHERE send_id = ?", sendId).changes > 0;
}

export function deleteSendReport(db: Db, sendId: string): boolean {
  return db.run("DELETE FROM send_reports WHERE send_id = ?", sendId).changes > 0;
}

/**
 * queueSend's fence for a shared send (in its transaction): this device's claim is kept and nothing is queued under it
 * yet, nor was it given back; another device's send is still held here at that revision. STALE "unscheduled" otherwise.
 */
export function assertSharedOpen(db: Db, shared: { sendId: string; revision?: number }): void {
  const report = db.get<{ op_id: string | null; outcome: string | null }>("SELECT op_id, outcome FROM send_reports WHERE send_id = ?", shared.sendId);
  const held = shared.revision === undefined || db.get<{ revision: number }>("SELECT revision FROM shared_sends WHERE send_id = ?", shared.sendId)?.revision === shared.revision;
  if (!report || report.op_id || report.outcome !== null || !held) throw new RpcError("STALE", L("errors.draftGone"), { reason: "unscheduled" });
}

/** …and its link: the claim names the op it queued; another device's send is no longer one to send here */
export function linkSharedSend(db: Db, shared: { sendId: string; revision?: number }, opId: string): void {
  db.run("UPDATE send_reports SET op_id = ? WHERE send_id = ?", opId, shared.sendId);
  if (shared.revision !== undefined) db.run("DELETE FROM shared_sends WHERE send_id = ?", shared.sendId);
}

interface DraftThreading {
  revision: number;
  reply_context_json: string | null;
  in_reply_to_message_id: number | null;
  mode: string;
  subject: string;
}

/**
 * A reply's In-Reply-To, References and provider thread, from its source message as stored here, and the local thread
 * it answers (the reply signal) and the message it answers (`answered`, plan 392); none for a new message or a forward.
 * Refuses as queueSend does when the reply's source is gone or no longer the draft's (errors.replySourceGone).
 */
export function replyThreading(db: Db, p: { accountId: number; subject: string; inReplyToMessageId?: number; draftRevision?: number }, draft: DraftThreading | undefined): SendThreading & { replyThreadId: number | null; answered: number | null } {
  const context = draft?.reply_context_json ? (JSON.parse(draft.reply_context_json) as ReplyContext) : null;
  if (context && (p.draftRevision === undefined || p.subject !== draft?.subject || draft?.in_reply_to_message_id !== context.sourceId || p.inReplyToMessageId !== context.sourceId || (draft.mode !== "reply" && draft.mode !== "replyAll"))) throw new RpcError("BAD_REQUEST", L("errors.replySourceGone"));
  const none = { inReplyTo: null, references: [], providerThreadId: null, replyThreadId: null, answered: null };
  if (!p.inReplyToMessageId || draft?.mode === "forward") return none;
  const original = db.get<{ rfc_message_id: string | null; references_json: string; thread_id: number; account_id: number }>("SELECT rfc_message_id, references_json, thread_id, account_id FROM messages WHERE id = ?", p.inReplyToMessageId);
  if (!original || (context && original.account_id !== context.sourceAccountId)) throw new RpcError("BAD_REQUEST", L("errors.replySourceGone"));
  // plan 392: a reply answers its source even when a new subject sends it apart from the thread
  if (context && detachedReply(p.subject, context)) return { ...none, answered: p.inReplyToMessageId };
  return {
    answered: p.inReplyToMessageId,
    inReplyTo: original.rfc_message_id,
    references: [...(JSON.parse(original.references_json) as string[]), ...(original.rfc_message_id ? [original.rfc_message_id] : [])],
    replyThreadId: original.thread_id,
    providerThreadId: original.account_id === p.accountId ? (db.get<{ provider_thread_id: string | null }>("SELECT provider_thread_id FROM threads WHERE id = ?", original.thread_id)?.provider_thread_id ?? null) : null,
  };
}

export function draftThreading(db: Db, draftId: number | undefined): DraftThreading | undefined {
  return draftId === undefined ? undefined : db.get<DraftThreading>("SELECT revision, reply_context_json, in_reply_to_message_id, mode, subject FROM drafts WHERE id = ?", draftId);
}
