/**
 * Plan 320 §5.2a (built with plan 321): what the records layer needs to name threads and messages across devices, both
 * stores'. Read-only, and only through indexes that already exist (`messages_thread`, `messages_provider`, `messages_rfc`,
 * `threads_provider`; IndexedDB's in-memory ones): the backend decides what a stable key is (packages/backend/src/sync/threads.ts).
 */

/** A message as identity reads it. */
export interface SyncMessageRow {
  id: number;
  threadId: number;
  accountId: number;
  /** the message's date (the same on every device that holds it) */
  date: number;
  providerMsgId: string | null;
  rfcMessageId: string | null;
}

export interface SyncIdentityStore {
  /**
   * A thread's account, its provider thread id (Gmail's), and its messages (drafts left out, their ids change), earliest
   * first by date then id. Null when the thread is gone.
   */
  thread(threadId: number): Promise<{ accountId: number; providerThreadId: string | null; messages: SyncMessageRow[] } | null>;
  /** these messages (drafts and missing ones left out), in no particular order */
  messages(ids: readonly number[]): Promise<SyncMessageRow[]>;
  /** of these Message-IDs, the ones more than one message of the account has (an IMAP key must name one message) */
  sharedRfc(accountId: number, rfcIds: readonly string[]): Promise<Set<string>>;
  /** the account's messages these keys name (provider ids, or Message-IDs: the lowest id when several have one); drafts left out */
  find(accountId: number, by: "provider" | "rfc", keys: readonly string[]): Promise<Map<string, { messageId: number; threadId: number }>>;
  /** the account's thread with this provider thread id, if any */
  threadByProvider(accountId: number, providerThreadId: string): Promise<number | null>;
}
