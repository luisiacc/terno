import { addressKey, type FollowupKind, type FollowupRow, type FollowupState, type PartOfDay } from "@terno/core";
import type { ClosedAt } from "./dated";
import type { SyncChange } from "./sync-records";

/**
 * Plan 142: what you've promised and who owes you a reply.
 *
 * - `ai_sent_mail`: "this was really sent, and the worker hasn't read it": written in the commit that makes the send
 *   known (the confirmed send, or live sync of mail sent elsewhere). `source` says whose it is: a scan row is one of the
 *   300 the user agreed to, and lives 14 days rather than 3.
 * - `followups`: one row per promise or wait, unique on its source message and item, since the same sentence on two
 *   messages is two promises. Rows outlive the source (`message_id` has no cascade), never the thread.
 */

export const SENT_MARK_MS = 3 * 86_400_000;
export const SCAN_MARK_MS = 14 * 86_400_000;
export const FOLLOWUPS_ACTIVE_MAX = 1000;
export const FOLLOWUP_CLOSED_KEEP_MS = 90 * 86_400_000;
/** the item a wait is, beside promises 0, 1, 2: one wait a source message */
export const AWAITING_ITEM = 100;

export interface SentMark {
  messageId: number;
  threadId: number;
  sentAt: number;
  queuedAt: number;
  source: "live" | "scan";
}

/** What the worker reads of one sent message, no body. */
export interface FollowupSource {
  id: number;
  threadId: number;
  accountId: number;
  subject: string;
  rfcMessageId: string | null;
  date: number;
  bulk: boolean;
  draft: boolean;
  spam: boolean;
  trash: boolean;
  to: { name: string; email: string }[];
  cc: { name: string; email: string }[];
  attachments: string[];
  bodyState: "none" | "partial" | "full";
  bodyUnavailable: boolean;
  /** plan 280 (the Fable review): yours for certain (Terno's confirmed send, or Gmail's SENT label): only then may it record or close a promise of theirs */
  trusted?: boolean;
  /** the newest message before it from someone else: what it answers */
  answering: { id: number; bodyState: "none" | "partial" | "full"; bodyUnavailable: boolean } | null;
}

export interface FollowupWrite {
  /** plan 280: `theirs`, a promise of theirs your message records ("as agreed, you'll send it Thursday"): only from a trusted send */
  kind: FollowupKind;
  item: number;
  text: string;
  quote: string | null;
  personName: string | null;
  personEmail: string | null;
  dueAt: number;
  dated: boolean;
  /** plan 210 (iteration 2): `dueAt` is a time its words state (`FollowupRow.timed`); absent, not */
  timed?: boolean;
  /** plan 210 (iteration 5, revision 4): the part of its day it's promised for (`FollowupRow.partOfDay`); absent, the whole day */
  partOfDay?: PartOfDay | null;
  /** plan 280 (`theirs` only): tentative is false, the day promised, and the debtor's key */
  firm?: boolean;
  dueDay?: string | null;
  personKey?: string | null;
  /**
   * Plan 210 (round 14's faults, the second morning): a promise you'd already made, still open, said again (the same person,
   * conversation and deliverable: Theo's "full written update" for Monday morning after Friday's): that row takes it, never
   * a second row beside it. The older takes this one's moment when this one names a day or the older named none, its
   * first missed day kept (`brokenDueAt`, as a person's move keeps it), and a verdict on this item reaches it. Only at the
   * revision shown, an open promise of this conversation: otherwise this is a row of its own. Absent: a new promise
   */
  renews?: { id: number; revision: number; brokenDueAt: number | null };
}

export interface FollowupFinish {
  messageId: number;
  /** what it read: anything else means the source changed under the request */
  threadId: number;
  fromScan: boolean;
  /** rows to add; none is a valid answer, which still consumes the mark */
  rows: readonly FollowupWrite[];
  /**
   * open promises this message kept: only the exact row it was shown, at the revision it was shown. Plan 210 (iteration 3):
   * a request a kept promise answers (`FollowupRow.answers`) is settled with it, when the reply is yours for certain
   */
  kept: readonly { id: number; revision: number }[];
  /**
   * Plan 210 (iteration 3, the Codex review's revision 1): this reply's checked verdict on the conversation's requests it
   * was shown (dated `ask`/`respond` items), the only authority over them a reply has. `fulfilled`: the request is settled
   * (`answered`), at the revision shown, and in that commit the open promises of yours in its conversation, from before this
   * reply, that answer it (`FollowupRow.answers`) are kept with it (the second morning, Diego's adjustments; its code review:
   * never when the request has changed since, so a stale verdict keeps nothing); `promise`: this message's promise `item` answers it (`FollowupRow.answers`), the
   * request open, its day carried; `holding` (plan 210, iteration 4): this message's promise `item` only holds it ("let me
   * check and get back to you", `FollowupRow.holds`), the request open, the row its. No verdict leaves it as it is. Applied only to an open request of this
   * reply's conversation that came before it, and only when the reply is yours for certain (Gmail's SENT label, or Terno's
   * own confirmed send: `followupSendConfirmed`). Absent: none
   */
  verdicts?: readonly ({ request: { id: number; revision: number }; verdict: "fulfilled" } | { request: { id: number; revision: number }; verdict: "promise" | "holding"; item: number })[];
  /**
   * Plan 280 (§3, revision 7): open promises of theirs your message says arrived ("got the contract, thanks"), only the row
   * shown at its revision, only from a trusted send of yours. Absent: none
   */
  owedKept?: readonly { id: number; revision: number }[];
  /** a wait is added only if no reply or later send has come */
  now: number;
  model: string | null;
  provider: string | null;
  promptVersion: number | null;
  clearGeneration: number;
}

export type FollowupFinishOutcome = "written" | "gone";

export interface FollowupCounts {
  due: number;
  active: number;
}

/** A journal entry: enough to put one row back exactly, if nothing else changed it since. */
export interface FollowupSnapshot {
  id: number;
  revision: number;
  state: FollowupState;
  dueAt: number;
  /** plan 204 (the fifth panel round): restored as it was, null included */
  deferredUntil: number | null;
  inboxState: FollowupRow["inboxState"];
  closedReason: string | null;
  closedAt: number | null;
}

/**
 * Plan 280 (revision 9): what a row is worth when the active bound is full, the one admission rule of both stores: a new
 * row takes the place of the oldest active row worth strictly less, the least worth first (a tentative undated promise of
 * theirs, then a wait, then an undated promise of theirs, then a dated one); a promise of yours is never taken. With none
 * worth less, the new row isn't added. An Undo that makes a row active again is admitted the same way (the code review: a
 * promise of yours always fits, so What matters' Undo is never partial); one refused is said by the caller.
 */
export function followupWorth(r: { kind: string; dated: boolean | number; firm?: boolean | number | null }): number {
  const dated = r.dated === true || r.dated === 1;
  if (r.kind === "promise") return 4;
  if (r.kind === "awaiting") return 1;
  if (r.kind === "theirs") return dated ? 3 : r.firm === false || r.firm === 0 ? 0 : 2;
  return 0;
}
export const FOLLOWUP_WORTH_KEPT = 4;

export const snapshotOf = (r: FollowupRow): FollowupSnapshot => ({ id: r.id, revision: r.revision, state: r.state, dueAt: r.dueAt, deferredUntil: r.deferredUntil, inboxState: r.inboxState, closedReason: r.closedReason, closedAt: r.closedAt });

/** A wait no one's a person to wait on: "noreply@…" and friends never owe anyone. Recipients are filtered by the worker. */
export const ownRecipientsOnly = (to: readonly { email: string }[], own: ReadonlySet<string>): boolean => to.length > 0 && to.every((r) => own.has(addressKey(r.email)));

export interface FollowupStore {
  /** Plan 280: their promises to you, read from received mail */
  owed: import("./owed").OwedStore;
  /** Live sent mail or a confirmed send: marked once, with its waits on the thread closing in the same commit. */
  marks: {
    page(after: { sentAt: number; messageId: number } | null, limit: number): Promise<SentMark[]>;
    count(): Promise<number>;
    /** the 30-day check (plan 211: the backend's, per account) */
    queueScan(messageIds: readonly number[], now: number): Promise<number>;
    /**
     * Plan 470: of these conversations, those with a reply of yours for certain still to be read (as `source`'s `trusted`:
     * only such a reply's verdict decides), each with the newest one's sent moment
     */
    yoursIn(threadIds: readonly number[]): Promise<Map<number, number>>;
    /** read and found nothing to do, or never to be read */
    consume(messageId: number): Promise<void>;
    clear(): Promise<void>;
    prune(now: number): Promise<number>;
  };
  /** an account's sent mail in a span that a check could read, newest first: templates and bulk are left to the worker (plan 211: per account) */
  scanCandidates(since: number, limit: number, accountId: number): Promise<number[]>;
  /**
   * `alsoOwn` (plan 320 §4.6): addresses that count as the reader's own besides this device's (every device's accounts,
   * the prompts' own set), so what a reply answers is "from someone else" alike on every device
   */
  source(messageId: number, o?: { alsoOwn?: ReadonlySet<string> }): Promise<FollowupSource | null>;
  /** Results, closures and consuming the mark, in one commit: a crash can't redo or lose it. */
  finish(write: FollowupFinish): Promise<FollowupFinishOutcome>;
  active(): Promise<FollowupRow[]>;
  ofThread(threadId: number): Promise<FollowupRow[]>;
  /** Plan 210: closed promises of yours (done, dismissed) closed since `since`, newest first by `(closed_at, id)`, strictly after `after`, at most `limit` */
  closedPage(o: { since: number; after: ClosedAt | null; limit: number }): Promise<FollowupRow[]>;
  get(id: number): Promise<FollowupRow | null>;
  /** the soonest open row's moment (`followupWakeAt`: a promise's Later included); null: nothing to wait for */
  nextDue(): Promise<number | null>;
  /** what came due by `followupWakeAt`, now `due`, on the Inbox's top unless it's from a check */
  makeDue(now: number): Promise<FollowupRow[]>;
  /** said once each: what hadn't been said yet goes out with this; never a closed row (plan 218) */
  claimNotice(ids: readonly number[], now: number): Promise<number[]>;
  /** awaits with a reply since their source: closed. A message on the thread, or one naming the source, not from one of your addresses, not spam or trash nor a draft */
  closeAnswered(ids: readonly number[], now: number): Promise<number[]>;
  /** the threads' `onTop` rows are `seen` now; what to put back for Undo */
  endTop(threadIds: readonly number[]): Promise<FollowupSnapshot[]>;
  /**
   * Of these conversations, those in Trash or Spam, whose follow-ups show nowhere (plan 218; an archived one keeps them,
   * plan 277). Read live, never written: out of Trash or Spam, its follow-ups are back.
   */
  inTrashOrSpam(threadIds: readonly number[]): Promise<Set<number>>;
  /** a change by the user, conditional on the revision they saw; `sync` (plan 320 §6): the act's record, written only when it applied */
  update(id: number, revision: number, patch: Partial<Pick<FollowupRow, "state" | "dueAt" | "deferredUntil" | "inboxState" | "closedReason" | "closedAt">>, sync?: SyncChange | null): Promise<FollowupSnapshot | null>;
  /**
   * Undo: each row only if nothing else changed it since. Plan 280 (revision 9): a row it would make active again past the
   * bound is admitted as a new row is (`followupWorth`); one with no room is left as it is (counted out), so the caller can say why.
   * Plan 320 §6: each row's `sync` (its act's records) is written with it, only when that row is restored (G10b).
   */
  restore(rows: readonly { snapshot: FollowupSnapshot; expectRevision: number; sync?: SyncChange | null }[]): Promise<number>;
  prune(now: number): Promise<number>;
  clear(): Promise<void>;
  clearGeneration(): number;
}
