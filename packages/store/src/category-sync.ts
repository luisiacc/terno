import type { SyncChange } from "./sync-records";
import type { AddedBy, ModelDelta } from "./types";

/**
 * Plan 321: what categories and filters on every device need of both stores (packages/db's `category-sync.ts`,
 * packages/idb's): their names everywhere (`sync_id`, filled in background slices), a thread's categories as another
 * device's person set them (`reconcileThread`), and the local reads the records are worked out from.
 */

/** A thread in a category, and who put it there. */
export interface ThreadMembership {
  threadId: number;
  categoryId: number;
  addedBy: AddedBy;
  addedAt: number;
}

/** A thread's categories as a record says they are (plan 321 §3). */
export interface ReconcileThread {
  threadId: number;
  /** the categories it's in after the act (local ids; the store skips any gone meanwhile) */
  set: readonly number[];
  /** the categories the act took it out of: each learns "not this" (an undo: drops the add's example), even one it never had here */
  removed: readonly number[];
  /**
   * how the set's new categories are filed: a person's (`user`, `suggestion`, `agent`, `bulk`: every other filing but a
   * newer filter's is replaced by the set, and the adds train as a local act would), or the machine's (`auto`: only the
   * thread's auto filings are replaced, nothing trains)
   */
  addedBy: AddedBy;
  /** the act was an undo: a removal takes back the add's example rather than learning "not this", and what it restores trains nothing */
  undo?: boolean;
  /** a filter's filing here after this time (the record's clock) stays: filters file alike on every device */
  keepFiltersAfter: number;
  now: number;
}

export interface ReconcileOutcome {
  /** the categories it joined and left */
  added: number[];
  removed: number[];
  deltas: ModelDelta[];
}

/**
 * What a batch's next slice will leave each of these threads in (a move's, its undo's, or an undo of an add), read just
 * before the slice, so the person's act is recorded with it (plan 321 §2: `threadCats`).
 */
export interface BatchSlice {
  threadId: number;
  set: number[];
  removed: number[];
  addedBy: AddedBy;
  undo: boolean;
  /** the act was on one conversation (a move's count, kept with the batch: every slice, after a restart too) */
  one: boolean;
}

/** what the background fill gave a name to; `more`: rows without one are left */
export interface SyncIdFill {
  filled: number;
  more: boolean;
}

/** the kinds of thing that carry a `sync_id` */
export type SyncedRuleKind = "category" | "filter";

// ───────────────────────────── §5: a filter's mailbox actions on a syncing device ─────────────────────────────

/** the record that a filter's mailbox actions ran on a message (by any device) */
export const DONE_KIND = "done";

/** a `done` record's stable key: the mail account (`accountKey`), the message's stable key and the filter's `sync_id` */
export function doneKey(accountKey: string, msgKey: string, filterSyncId: string): string {
  return `${accountKey}\u0001${msgKey}\u0002${filterSyncId}`;
}

/** a message's stable key on its account's kind (Gmail's and Outlook's own id, IMAP's Message-ID), as plan 320 §5.2a names it */
export function messageStableKey(kind: string, m: { providerMsgId: string | null; rfcMessageId: string | null }): string | null {
  return (kind === "imap" ? m.rfcMessageId : m.providerMsgId) || null;
}

/**
 * Plan 321 §5: how a syncing device's filters act on mail (absent: as a Mac on its own does, plan 101 point 8 included).
 * Their mailbox actions (archive, trash, spam, mark read, star, move to folder) run only on live mail, skip a message
 * another device's `done` record says that filter acted on already, and write this device's own in the same unit.
 */
export interface FilterSync {
  /** the Terno account whose mirror holds the done records */
  acct: string;
  /** each mail account's kind and records key (`accountKey`: provider kind and address) */
  accounts: ReadonlyMap<number, { kind: string; key: string }>;
  /** the records layer's write of these done records (null: none now), made inside the store's unit */
  done(writes: readonly { key: string; holds: string }[]): SyncChange | null;
}

/** ingest's: and whether its mail came in live (a first sync's or a backfill's files into categories only) */
export interface IngestFilterSync extends FilterSync {
  live: boolean;
}

/** The done keys of a filter's mailbox actions on these messages (a message with no stable key, or the filter no sync id: none). */
export function doneKeysOf(sync: FilterSync, filterSyncId: string | undefined, rows: readonly { id: number; accountId: number; providerMsgId: string | null; rfcMessageId: string | null }[]): Map<number, { key: string; holds: string }> {
  const out = new Map<number, { key: string; holds: string }>();
  if (!filterSyncId) return out;
  for (const m of rows) {
    const account = sync.accounts.get(m.accountId);
    const msgKey = account ? messageStableKey(account.kind, m) : null;
    if (account && msgKey) out.set(m.id, { key: doneKey(account.key, msgKey, filterSyncId), holds: account.key });
  }
  return out;
}

/** One store unit's filters on a syncing device (both stores' ingest, body and apply paths). */
export interface FilterRun {
  sync: FilterSync;
  /** whether a message's mailbox actions may run here (it came in live, or the person asked) */
  live(messageId: number): boolean;
  /** the done records the unit's mailbox actions call for, written at its end */
  done: { key: string; holds: string }[];
}

/**
 * Of the messages a filter matched, those its mailbox actions run on: the live ones no device's done record covers (the
 * mirror's, read through `isDone`), with the done record each will write.
 */
export function mailboxTargets(run: FilterRun, filterSyncId: string | undefined, rows: readonly { id: number; accountId: number; providerMsgId: string | null; rfcMessageId: string | null }[], isDone: (key: string) => boolean): { ids: number[]; keys: Map<number, { key: string; holds: string }> } {
  const live = rows.filter((m) => run.live(m.id));
  const keys = doneKeysOf(run.sync, filterSyncId, live);
  const ids = live.filter((m) => {
    const k = keys.get(m.id);
    return !k || !isDone(k.key);
  }).map((m) => m.id);
  return { ids, keys };
}

/** archive, trash, spam, mark read, star, move to folder: what a filter does to the mailbox (not its category or a forward) */
export function isMailboxAction(a: { type: string }): boolean {
  return a.type !== "addCategory" && a.type !== "forward";
}
