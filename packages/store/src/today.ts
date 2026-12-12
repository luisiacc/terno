import { addressKey, CALENDAR_ANSWER_PREFIXES, dayKeyOf, HANDED, SUMMARY_WHO_ACTS_SINCE, type DatedMute, type DatedRow, type DigestItem, type DigestState, type FollowupRow, type HandedTo, type ItemRef, type ShownSender } from "@terno/core";
import type { ClosedAt, DatedSnapshot } from "./dated";
import type { SyncChange } from "./sync-records";
import type { FollowupSnapshot } from "./followups";
import type { ScheduleChanges, ScheduleSnapshots } from "./schedule";
import type { WaitingActsStore } from "./waiting-acts";

/**
 * Plan 210 (iteration 2): one act on the items a row is, each at the revision it was seen at. A dated item's patch is
 * `dated.update`'s, a promise's `followups.update`'s.
 */
export interface ItemChanges {
  /** plan 320 §6: `handedTo`, whom another device's Hand to… went to (absent: left as it is), and none on its Reopen */
  dated: readonly { id: number; revision: number; patch: Partial<Pick<DatedRow, "state" | "deferredUntil" | "closedReason" | "closedAt">> & { handedTo?: HandedTo | null } }[];
  promises: readonly { id: number; revision: number; patch: Partial<Pick<FollowupRow, "state" | "dueAt" | "deferredUntil" | "inboxState" | "closedReason" | "closedAt">> & { handedTo?: HandedTo | null } }[];
}

/**
 * Plan 320 §6: an AI row as the person's acts on it are named across devices, frozen when it was read: its message (local),
 * its item there, its kind, and its words and due day as the reader first wrote them (a later mail's move or the person's
 * Change… never changes them; a row read before v92 has none kept, so its words and day now stand for them).
 */
export interface ItemIdentity {
  source: "dated" | "promise" | "wanted";
  /** the local row (a wanted item's own id, positive) */
  id: number;
  threadId: number;
  messageId: number;
  /** its place among the message's items (a wanted item has none: -1) */
  item: number;
  kind: string;
  text: string;
  /** YYYY-MM-DD */
  day: string;
  /** a wanted item's quote from its message (its words, kind and day can repeat there: "Spin class" twice); absent otherwise */
  quote?: string;
}

/**
 * Plan 420: a row the person decided (Done, Remove, Hand to…), as its past act goes up to their other devices: its identity,
 * the state and when they left it so (`closedAt`), whom it went to, and its revision (a row changed since its page was read
 * writes nothing).
 */
export interface DecidedItem extends ItemIdentity {
  state: "done" | "dismissed";
  closedReason: string;
  closedAt: number;
  handedTo: HandedTo | null;
  revision: number;
}

/** Plan 420: a closing the person made (theirs, or a Hand to…), as opposed to one by mail, a reader or the other side */
export const decidedByPerson = (r: { state: string; closedReason: string | null }): boolean => (r.closedReason === "user" && (r.state === "done" || r.state === "dismissed")) || (r.closedReason === HANDED && r.state === "done");

/** Plan 320 §6: the due day a row is born with (`born_day`): the day it names, else its moment's local day. */
export const bornDayOf = (r: { dueAt: number; dueDay?: string | null }): string => r.dueDay || dayKeyOf(r.dueAt);

/**
 * Plan 210 (iteration 3): a request closed with the promise of yours that answered it (Done on the promise's row): it's
 * that promise's history line, not one of its own.
 */
export const ANSWERED_WITH_PROMISE = "promise";

/**
 * Plan 210 (iteration 4): a promise that only held a request ("let me check and get back to you"), closed once the request
 * is: the request's line says what happened, so it has none of its own.
 */
export const HELD_REQUEST_CLOSED = "held";

/** What an act changed, as it was before: Undo restores each row while its revision is still the act's. */
export interface ItemSnapshots {
  dated: readonly DatedSnapshot[];
  promises: readonly FollowupSnapshot[];
}

/**
 * Plan 145's reads and table, the part both stores share (`packages/db/src/today.ts`, `packages/idb/src/today.ts`). The
 * digest isn't exported, synced, searched or on MCP.
 */
export interface DigestStored {
  day: string;
  state: DigestState;
  /** checkpointed by batch: a restart goes on from what's done */
  items: DigestItem[];
  /** what's still to read, with a run underway */
  pending: DigestItem[];
  attempts: number;
  errorKind: string | null;
  /** how far arrivals had been read: the next digest starts after it, so nothing's lost or read twice (revision 8) */
  watermark: { at: number; id: number };
  model: string | null;
  provider: string | null;
  promptVersion: number | null;
  generatedAt: number | null;
}

/** A message a digest could list: its thread's newest, inbound, unread and automated, in the Inbox and not Social. */
export interface DigestFact {
  threadId: number;
  messageId: number;
  /** plan 211: an account whose AI or What matters is off gives the digest nothing */
  accountId: number;
  arrivedAt: number;
  lastDate: number;
  messageCount: number;
  from: string;
  /** plan 166: the sender's address, what "Not a newsletter" keeps out */
  fromEmail: string;
  subject: string;
  snippet: string;
  /** plan 261: the verification code the message carries */
  code: string | null;
}

/** How many of the newest waiting threads the rule reads: every count pays for this, and a window with more isn't a person's. */
export const NEEDS_WALK = 2000;

export interface WaitingRow {
  id: number;
  lastDate: number;
  /** plan 215: the conversation's `waiting_since` */
  waitingSince: number;
  from: string;
  subject: string;
  hasSent: boolean;
}

/**
 * Needs you: a waiting conversation they've written in, or the single new conversation from someone they've written to
 * who isn't themselves; never a calendar's answer. Plan 240: every waiting conversation of a sender they said to always show
 * (`shown`). Both stores come here, so they can't disagree.
 */
export function needsYou(rows: readonly WaitingRow[], known: (key: string) => { written: number; own: number } | undefined, shown: (key: string) => boolean = () => false): WaitingRow[] {
  const answerless = (r: WaitingRow) => CALENDAR_ANSWER_PREFIXES.some((p) => r.subject.toLowerCase().startsWith(p));
  const unanswered = new Map<string, number>();
  for (const r of rows) {
    if (r.hasSent || answerless(r)) continue;
    const key = addressKey(r.from);
    unanswered.set(key, (unanswered.get(key) ?? 0) + 1);
  }
  return rows.filter((r) => {
    if (answerless(r)) return false;
    if (r.hasSent) return true;
    const key = addressKey(r.from);
    if (shown(key)) return true;
    if (unanswered.get(key) !== 1) return false;
    const who = known(key);
    return who?.written === 1 && who.own !== 1;
  });
}

/**
 * Plan 204, the second panel round (plan 145's rule, tighter; Codex review): a current summary of the thread that gives the
 * reader no action and no question. Current: ready, from a prompt that says who has to act, valid, and generated after
 * every message the thread shows arrived (the caller checks that against `generated_at`: a write checks its sources in
 * its own transaction, while `through_message_id` moves when mail is queued, and a dropped request leaves it moved).
 * Anything else (missing, stale, malformed, older) says nothing.
 */
export function summaryAsksNothing(row: { state: string; prompt_version: number | null; body_json: string | null; generated_at: number | null } | null | undefined): boolean {
  if (!row || row.state !== "ready" || (row.prompt_version ?? 0) < SUMMARY_WHO_ACTS_SINCE || !row.body_json || row.generated_at == null) return false;
  try {
    const body = JSON.parse(row.body_json) as { summary?: unknown; items?: unknown };
    if (typeof body.summary !== "string" || !Array.isArray(body.items)) return false;
    return !body.items.some((i) => i && typeof i === "object" && ((i as { kind?: unknown }).kind === "action" || (i as { kind?: unknown }).kind === "question"));
  } catch {
    return false;
  }
}

/** Plan 240: a Show taken (`added` null: shown already), the sender's own mute it removed, the threads whose facts it recomputed. */
export type ShownAdded = { added: ShownSender | null; unmuted: DatedMute | null; threadIds: number[] } | "full";
/** Plan 240: a Stop taken (`removed` null: nothing, or another entry than the one named), the threads recomputed. */
export interface ShownRemoved {
  removed: ShownSender | null;
  threadIds: number[];
}

export interface TodayStore {
  /**
   * Plan 240: the senders always shown in What matters (at most `SHOWN_SENDERS_MAX`, newest first). Each change is one
   * command: the entry, the sender's own mute (`add` removes it), and their threads' facts (plan 17: a shown sender's newest
   * unanswered message waits), recomputed inline when few, else by the facts' sender job
   */
  shown: {
    list(): Promise<ShownSender[]>;
    /** `sync` (plan 348): the records layer's write for it, in the same transaction, when it was added */
    add(s: Omit<ShownSender, "key">, sync?: SyncChange | null): Promise<ShownAdded>;
    /**
     * `id`: only that entry (an Undo of its Show); `mute`: the sender mute that Show ended, put back in the same command
     * (an exact Undo, past the mutes' bound if it must: Codex code review). `sync` written only when it was removed
     */
    remove(key: string, id?: string, mute?: { name: string; at: number }, sync?: SyncChange | null): Promise<ShownRemoved>;
  };
  /** What needs you (`needsYou`), newest first, among the newest `NEEDS_WALK` waiting: plan 17's "a person" holds any plain address, and on real mail most of it was a bank's and a service's notices. `after` is the last id of the page before */
  /** `accounts` (plan 326): a space's conversations, its walk bounded within them */
  waitingPage(o: { now: number; after: { lastDate: number; id: number } | null; limit: number; accounts?: readonly number[] }): Promise<{ id: number; lastDate: number; /** why `needsYou` let it in: you've written in it (else: new, from someone you write to) */ hasSent: boolean; /** plan 215: its `waiting_since`, what Done and Later on its row name */ waitingSince: number }[]>;
  /** which of these threads the Inbox holds as waiting (a due follow-up may be one too: it counts once) */
  waitingAmong(threadIds: readonly number[], now: number): Promise<number[]>;
  /** how many `waitingPage` would walk: plan 145's own number (the Today perf gate's baseline) */
  needsCount(now: number): Promise<number>;
  /**
   * Plan 210 (iteration 2): of these threads, those whose rows may show: still here, and in neither Spam nor Trash (one read
   * for every item the count places; replaces plan 204's `countWith` thread arithmetic, which the projection now does)
   */
  liveAmong(threadIds: readonly number[]): Promise<Set<number>>;
  /**
   * Plan 210 (iteration 2): every dated item and promise, in any state, that belongs to one of these canonical items (keys,
   * `refKey`: the item itself and those whose `sameAs` is it). One indexed read a key: what an act on a merged row and a
   * history page resolve membership by
   */
  members(keys: readonly string[]): Promise<{ dated: DatedRow[]; promises: FollowupRow[] }>;
  /**
   * Plan 210 (iteration 2): duplicate membership and related details, as the backend's matcher found them. `same`: the item
   * is the same thing as `sameAs` (a canonical's key); `details`: the dated item is a detail of `detailOf`. Written only on
   * rows still open, and never over a membership already set (a canonical keeps its id as evidence arrives). How many it set
   */
  link(o: { same: readonly { item: ItemRef; sameAs: string }[]; details: readonly { id: number; detailOf: number }[] }): Promise<number>;
  /**
   * Plan 210 (iteration 2): an act on a row, on every item it is at once (Done, Remove, Later on a merged one), each at the
   * revision it was read at: all or none (null: one changed since). Each row's revision ups, as `dated.update` and
   * `followups.update` do; what comes back is what Undo puts back. `sync` (plan 320 §6): the records layer's write for the
   * person's act, in the same transaction, written only when it applied
   */
  act(changes: ItemChanges, sync?: SyncChange | null): Promise<ItemSnapshots | null>;
  /** Its Undo: every row only if none changed since (all or none; false: one had). `sync` (plan 320 §6): written only then */
  restore(snapshots: ItemSnapshots, sync?: SyncChange | null): Promise<boolean>;
  /**
   * Plan 210 (iteration 4, Change…): a new day and time on every item a row is, each at the revision it was read at and still
   * open, all or none (null: one changed or closed since); see `ScheduleChanges`. What comes back is what its Undo puts back
   */
  schedule(changes: ScheduleChanges, sync?: SyncChange | null): Promise<ScheduleSnapshots | null>;
  /** Its Undo: every field of every row back, only if none changed since (all or none; false: one had) */
  unschedule(snapshots: ScheduleSnapshots, sync?: SyncChange | null): Promise<boolean>;
  /**
   * Plan 320 §6: the identities of these items (dated, promise or wanted; those gone are left out), and of every item these
   * messages gave: one indexed read a message (each table's message index)
   */
  identities(o: { refs?: readonly { source: ItemIdentity["source"]; id: number }[]; messageIds?: readonly number[] }): Promise<ItemIdentity[]>;
  /**
   * Plan 420: one source's rows the person closed (`decidedByPerson`) at or after `since`, the newest closing first (then the
   * higher id), strictly after `after`, at most `limit`: a walk of their own index (SQL v98's `*_decided`, IndexedDB's closed
   * order), never a sort or a scan of the rest
   */
  decided(o: { source: ItemIdentity["source"]; since: number; after: ClosedAt | null; limit: number }): Promise<DecidedItem[]>;
  /** of these messages, those that qualify; `arrivedAt` also for those that don't is what a walk stops on */
  digestFacts(messageIds: readonly number[]): Promise<{ facts: DigestFact[]; oldest: number | null }>;
  /** of these listed threads, how many are still as a digest would act on them: in the Inbox and unread */
  digestLive(threadIds: readonly number[]): Promise<number[]>;
  /** of these listed threads, those still in the Inbox but read: opened, so a digest leaves them (plan 161) */
  digestRead(threadIds: readonly number[]): Promise<number[]>;
  /** of these messages, those still stored */
  messagesHere(messageIds: readonly number[]): Promise<number[]>;
  /** plan 166: each stored message's sender address, by its id (a digest stored before items carried it) */
  senders(messageIds: readonly number[]): Promise<Map<number, string>>;
  /**
   * Plan 210 (iteration 3): each stored message's sender, name and address, by its id: What matters' row names its own
   * item's sender, not its conversation's latest. One read for the rows a list shows
   */
  fromOf(messageIds: readonly number[]): Promise<Map<number, { name: string; email: string }>>;
  /** plan 215: Done and Later on a conversation waiting on you */
  waiting: WaitingActsStore;
  digest: {
    get(day: string): Promise<DigestStored | null>;
    /** the newest at or before this day */
    latest(day: string): Promise<DigestStored | null>;
    /** pending, in one unit: two wake-ups can't both begin it. False: there's a row already */
    begin(day: string, watermark: { at: number; id: number }, pending: readonly DigestItem[], clearGeneration: number): Promise<boolean>;
    /** a batch done, or the last. Refused when cleared since */
    write(row: DigestStored, clearGeneration: number): Promise<boolean>;
    pendingDays(): Promise<string[]>;
    /** at most the 14 days kept */
    all(): Promise<DigestStored[]>;
    prune(keepFrom: string): Promise<void>;
    clear(): Promise<void>;
    clearGeneration(): number;
  };
}
