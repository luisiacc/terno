import type { SyncMessageRow } from "@terno/store";
import { T, type Ctx, type R } from "./mail";

/** Plan 320 §5.2a on IndexedDB, as SQL's (packages/db/src/sync-identity.ts): each read is a key or an in-memory index's. */

const toRow = (r: R): SyncMessageRow => ({ id: r.id, threadId: r.thread_id, accountId: r.account_id, date: r.date, providerMsgId: r.provider_msg_id ?? null, rfcMessageId: r.rfc_message_id ?? null });
const live = (r: R | undefined): r is R => !!r && r.is_draft !== 1;

export function identityThread(c: Ctx, threadId: number): { accountId: number; providerThreadId: string | null; messages: SyncMessageRow[] } | null {
  const t = T(c, "threads").get(threadId);
  if (!t) return null;
  const messages = T(c, "messages")
    .by("fk_thread_id", threadId)
    .filter(live)
    .map(toRow)
    .sort((a, b) => a.date - b.date || a.id - b.id);
  return { accountId: t.account_id, providerThreadId: t.provider_thread_id ?? null, messages };
}

export function identityMessages(c: Ctx, ids: readonly number[]): SyncMessageRow[] {
  const messages = T(c, "messages");
  return [...new Set(ids)].flatMap((id) => {
    const r = messages.get(id);
    return live(r) ? [toRow(r)] : [];
  });
}

export function sharedRfc(c: Ctx, accountId: number, rfcIds: readonly string[]): Set<string> {
  const messages = T(c, "messages");
  return new Set([...new Set(rfcIds)].filter((id) => messages.count("rfc", accountId, id) > 1));
}

export function findMessages(c: Ctx, accountId: number, by: "provider" | "rfc", keys: readonly string[]): Map<string, { messageId: number; threadId: number }> {
  const messages = T(c, "messages");
  const out = new Map<string, { messageId: number; threadId: number }>();
  for (const k of new Set(keys)) {
    let best: R | null = null;
    for (const r of messages.by(by, accountId, k)) if (live(r) && (!best || r.id < best.id)) best = r;
    if (best) out.set(k, { messageId: best.id, threadId: best.thread_id });
  }
  return out;
}

export const threadByProvider = (c: Ctx, accountId: number, providerThreadId: string): number | null => (T(c, "threads").by("provider", accountId, providerThreadId)[0]?.id as number | undefined) ?? null;
