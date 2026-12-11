import type { ScheduledRow, ScheduledSend } from "@terno/store";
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
}

export function listScheduled(db: Db): ScheduledSend[] {
  return db
    .all<Joined>("SELECT s.draft_id, s.send_at, s.set_at, s.error, s.retry_at, s.sync_id, d.account_id, d.thread_id, d.mode, d.to_json, d.subject FROM scheduled_sends s JOIN drafts d ON d.id = s.draft_id ORDER BY s.send_at, s.draft_id")
    .map((r) => ({ draftId: r.draft_id, sendAt: r.send_at, setAt: r.set_at, accountId: r.account_id, threadId: r.thread_id, mode: r.mode, to: JSON.parse(r.to_json || "[]") as unknown[], subject: r.subject, error: r.error, retryAt: r.retry_at, syncId: r.sync_id }));
}

export function getScheduled(db: Db, draftId: number): ScheduledRow | null {
  const r = db.get<{ draft_id: number; send_at: number; set_at: number; params_json: string; error: string | null; retry_at: number | null; sync_id: string | null; sync_rev: number | null; message_id: string | null }>(
    "SELECT draft_id, send_at, set_at, params_json, error, retry_at, sync_id, sync_rev, message_id FROM scheduled_sends WHERE draft_id = ?",
    draftId,
  );
  return r ? { draftId: r.draft_id, sendAt: r.send_at, setAt: r.set_at, paramsJson: r.params_json, error: r.error, retryAt: r.retry_at, syncId: r.sync_id, syncRev: r.sync_rev, messageId: r.message_id } : null;
}

/**
 * Only the draft as it was prepared (its generation and revision); the cap counts the others. Scheduled again, a shared
 * send keeps its sync id and Message-ID and its revision rises (plan 371).
 */
export function putScheduled(db: Db, row: Omit<ScheduledRow, "error" | "retryAt" | "syncId" | "syncRev" | "messageId"> & { generation: string; revision: number }, cap: { count: number; bytes: number }): "ok" | "full" | "stale" {
  return db.tx(() => {
    const draft = db.get<{ generation: string | null; revision: number }>("SELECT generation, revision FROM drafts WHERE id = ?", row.draftId);
    if (!draft || (draft.generation ?? "") !== row.generation || draft.revision !== row.revision) return "stale";
    const others = db.get<{ n: number; bytes: number }>("SELECT COUNT(*) AS n, COALESCE(SUM(params_len), 0) AS bytes FROM scheduled_sends WHERE draft_id <> ?", row.draftId)!;
    if (others.n >= cap.count || others.bytes + row.paramsJson.length > cap.bytes) return "full";
    const had = db.get<{ sync_id: string | null; sync_rev: number | null; message_id: string | null }>("SELECT sync_id, sync_rev, message_id FROM scheduled_sends WHERE draft_id = ?", row.draftId);
    const shared = had?.sync_id ? [had.sync_id, (had.sync_rev ?? 0) + 1, had.message_id] : [null, null, null];
    db.run(
      "INSERT OR REPLACE INTO scheduled_sends (draft_id, send_at, set_at, params_json, params_len, error, retry_at, sync_id, sync_rev, message_id) VALUES (?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?)",
      row.draftId,
      row.sendAt,
      row.setAt,
      row.paramsJson,
      row.paramsJson.length,
      ...shared,
    );
    return "ok";
  });
}

/** a new moment; a shared send's revision rises with it (plan 371) */
export function rescheduleScheduled(db: Db, draftId: number, sendAt: number): boolean {
  return db.run("UPDATE scheduled_sends SET send_at = ?, error = NULL, retry_at = NULL, sync_rev = CASE WHEN sync_id IS NULL THEN NULL ELSE COALESCE(sync_rev, 0) + 1 END WHERE draft_id = ?", sendAt, draftId).changes > 0;
}

/** plan 371: shared with the account's other devices, or local again (null) */
export function shareScheduled(db: Db, draftId: number, shared: { syncId: string; syncRev: number; messageId: string } | null): boolean {
  return db.run("UPDATE scheduled_sends SET sync_id = ?, sync_rev = ?, message_id = ? WHERE draft_id = ?", shared?.syncId ?? null, shared?.syncRev ?? null, shared?.messageId ?? null, draftId).changes > 0;
}

export function failScheduled(db: Db, draftId: number, sendAt: number, error: string, retryAt: number): boolean {
  return db.run("UPDATE scheduled_sends SET error = ?, retry_at = ? WHERE draft_id = ? AND send_at = ?", error, retryAt, draftId, sendAt).changes > 0;
}

export function deleteScheduled(db: Db, draftId: number): boolean {
  return db.run("DELETE FROM scheduled_sends WHERE draft_id = ?", draftId).changes > 0;
}

/** queueSend's fence: still scheduled for exactly this moment */
export function stillScheduled(db: Db, draftId: number | undefined, sendAt: number): boolean {
  return draftId !== undefined && db.get<{ send_at: number }>("SELECT send_at FROM scheduled_sends WHERE draft_id = ?", draftId)?.send_at === sendAt;
}
