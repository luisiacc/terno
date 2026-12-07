import type { SyncMessageRow } from "@terno/store";
import type { Db } from "./sqlite";

/** Plan 320 §5.2a on SQLite: see packages/store/src/sync-identity.ts. Every read is one index's seek a key. */

interface Raw {
  id: number;
  thread_id: number;
  account_id: number;
  date: number;
  provider_msg_id: string | null;
  rfc_message_id: string | null;
}

const COLUMNS = "id, thread_id, account_id, date, provider_msg_id, rfc_message_id";
const toRow = (r: Raw): SyncMessageRow => ({ id: r.id, threadId: r.thread_id, accountId: r.account_id, date: r.date, providerMsgId: r.provider_msg_id, rfcMessageId: r.rfc_message_id });

export function identityThread(db: Db, threadId: number): { accountId: number; providerThreadId: string | null; messages: SyncMessageRow[] } | null {
  const t = db.get<{ account_id: number; provider_thread_id: string | null }>("SELECT account_id, provider_thread_id FROM threads WHERE id = ?", threadId);
  if (!t) return null;
  const messages = db.all<Raw>(`SELECT ${COLUMNS} FROM messages INDEXED BY messages_thread WHERE thread_id = ? AND is_draft = 0 ORDER BY date, id`, threadId).map(toRow);
  return { accountId: t.account_id, providerThreadId: t.provider_thread_id, messages };
}

export function identityMessages(db: Db, ids: readonly number[]): SyncMessageRow[] {
  if (!ids.length) return [];
  return db.all<Raw>(`SELECT ${COLUMNS} FROM messages WHERE id IN (SELECT value FROM json_each(?)) AND is_draft = 0`, JSON.stringify([...new Set(ids)])).map(toRow);
}

export function sharedRfc(db: Db, accountId: number, rfcIds: readonly string[]): Set<string> {
  if (!rfcIds.length) return new Set();
  return new Set(
    db
      .all<{ rfc: string }>(
        "SELECT j.value AS rfc FROM json_each(?) j WHERE (SELECT COUNT(*) FROM (SELECT 1 FROM messages INDEXED BY messages_rfc WHERE account_id = ? AND rfc_message_id = j.value LIMIT 2)) > 1",
        JSON.stringify([...new Set(rfcIds)]),
        accountId,
      )
      .map((r) => r.rfc),
  );
}

export function findMessages(db: Db, accountId: number, by: "provider" | "rfc", keys: readonly string[]): Map<string, { messageId: number; threadId: number }> {
  const out = new Map<string, { messageId: number; threadId: number }>();
  if (!keys.length) return out;
  const column = by === "provider" ? "provider_msg_id" : "rfc_message_id";
  const index = by === "provider" ? "messages_provider" : "messages_rfc";
  const rows = db.all<{ k: string; id: number; thread_id: number }>(
    `SELECT j.value AS k, m.id, m.thread_id FROM json_each(?) j CROSS JOIN messages m INDEXED BY ${index} ON m.account_id = ? AND m.${column} = j.value WHERE m.is_draft = 0 ORDER BY m.id`,
    JSON.stringify([...new Set(keys)]),
    accountId,
  );
  for (const r of rows) if (!out.has(r.k)) out.set(r.k, { messageId: r.id, threadId: r.thread_id });
  return out;
}

export const threadByProvider = (db: Db, accountId: number, providerThreadId: string): number | null =>
  db.get<{ id: number }>("SELECT id FROM threads WHERE account_id = ? AND provider_thread_id = ?", accountId, providerThreadId)?.id ?? null;
