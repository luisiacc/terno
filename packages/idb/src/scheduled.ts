import type { ScheduledRow, ScheduledSend } from "@terno/store";
import { T, type Ctx, type R } from "./mail";

/** Plan 94: drafts scheduled to send, like SQL's `scheduled_sends` (packages/db/src/scheduled.ts). */

const toRow = (r: R): ScheduledRow => ({ draftId: r.draft_id, sendAt: r.send_at, setAt: r.set_at, paramsJson: r.params_json, error: r.error ?? null, retryAt: r.retry_at ?? null, syncId: r.sync_id ?? null, syncRev: r.sync_rev ?? null, messageId: r.message_id ?? null });

export function listScheduled(c: Ctx): ScheduledSend[] {
  const drafts = T(c, "drafts");
  const out: ScheduledSend[] = [];
  for (const s of T(c, "scheduled_sends").all()) {
    const d = drafts.get(s.draft_id);
    if (!d) continue;
    out.push({ draftId: s.draft_id, sendAt: s.send_at, setAt: s.set_at, accountId: d.account_id, threadId: d.thread_id ?? null, mode: d.mode, to: JSON.parse(d.to_json || "[]") as unknown[], subject: d.subject, error: s.error ?? null, retryAt: s.retry_at ?? null, syncId: s.sync_id ?? null });
  }
  return out.sort((a, b) => a.sendAt - b.sendAt || a.draftId - b.draftId);
}

export function getScheduled(c: Ctx, draftId: number): ScheduledRow | null {
  const r = T(c, "scheduled_sends").get(draftId);
  return r ? toRow(r) : null;
}

/** Scheduled again, a shared send keeps its sync id and Message-ID and its revision rises (plan 371). */
export function putScheduled(c: Ctx, row: Omit<ScheduledRow, "error" | "retryAt" | "syncId" | "syncRev" | "messageId"> & { generation: string; revision: number }, cap: { count: number; bytes: number }): "ok" | "full" | "stale" {
  const draft = T(c, "drafts").get(row.draftId);
  if (!draft || (draft.generation ?? "") !== row.generation || draft.revision !== row.revision) return "stale";
  const table = T(c, "scheduled_sends");
  let count = 0, bytes = 0;
  for (const r of table.all()) if (r.draft_id !== row.draftId) { count++; bytes += r.params_len as number; }
  if (count >= cap.count || bytes + row.paramsJson.length > cap.bytes) return "full";
  const had = table.get(row.draftId);
  const shared = had?.sync_id ? { sync_id: had.sync_id, sync_rev: (had.sync_rev ?? 0) + 1, message_id: had.message_id ?? null } : { sync_id: null, sync_rev: null, message_id: null };
  table.put({ draft_id: row.draftId, send_at: row.sendAt, set_at: row.setAt, params_json: row.paramsJson, params_len: row.paramsJson.length, error: null, retry_at: null, ...shared });
  return "ok";
}

export function rescheduleScheduled(c: Ctx, draftId: number, sendAt: number): boolean {
  const table = T(c, "scheduled_sends");
  const r = table.get(draftId);
  if (!r) return false;
  table.update(r, { send_at: sendAt, error: null, retry_at: null, sync_rev: r.sync_id ? (r.sync_rev ?? 0) + 1 : null });
  return true;
}

/** plan 371: shared with the account's other devices, or local again (null) */
export function shareScheduled(c: Ctx, draftId: number, shared: { syncId: string; syncRev: number; messageId: string } | null): boolean {
  const table = T(c, "scheduled_sends");
  const r = table.get(draftId);
  if (!r) return false;
  table.update(r, { sync_id: shared?.syncId ?? null, sync_rev: shared?.syncRev ?? null, message_id: shared?.messageId ?? null });
  return true;
}

export function failScheduled(c: Ctx, draftId: number, sendAt: number, error: string, retryAt: number): boolean {
  const table = T(c, "scheduled_sends");
  const r = table.get(draftId);
  if (!r || r.send_at !== sendAt) return false;
  table.update(r, { error, retry_at: retryAt });
  return true;
}

export function deleteScheduled(c: Ctx, draftId: number): boolean {
  return T(c, "scheduled_sends").delete(draftId) !== undefined;
}

/** queueSend's fence: still scheduled for exactly this moment */
export function stillScheduled(c: Ctx, draftId: number | undefined, sendAt: number): boolean {
  return draftId !== undefined && T(c, "scheduled_sends").get(draftId)?.send_at === sendAt;
}
