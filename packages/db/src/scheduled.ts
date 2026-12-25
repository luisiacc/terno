import { addVerifiedSenders, sameSchedule, senderOf } from "@terno/store";
import type { ScheduledPut, ScheduledReplies, ScheduledReply, ScheduledRow, ScheduledSend, ScheduledShareRow } from "@terno/store";
import { sameSender, addressKey } from "@terno/core";
import { getAccount, listAccounts } from "./repos";
import { ownAddresses } from "./facts";
import { RpcError } from "@terno/core/rpc";
import { L } from "@terno/i18n";
import type { Db } from "./sqlite";

/** Plan 94: drafts scheduled to send (`scheduled_sends`, v35). */

interface Joined {
  draft_id: number;
  send_at: number;
  set_at: number;
  error: string | null;
  retry_at: number | null;
  account_id: number;
  thread_id: number | null;
  mode: ScheduledSend["mode"];
  to_json: string;
  subject: string;
  sync_id: string | null;
  cancel_at: number | null;
  unless_after: number | null;
  sync_rev: number | null;
  pub_rev: number | null;
}

export function listScheduled(db: Db): ScheduledSend[] {
  return db
    .all<Joined>("SELECT s.draft_id, s.send_at, s.set_at, s.error, s.retry_at, s.sync_id, s.cancel_at, s.unless_after, s.sync_rev, s.pub_rev, d.account_id, d.thread_id, d.mode, d.to_json, d.subject FROM scheduled_sends s JOIN drafts d ON d.id = s.draft_id ORDER BY s.send_at, s.draft_id")
    .map((r) => ({ draftId: r.draft_id, sendAt: r.send_at, setAt: r.set_at, accountId: r.account_id, threadId: r.thread_id, mode: r.mode, to: JSON.parse(r.to_json || "[]") as unknown[], subject: r.subject, error: r.error, retryAt: r.retry_at, syncId: r.sync_id, cancelAt: r.cancel_at, unlessAfter: r.unless_after, syncRev: r.sync_rev, pubRev: r.pub_rev }));
}

interface Stored {
  draft_id: number;
  send_at: number;
  set_at: number;
  params_json: string;
  error: string | null;
  retry_at: number | null;
  sync_id: string | null;
  sync_rev: number | null;
  message_id: string | null;
  sync_acct: string | null;
  minted_at: number | null;
  pub_rev: number | null;
  cancel_at: number | null;
  unless_after: number | null;
  unless_id: number | null;
}

export function getScheduled(db: Db, draftId: number): ScheduledRow | null {
  const r = db.get<Stored>("SELECT draft_id, send_at, set_at, params_json, error, retry_at, sync_id, sync_rev, message_id, sync_acct, minted_at, pub_rev, cancel_at, unless_after, unless_id FROM scheduled_sends WHERE draft_id = ?", draftId);
  return r
    ? { draftId: r.draft_id, sendAt: r.send_at, setAt: r.set_at, paramsJson: r.params_json, error: r.error, retryAt: r.retry_at, syncId: r.sync_id, syncRev: r.sync_rev, messageId: r.message_id, syncAcct: r.sync_acct, mintedAt: r.minted_at, pubRev: r.pub_rev, cancelAt: r.cancel_at, unlessAfter: r.unless_after, unlessId: r.unless_id }
    : null;
}

/**
 * Only the draft as it was prepared (its generation and revision); the cap counts the others. Scheduled again, a shared
 * send keeps what it's shared as and its revision rises (plan 371): published again before it's claimed (Astra's review 7).
 * Plan 435: `unlessReply` keeps the line a reply must pass, the newest date its conversation holds now (drafts and Spam
 * aside), read in this transaction so nothing arrives between the look and the write.
 */
export function putScheduled(db: Db, row: ScheduledPut, cap: { count: number; bytes: number }): "ok" | "full" | "stale" {
  return db.tx(() => {
    const draft = db.get<{ generation: string | null; revision: number; thread_id: number | null; account_id: number; send_as: string | null }>("SELECT generation, revision, thread_id, account_id, send_as FROM drafts WHERE id = ?", row.draftId);
    if (!draft || (draft.generation ?? "") !== row.generation || draft.revision !== row.revision || (row.accountId !== undefined && draft.account_id !== row.accountId) || !sameSender(draft.send_as, row.sendAs)) return "stale";
    if (row.sendAs) {
      const account = getAccount(db, draft.account_id);
      if (!account) return "stale";
      senderOf(account, row.sendAs);
    }
    const others = db.get<{ n: number; bytes: number }>("SELECT COUNT(*) AS n, COALESCE(SUM(params_len), 0) AS bytes FROM scheduled_sends WHERE draft_id <> ?", row.draftId)!;
    if (others.n >= cap.count || others.bytes + row.paramsJson.length > cap.bytes) return "full";
    const had = db.get<Stored>("SELECT * FROM scheduled_sends WHERE draft_id = ?", row.draftId);
    const after = row.unlessReply && draft.thread_id !== null ? (db.get<{ at: number | null }>("SELECT MAX(date) AS at FROM messages INDEXED BY messages_thread WHERE thread_id = ? AND is_draft = 0 AND is_spam = 0", draft.thread_id)?.at ?? 0) : null;
    const afterId = after === null ? null : (db.get<{ id: number | null }>("SELECT MAX(id) AS id FROM messages")?.id ?? 0);
    // plan 435: a send shared as one kind (conditional or not) is never another: its cancel is kept and it's shared anew
    const keep = !row.sendAs && !!had?.sync_id && (had.unless_after === null) === (after === null);
    if (had?.sync_id && !keep) keepCancel(db, row.draftId);
    const shared = keep ? [had!.sync_id, (had!.sync_rev ?? 0) + 1, had!.message_id, had!.sync_acct, had!.minted_at, had!.pub_rev, had!.cancel_at] : [null, null, null, null, null, null, null];
    db.run(
      "INSERT OR REPLACE INTO scheduled_sends (draft_id, send_at, set_at, params_json, params_len, error, retry_at, sync_id, sync_rev, message_id, sync_acct, minted_at, pub_rev, cancel_at, unless_after, unless_id) VALUES (?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      row.draftId,
      row.sendAt,
      row.setAt,
      row.paramsJson,
      row.paramsJson.length,
      ...shared,
      after,
      afterId,
    );
    return "ok";
  });
}

/** a new moment; a shared send's revision rises with it (plan 371), so it's published again */
export function rescheduleScheduled(db: Db, draftId: number, sendAt: number, expectedSendAt?: number): boolean {
  const guard = expectedSendAt !== undefined ? " AND send_at = ? AND cancel_at IS NULL" : "";
  return (
    db.run(
      "UPDATE scheduled_sends SET send_at = ?, error = NULL, retry_at = NULL, sync_rev = CASE WHEN sync_id IS NULL THEN NULL ELSE COALESCE(sync_rev, 0) + 1 END WHERE draft_id = ?" + guard,
      sendAt,
      draftId,
      ...(expectedSendAt !== undefined ? [expectedSendAt] : []),
    ).changes > 0
  );
}

/** plan 371: shared with the account's other devices, or local again (null: every shared column cleared) */
export function shareScheduled(db: Db, draftId: number, shared: ScheduledShareRow | null): boolean {
  const expected = shared?.expected;
  const primary = shared ? " AND EXISTS (SELECT 1 FROM drafts WHERE id = scheduled_sends.draft_id AND send_as IS NULL)" : "";
  const unchanged = expected ? " AND send_at = ? AND set_at = ? AND params_json = ? AND sync_id IS ? AND sync_rev IS ?" : "";
  return (
    db.run(
      "UPDATE scheduled_sends SET sync_id = ?, sync_rev = ?, message_id = ?, sync_acct = ?, minted_at = ?, pub_rev = NULL, cancel_at = NULL WHERE draft_id = ?" + primary + unchanged,
      shared?.syncId ?? null,
      shared?.syncRev ?? null,
      shared?.messageId ?? null,
      shared?.acct ?? null,
      shared?.mintedAt ?? null,
      draftId,
      ...(expected ? [expected.sendAt, expected.setAt, expected.paramsJson, expected.syncId, expected.syncRev] : []),
    ).changes > 0
  );
}

/** plan 371 (Astra's review 7): the server took this revision */
export function publishedScheduled(db: Db, draftId: number, syncId: string, revision: number): boolean {
  return db.run("UPDATE scheduled_sends SET pub_rev = ? WHERE draft_id = ? AND sync_id = ? AND sync_rev = ?", revision, draftId, syncId, revision).changes > 0;
}

/** plan 371 (Astra's review 3): a cancel kept for when the server can be asked */
export function cancelLaterScheduled(db: Db, draftId: number, syncId: string, at: number): boolean {
  return db.run("UPDATE scheduled_sends SET cancel_at = COALESCE(cancel_at, ?) WHERE draft_id = ? AND sync_id = ?", at, draftId, syncId).changes > 0;
}

/**
 * plan 371 (Astra's review 11): the server's word, only while the row is still that send; `sent` takes the draft too, only
 * as it was scheduled (its generation and revision, from the params)
 */
export function settleScheduled(db: Db, draftId: number, syncId: string, outcome: "sent" | "back"): boolean {
  return db.tx(() => {
    const row = db.get<{ sync_id: string | null; params_json: string }>("SELECT sync_id, params_json FROM scheduled_sends WHERE draft_id = ?", draftId);
    if (!row || row.sync_id !== syncId) return false;
    db.run("DELETE FROM scheduled_sends WHERE draft_id = ?", draftId);
    if (outcome === "sent") {
      const p = JSON.parse(row.params_json) as { draftGeneration?: string; draftRevision?: number };
      db.run("DELETE FROM drafts WHERE id = ? AND COALESCE(generation, '') = ? AND revision = ?", draftId, p.draftGeneration ?? "", p.draftRevision ?? -1);
    }
    return true;
  });
}

export function failScheduled(db: Db, expected: ScheduledRow, error: string, retryAt: number): boolean {
  return db.tx(() => {
    if (!sameSchedule(getScheduled(db, expected.draftId), expected)) return false;
    return db.run("UPDATE scheduled_sends SET error = ?, retry_at = ? WHERE draft_id = ?", error, retryAt, expected.draftId).changes > 0;
  });
}

/** plan 371 (Astra's review 6): a shared one leaves its cancel for the server */
export function deleteScheduled(db: Db, draftId: number, expected?: ScheduledRow): boolean {
  return db.tx(() => {
    if (expected && !sameSchedule(getScheduled(db, draftId), expected)) return false;
    keepCancel(db, draftId);
    return db.run("DELETE FROM scheduled_sends WHERE draft_id = ?", draftId).changes > 0;
  });
}

/**
 * Plan 371 (Astra's review 6): a draft's shared send is about to go here without the server's word (the draft edited or
 * deleted, the schedule dropped): its cancel is kept for the server, in the caller's transaction.
 */
export function keepCancel(db: Db, draftId: number): void {
  const row = db.get<{ sync_id: string | null; sync_acct: string | null }>("SELECT sync_id, sync_acct FROM scheduled_sends WHERE draft_id = ?", draftId);
  if (row?.sync_id) db.run("INSERT OR REPLACE INTO send_cancels (send_id, acct) VALUES (?, ?)", row.sync_id, row.sync_acct ?? "");
}

/**
 * queueSend's fence (Astra's review 2): a shared scheduled draft goes only under its own claim, whatever asked to send it
 * (another window's Send, a due send racing its sharing), and never while its cancel waits for the server.
 */
export function assertScheduledShare(db: Db, draftId: number | undefined, shared: { sendId: string } | undefined): void {
  if (draftId === undefined) return;
  const row = db.get<{ sync_id: string | null; cancel_at: number | null }>("SELECT sync_id, cancel_at FROM scheduled_sends WHERE draft_id = ?", draftId);
  if (row?.sync_id && (shared?.sendId !== row.sync_id || row.cancel_at !== null)) throw new RpcError("STALE", L("errors.scheduledShared"), { reason: "shared" });
}

/** queueSend's fence, in the same transaction that consumes the draft. */
export function stillScheduled(db: Db, draftId: number | undefined, expected: ScheduledRow): boolean {
  return draftId !== undefined && sameSchedule(getScheduled(db, draftId), expected);
}

/** what a look hands back at most (the app looks for the first real reply among them), and the rows it reads per thread */
const REPLIES_MAX = 50;
const SCAN_MAX = 500;

/**
 * Plan 435: mail that came into a conversation after `after` from someone else (not sent, a draft, Spam or Trash, nor
 * from one of your addresses): the thread named, or (another device's send) the threads holding those Message-IDs; null
 * when none of them is here (the conversation can't be looked at from this device).
 */
export function scheduledReplies(db: Db, q: ScheduledReplies): ScheduledReply[] | null {
  const threads = q.threadId !== null ? [q.threadId] : [...new Set(q.refs.slice(0, 100).flatMap((ref) => db.all<{ thread_id: number }>("SELECT thread_id FROM messages INDEXED BY messages_rfc WHERE account_id = ? AND rfc_message_id = ?", q.accountId, ref).map((r) => r.thread_id)))];
  if (!threads.length) return null;
  const own = ownAddresses(db);
  addVerifiedSenders(own, listAccounts(db));
  const out: ScheduledReply[] = [];
  for (const threadId of threads) {
    // your own are left out before the bound, so they never crowd out someone else's
    // by date alone (another device's), a range of the index; with a row mark too, the thread's rows (Codex code review #11)
    const by = q.afterId === undefined ? "date > ?" : "(date > ? OR id > ?)";
    const rows = db.all<{ from_name: string; from_email: string; subject: string; is_bulk: number; list_id: string | null; date: number }>(
      `SELECT from_name, from_email, subject, is_bulk, list_id, date FROM messages INDEXED BY messages_thread WHERE thread_id = ? AND ${by} AND is_sent = 0 AND is_draft = 0 AND is_spam = 0 AND is_trash = 0 ORDER BY date LIMIT ?`,
      ...(q.afterId === undefined ? [threadId, q.after, SCAN_MAX] : [threadId, q.after, q.afterId, SCAN_MAX]),
    );
    for (const r of rows) if (!own.has(addressKey(r.from_email)) && out.length < REPLIES_MAX) out.push({ name: r.from_name, email: r.from_email, subject: r.subject, bulk: r.is_bulk === 1 || r.list_id !== null, date: r.date });
  }
  return out.sort((a, b) => a.date - b.date);
}
