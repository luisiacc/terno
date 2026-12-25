import { RpcError } from "@terno/core/rpc";
import { L } from "@terno/i18n";
import { sameSender, addressKey } from "@terno/core";
import { addVerifiedSenders, sameSchedule, senderOf } from "@terno/store";
import type { ScheduledPut, ScheduledReplies, ScheduledReply, ScheduledRow, ScheduledSend, ScheduledShareRow } from "@terno/store";
import { own } from "./followups";
import { getAccount, listAccounts, T, type Ctx, type R } from "./mail";

/** Plan 94: drafts scheduled to send, like SQL's `scheduled_sends` (packages/db/src/scheduled.ts). */

const toRow = (r: R): ScheduledRow => ({
  draftId: r.draft_id, sendAt: r.send_at, setAt: r.set_at, paramsJson: r.params_json, error: r.error ?? null, retryAt: r.retry_at ?? null,
  syncId: r.sync_id ?? null, syncRev: r.sync_rev ?? null, messageId: r.message_id ?? null, syncAcct: r.sync_acct ?? null, mintedAt: r.minted_at ?? null, pubRev: r.pub_rev ?? null, cancelAt: r.cancel_at ?? null, unlessAfter: r.unless_after ?? null, unlessId: r.unless_id ?? null,
});
const NOT_SHARED = { sync_id: null, sync_rev: null, message_id: null, sync_acct: null, minted_at: null, pub_rev: null, cancel_at: null };

export function listScheduled(c: Ctx): ScheduledSend[] {
  const drafts = T(c, "drafts");
  const out: ScheduledSend[] = [];
  for (const s of T(c, "scheduled_sends").all()) {
    const d = drafts.get(s.draft_id);
    if (!d) continue;
    out.push({ draftId: s.draft_id, sendAt: s.send_at, setAt: s.set_at, accountId: d.account_id, threadId: d.thread_id ?? null, mode: d.mode, to: JSON.parse(d.to_json || "[]") as unknown[], subject: d.subject, error: s.error ?? null, retryAt: s.retry_at ?? null, syncId: s.sync_id ?? null, cancelAt: s.cancel_at ?? null, unlessAfter: s.unless_after ?? null, syncRev: s.sync_rev ?? null, pubRev: s.pub_rev ?? null });
  }
  return out.sort((a, b) => a.sendAt - b.sendAt || a.draftId - b.draftId);
}

export function getScheduled(c: Ctx, draftId: number): ScheduledRow | null {
  const r = T(c, "scheduled_sends").get(draftId);
  return r ? toRow(r) : null;
}

/**
 * Scheduled again, a shared send keeps what it's shared as and its revision rises (plan 371): published again (Astra's
 * review 7). Plan 435: as SQL's, `unlessReply` keeps its conversation's newest date as the line a reply must pass.
 */
export function putScheduled(c: Ctx, row: ScheduledPut, cap: { count: number; bytes: number }): "ok" | "full" | "stale" {
  const draft = T(c, "drafts").get(row.draftId);
  if (!draft || (draft.generation ?? "") !== row.generation || draft.revision !== row.revision || (row.accountId !== undefined && draft.account_id !== row.accountId) || !sameSender(draft.send_as, row.sendAs)) return "stale";
  if (row.sendAs) {
    const account = getAccount(c, draft.account_id);
    if (!account) return "stale";
    senderOf(account, row.sendAs);
  }
  const table = T(c, "scheduled_sends");
  let count = 0, bytes = 0;
  for (const r of table.all()) if (r.draft_id !== row.draftId) { count++; bytes += r.params_len as number; }
  if (count >= cap.count || bytes + row.paramsJson.length > cap.bytes) return "full";
  const had = table.get(row.draftId);
  const unless_after = row.unlessReply && draft.thread_id != null ? newest(c, draft.thread_id as number) : null;
  const unless_id = unless_after === null ? null : T(c, "messages").highestKey();
  // plan 435: as SQL's, a send shared as one kind (conditional or not) is never another
  const keep = !row.sendAs && !!had?.sync_id && ((had.unless_after ?? null) === null) === (unless_after === null);
  if (had?.sync_id && !keep) keepCancel(c, row.draftId);
  const shared = keep && had
    ? { sync_id: had.sync_id, sync_rev: (had.sync_rev ?? 0) + 1, message_id: had.message_id ?? null, sync_acct: had.sync_acct ?? null, minted_at: had.minted_at ?? null, pub_rev: had.pub_rev ?? null, cancel_at: had.cancel_at ?? null }
    : NOT_SHARED;
  table.put({ draft_id: row.draftId, send_at: row.sendAt, set_at: row.setAt, params_json: row.paramsJson, params_len: row.paramsJson.length, error: null, retry_at: null, ...shared, unless_after, unless_id });
  return "ok";
}

export function rescheduleScheduled(c: Ctx, draftId: number, sendAt: number, expectedSendAt?: number): boolean {
  const table = T(c, "scheduled_sends");
  const r = table.get(draftId);
  if (!r) return false;
  if (expectedSendAt !== undefined && (r.send_at !== expectedSendAt || r.cancel_at != null)) return false;
  table.update(r, { send_at: sendAt, error: null, retry_at: null, sync_rev: r.sync_id ? (r.sync_rev ?? 0) + 1 : null });
  return true;
}

/** plan 371: shared with the account's other devices, or local again (null: every shared column cleared) */
export function shareScheduled(c: Ctx, draftId: number, shared: ScheduledShareRow | null): boolean {
  const table = T(c, "scheduled_sends");
  const r = table.get(draftId);
  if (!r) return false;
  if (shared && T(c, "drafts").get(draftId)?.send_as != null) return false;
  const expected = shared?.expected;
  if (expected && (r.send_at !== expected.sendAt || r.set_at !== expected.setAt || r.params_json !== expected.paramsJson || (r.sync_id ?? null) !== expected.syncId || (r.sync_rev ?? null) !== expected.syncRev)) return false;
  table.update(r, shared ? { sync_id: shared.syncId, sync_rev: shared.syncRev, message_id: shared.messageId, sync_acct: shared.acct, minted_at: shared.mintedAt, pub_rev: null, cancel_at: null } : NOT_SHARED);
  return true;
}

/** as SQL's `publishedScheduled` */
export function publishedScheduled(c: Ctx, draftId: number, syncId: string, revision: number): boolean {
  const table = T(c, "scheduled_sends");
  const r = table.get(draftId);
  if (!r || r.sync_id !== syncId || r.sync_rev !== revision) return false;
  table.update(r, { pub_rev: revision });
  return true;
}

/** as SQL's `cancelLaterScheduled` */
export function cancelLaterScheduled(c: Ctx, draftId: number, syncId: string, at: number): boolean {
  const table = T(c, "scheduled_sends");
  const r = table.get(draftId);
  if (!r || r.sync_id !== syncId) return false;
  if ((r.cancel_at ?? null) === null) table.update(r, { cancel_at: at });
  return true;
}

/** as SQL's `settleScheduled` */
export function settleScheduled(c: Ctx, draftId: number, syncId: string, outcome: "sent" | "back"): boolean {
  const table = T(c, "scheduled_sends");
  const r = table.get(draftId);
  if (!r || r.sync_id !== syncId) return false;
  table.delete(draftId);
  if (outcome === "sent") {
    const p = JSON.parse(r.params_json) as { draftGeneration?: string; draftRevision?: number };
    const drafts = T(c, "drafts");
    const d = drafts.get(draftId);
    if (d && (d.generation ?? "") === (p.draftGeneration ?? "") && d.revision === p.draftRevision) drafts.delete(draftId);
  }
  return true;
}

export function failScheduled(c: Ctx, expected: ScheduledRow, error: string, retryAt: number): boolean {
  const table = T(c, "scheduled_sends");
  const r = table.get(expected.draftId);
  if (!r || !sameSchedule(toRow(r), expected)) return false;
  table.update(r, { error, retry_at: retryAt });
  return true;
}

/** as SQL's: a shared one leaves its cancel for the server (Astra's review 6) */
export function deleteScheduled(c: Ctx, draftId: number, expected?: ScheduledRow): boolean {
  if (expected && !sameSchedule(getScheduled(c, draftId), expected)) return false;
  keepCancel(c, draftId);
  return T(c, "scheduled_sends").delete(draftId) !== undefined;
}

/** as SQL's `keepCancel` (Astra's review 6) */
export function keepCancel(c: Ctx, draftId: number): void {
  const r = T(c, "scheduled_sends").get(draftId);
  if (r?.sync_id) T(c, "send_cancels").put({ send_id: r.sync_id, acct: r.sync_acct ?? "" });
}

/** as SQL's `assertScheduledShare` (Astra's review 2) */
export function assertScheduledShare(c: Ctx, draftId: number | undefined, shared: { sendId: string } | undefined): void {
  if (draftId === undefined) return;
  const r = T(c, "scheduled_sends").get(draftId);
  if (r?.sync_id && (shared?.sendId !== r.sync_id || (r.cancel_at ?? null) !== null)) throw new RpcError("STALE", L("errors.scheduledShared"), { reason: "shared" });
}

/** queueSend's fence, in the same transaction that consumes the draft. */
export function stillScheduled(c: Ctx, draftId: number | undefined, expected: ScheduledRow): boolean {
  return draftId !== undefined && sameSchedule(getScheduled(c, draftId), expected);
}

/** plan 435: the newest date a conversation holds (drafts and Spam aside); 0 with none */
function newest(c: Ctx, threadId: number): number {
  let at = 0;
  for (const m of T(c, "messages").by("fk_thread_id", threadId)) if (!m.is_draft && !m.is_spam && (m.date as number) > at) at = m.date as number;
  return at;
}

/** what a look hands back at most, as SQL's */
const REPLIES_MAX = 50;

/** as SQL's `scheduledReplies` (plan 435) */
export function scheduledReplies(c: Ctx, q: ScheduledReplies): ScheduledReply[] | null {
  const messages = T(c, "messages");
  const threads = q.threadId !== null ? [q.threadId] : [...new Set(q.refs.slice(0, 100).flatMap((ref) => messages.by("rfc", q.accountId, ref).map((m) => m.thread_id as number)))];
  if (!threads.length) return null;
  const mine = own(c);
  addVerifiedSenders(mine, listAccounts(c));
  const out: ScheduledReply[] = [];
  for (const threadId of threads) {
    const afterId = q.afterId ?? Number.MAX_SAFE_INTEGER;
    const rows = messages
      .by("fk_thread_id", threadId)
      .filter((m) => ((m.date as number) > q.after || (m.id as number) > afterId) && !m.is_sent && !m.is_draft && !m.is_spam && !m.is_trash && !mine.has(addressKey(String(m.from_email))))
      .sort((a, b) => (a.date as number) - (b.date as number))
      .slice(0, REPLIES_MAX);
    for (const m of rows) out.push({ name: String(m.from_name ?? ""), email: String(m.from_email), subject: String(m.subject ?? ""), bulk: m.is_bulk === 1 || m.list_id != null, date: m.date as number });
  }
  return out.sort((a, b) => a.date - b.date);
}
