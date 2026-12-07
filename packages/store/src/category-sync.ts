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
  /** the act was an undo: a removal takes back the add's example rather than learning "not this" */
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

/** what the background fill gave a name to; `more`: rows without one are left */
export interface SyncIdFill {
  filled: number;
  more: boolean;
}

/** the kinds of thing that carry a `sync_id` */
export type SyncedRuleKind = "category" | "filter";
