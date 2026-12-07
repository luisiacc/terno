import { FORWARD_FILTER_LAG_MS, forwardAddresses, type Address, type CategoryForward, type ForwardRuleKind, type ForwardRuleRef, type FilterRule } from "@terno/core";
import type { AddedBy } from "./types";

/**
 * Plan 116's forwards, the part both stores share: what a rule's stored
 * state is, which category memberships make new mail go, and the row shape.
 * The SQL (`packages/db/src/forwards.ts`) and IndexedDB
 * (`packages/idb/src/forwards.ts`) adapters keep the same tables:
 *
 * - `forward_eligible`: new mail (live sync, under 3 days old, not mine),
 *   written by the ingest that inserted it; gone after FORWARD_ELIGIBLE_MS
 * - `forwards`: one row per (message, rule), the 10 s wait, the cap's hold,
 *   the sends it queued
 * - `forward_recipients`: one row per (message, address): a message goes to
 *   an address once, whatever rules name it
 */

/** A rule's state, stored with it (`categories.forward_json`, `filters.forward_json`). */
export interface ForwardRuleState {
  /** a category's addresses (a filter's are in its forward action) */
  addresses?: Address[];
  enabled: boolean;
  /** bumped when the addresses change or it is turned on: forwards waiting under an older one never go */
  rev: number;
  /** when it was last turned on: mail that arrived before isn't its */
  since: number;
  /** "Keep forwarding" until then: the cap doesn't hold its forwards */
  approvedUntil: number;
  /** a filter's addresses as compared (lowercased, in order) */
  key?: string;
}

export function readRuleState(json: unknown): ForwardRuleState | null {
  if (typeof json !== "string" || !json) return null;
  try {
    const v = JSON.parse(json) as Partial<ForwardRuleState>;
    if (typeof v.rev !== "number" || typeof v.since !== "number") return null;
    return { addresses: Array.isArray(v.addresses) ? v.addresses : undefined, enabled: v.enabled === true, rev: v.rev, since: v.since, approvedUntil: typeof v.approvedUntil === "number" ? v.approvedUntil : 0, key: typeof v.key === "string" ? v.key : undefined };
  } catch {
    return null;
  }
}

const keyOf = (list: readonly Address[]) => list.map((a) => a.email.toLowerCase()).join("\n");

/**
 * A category's trigger after the user saved it: null when it has no
 * addresses; a new revision (and `since`) when the addresses changed or it
 * was turned on, so what waited under the old one is cancelled.
 */
export function nextCategoryState(prev: ForwardRuleState | null, forward: CategoryForward | null, now: number): ForwardRuleState | null {
  const addresses = forwardAddresses(forward?.addresses ?? []);
  if (!addresses.length) return null;
  const enabled = forward?.enabled !== false;
  const changed = !prev || keyOf(prev.addresses ?? []) !== keyOf(addresses);
  const turnedOn = enabled && !prev?.enabled;
  if (!changed && !turnedOn) return { ...prev!, addresses, enabled };
  return { addresses, enabled, rev: (prev?.rev ?? 0) + 1, since: changed || turnedOn ? now : prev!.since, approvedUntil: 0 };
}

/** The forward action of a rule (a filter has at most one). */
export function forwardAction(rule: FilterRule): { type: "forward"; to: Address[] } | null {
  return (rule.actions.find((a) => a.type === "forward") as { type: "forward"; to: Address[] } | undefined) ?? null;
}

/**
 * A filter's state after it was saved: null without a forward action; a new
 * revision when its addresses changed, it gained the action, or the filter
 * was turned on. Saving it again from the builder resumes a paused one.
 */
export function nextFilterState(prev: ForwardRuleState | null, rule: FilterRule, filterEnabled: boolean, wasEnabled: boolean, now: number): ForwardRuleState | null {
  const action = forwardAction(rule);
  if (!action) return null;
  const key = keyOf(forwardAddresses(action.to));
  if (prev && prev.key === key && prev.enabled && (wasEnabled || !filterEnabled)) return prev;
  return { enabled: true, rev: (prev?.rev ?? 0) + 1, since: now, approvedUntil: 0, key };
}

/** Whether a rule's waiting forwards may go: it exists, is on, and is the revision they were made under. */
export function ruleCurrent(state: ForwardRuleState | null, rev: number, filterEnabled = true): boolean {
  return Boolean(state && state.enabled && filterEnabled && state.rev === rev);
}

/**
 * Whether a thread's membership in a category makes a new message there go:
 * - the thread was there before the message arrived (a reply in a filed conversation)
 * - Terno filed it as it arrived: a filter, the engine (auto); or a suggestion the user accepted
 * - an agent filed it, when agents may send
 * - the user filed this one conversation by hand (`filed`); a bulk filing or an undo never
 */
export function membershipForwards(m: { addedBy: AddedBy; addedAt: number }, arrivedAt: number, o: { filed: boolean; agentFiles: boolean }): boolean {
  if (m.addedAt < arrivedAt) return true;
  // a filter's or the engine's filing as the mail (or its body) came in; applying a filter to it later is a bulk filing
  if ((m.addedBy === "filter" || m.addedBy === "auto") && m.addedAt <= arrivedAt + FORWARD_FILTER_LAG_MS) return true;
  if (m.addedBy === "suggestion") return true;
  if (m.addedBy === "agent") return o.agentFiles;
  return o.filed;
}

/** Plan 321 §5: a forward's send op names its forward in its target (`target_json.forward`), so the ops worker can tell it. */
export interface ForwardSendRef {
  id: number;
  chunk: number;
}

/** the forward a send op's target names, or null (an ordinary send) */
export function forwardOfTarget(targetJson: string): ForwardSendRef | null {
  try {
    const f = (JSON.parse(targetJson) as { forward?: unknown }).forward as Partial<ForwardSendRef> | undefined;
    return f && Number.isSafeInteger(f.id) && Number.isSafeInteger(f.chunk) ? { id: f.id!, chunk: f.chunk! } : null;
  } catch {
    return null;
  }
}

/**
 * Plan 321 §5: an ingest's receive times (the mail server's, `IncomingMessage.receivedAt`) by account and provider id,
 * for the eligibility marks it writes; mail whose provider didn't say one has none.
 */
export function receivedTimes(batch: readonly { accountId: number; providerMsgId: string | null; receivedAt?: number }[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const m of batch) if (m.providerMsgId !== null && m.receivedAt !== undefined && Number.isSafeInteger(m.receivedAt)) out.set(receivedKey(m.accountId, m.providerMsgId), m.receivedAt);
  return out;
}

export const receivedKey = (accountId: number, providerMsgId: string) => `${accountId}\u0000${providerMsgId}`;

/**
 * A forward's send cancelled before it went (ops.cancelForwardOp): its part never goes (null). Nothing of it went: the
 * forward is cancelled; another part was queued: it stays queued, partly sent.
 */
export function withoutSend(opIds: readonly (string | null)[], opId: string): { opIds: (string | null)[]; cancelled: boolean } {
  const next = opIds.map((id) => (id === opId ? null : id));
  return { opIds: next, cancelled: next.every((id) => id === null) };
}

/** plan 321 §5: an account's marks received up to `after` that this device doesn't plan (see `plan`) */
export interface ForwardFloor {
  accountId: number;
  after: number;
}

/**
 * A person's own filing of one conversation (plan 116's "filed by hand"), with the categories it added there: only those
 * categories' forwards count it (plan 321's code review, A3: another category's, or a filter's, never rides on it)
 */
export interface ForwardFiling {
  threadId: number;
  categoryIds: readonly number[];
}

/** whether a filing counts for a rule: a category's, among the categories the person filed that conversation into */
export function filedFor(filed: ReadonlyMap<number, ReadonlySet<number>>, threadId: number, rule: ForwardRuleRef): boolean {
  return rule.kind === "category" && filed.get(threadId)?.has(rule.id) === true;
}

/** `filed` by thread, for `filedFor` */
export function filingsByThread(filed: readonly ForwardFiling[] | undefined): Map<number, Set<number>> {
  const out = new Map<number, Set<number>>();
  for (const f of filed ?? []) {
    const set = out.get(f.threadId) ?? new Set<number>();
    for (const id of f.categoryIds) set.add(id);
    out.set(f.threadId, set);
  }
  return out;
}

/** what a page of a take-over's backlog found (see `backlog`) */
export interface ForwardBacklog {
  messages: number;
  first: number | null;
  last: number | null;
  made: ForwardRow[];
  /** the cursor of the next page (`after`); null: the scan reached the last mark */
  next: number | null;
}

/** a backlog page scans this many marks unless the caller says (one bounded transaction) */
export const BACKLOG_PAGE = 500;

export type ForwardRowState = "waiting" | "held" | "sending" | "queued" | "cancelled" | "failed";

export interface ForwardRow {
  id: number;
  messageId: number;
  threadId: number;
  accountId: number;
  ruleKind: ForwardRuleKind;
  ruleId: number;
  rev: number;
  /** the rule's addresses when it was made; once claimed, the ones this forward owns */
  to: Address[];
  state: ForwardRowState;
  dueAt: number;
  /** waiting for the original's files until then (null: not waiting for them) */
  filesUntil: number | null;
  filesMissing: boolean;
  /** one per send (forwardChunks), null until it is queued */
  opIds: (string | null)[];
  /** an i18n key: why Terno cancelled it or it failed */
  reason: string | null;
  createdAt: number;
  claimedAt: number | null;
  at: number;
}

/** A rule past its cap and what it holds. */
export interface ForwardHold {
  rule: ForwardRuleRef;
  count: number;
  held: number;
}

/** What claiming a due forward found. */
export type ForwardClaim =
  | { kind: "go"; row: ForwardRow; chunks: Address[][]; filesMissing: boolean }
  | { kind: "held"; row: ForwardRow }
  | { kind: "cancelled"; row: ForwardRow }
  /** not due, or not waiting (cancelled, claimed by another turn) */
  | { kind: "none" };

export interface ForwardsStore {
  /** any rule that forwards (an enabled category trigger, an enabled filter with a forward action): ingest marks new mail only then */
  active(): Promise<boolean>;
  /** a category's trigger (null: none); cancels its waiting and held forwards when it changes; null when the category is gone */
  setCategory(categoryId: number, forward: CategoryForward | null, now: number, sync?: import("./sync-records").SyncChange | null): Promise<{ changed: boolean } | null>;
  /**
   * New forwards for eligible messages (by message or by thread) whose rules
   * match them now, due in FORWARD_DELAY_MS. `filed`: conversations the user
   * filed one at a time, with the categories that filing added (only those
   * categories' forwards count it); `agentFiles`: an agent's filing counts
   * (agents may send).
   */
  plan(p: { messageIds?: readonly number[]; threadIds?: readonly number[]; filed?: readonly ForwardFiling[]; agentFiles: boolean; now: number; /** plan 321 §5: accounts whose forwards this device may not plan now (another device is their home, or it's past its hour) */ skipAccounts?: readonly number[]; /** plan 321 §5: a rule a device holding the account hasn't approved for it (as it is now): not planned for that account's mail */ skipRules?: readonly (ForwardRuleRef & { accountId: number })[]; /** plan 321 §5: an account's marks received up to `after` (a mark's own time when none) aren't this device's to plan: the old home's, or put to the person, after a take-over or a move; a person's own filing of the conversation (`filed`) still counts, for the categories it added */ floors?: readonly ForwardFloor[] }): Promise<ForwardRow[]>;
  /**
   * Plan 321 §5, a take-over: forwards for the account's marked mail received in [from, to) (the mark's own time when the
   * provider gave none), never more than FORWARD_MAX_AGE_MS ago, **past plan 116's live-only gates**: a category's rule
   * where the thread is in it now (whoever filed it, whenever), a filter's where it matched the message (whenever), each
   * against the rule's `since`. With `filedAfter` (this device's clock), only mail a forwarding category took in after
   * then (another device's filing while the home was away). A message with a forward of that rule here already is left.
   * `plan: false` only counts: how many messages, and their earliest and latest receive times.
   * In pages (plan 321's code review, A15): one transaction scans at most `limit` marks (BACKLOG_PAGE) by message id
   * after `after`, and answers for that page only, with the cursor of the next (`next`, null at the end); the caller
   * adds the pages up and yields between them.
   */
  backlog(p: { accountId: number; from: number; to: number; filedAfter?: number; now: number; skipRules?: readonly (ForwardRuleRef & { accountId: number })[]; plan: boolean; after?: number; limit?: number }): Promise<ForwardBacklog>;
  /** Plan 321 §5, a planned move: the latest receive time of the account's marks (null: none), its home's hand-over point */
  markedThrough(accountId: number): Promise<number | null>;
  /**
   * Plan 321's final review (A2), a planned move: the latest receive time of the account's marks with a forward that went
   * or was decided here (cancelled, failed, or a send of it settled; null: none). A hand-over point before it isn't whole:
   * the new home would forward that message again.
   */
  settledThrough(accountId: number): Promise<number | null>;
  /** Plan 321 §5, a planned move's boundary: the newest mark's message id (0: none); marks made later have larger ids */
  lastMark(): Promise<number>;
  /** eligible messages after `after` (by id), for the sweep at start */
  eligiblePage(now: number, after: number, limit: number): Promise<number[]>;
  /** waiting, held, sending and queued, and what settled lately (newest first, at most `limit`) */
  list(now: number, limit: number): Promise<ForwardRow[]>;
  /** rules holding forwards (the questions) */
  holds(now: number): Promise<ForwardHold[]>;
  /** what to work on now, soonest first: waiting ones that are due, and claimed ones not all queued yet (`after`: the page's last) */
  work(now: number, limit: number, after?: { dueAt: number; id: number }): Promise<ForwardRow[]>;
  /** how many wait their 10 s now (the notice says it; the windows' list is bounded) */
  waitingCount(): Promise<number>;
  /** the notice's Cancel: every forward still waiting that was made by then (id ≤ upTo), shown or not */
  cancelWaiting(upTo: number, now: number): Promise<number>;
  /** the original's files are here: forwards of these messages (or of these threads') waiting for them go now */
  filesReady(p: { messageIds?: readonly number[]; threadIds?: readonly number[] }, now: number): Promise<number>;
  /**
   * when there is something to do next (null: nothing): the soonest due waiting forward, or a held one's expiry; the
   * waiting forwards of `skipAccounts` aren't counted (plan 321: they wait for the home to confirm, never a timer)
   */
  nextDue(o?: { skipAccounts?: readonly number[] }): Promise<number | null>;
  /** plan 321: a rule's forwarding `since` as another device's record has it (false: it has no forward state) */
  setSince(rule: ForwardRuleRef, since: number): Promise<boolean>;
  /** a rule is gone (a filter or a category deleted): what it waits or holds is cancelled (an id may be used again) */
  ruleGone(rule: ForwardRuleRef, now: number): Promise<number>;
  /** the user's Cancel: those still waiting or held */
  cancel(ids: readonly number[], now: number): Promise<ForwardRow[]>;
  /**
   * A due forward, fenced in one transaction: its rule is current, the mail
   * is still in the category and not in Spam or Trash, the cap allows it
   * (else it is held), and the addresses no other forward of this message
   * owns are claimed for it. `filesMissing`: it goes without some files.
   */
  claim(id: number, now: number, o: { filesMissing: boolean; own: readonly string[] }): Promise<ForwardClaim>;
  /** a waiting forward waits for its files until `until` */
  waitForFiles(id: number, until: number, now: number): Promise<boolean>;
  /** a claimed forward a send of which can't be queued, ever: failed (nothing queued) or partly sent (the rest stays unsent) */
  fail(id: number, reason: string, now: number): Promise<void>;
  /** the user's Retry of a failed forward whose sends all failed before anything went: it waits again */
  retry(id: number, now: number, failedOps: readonly string[]): Promise<ForwardRow | null>;
  /** "Keep forwarding": no hold for FORWARD_APPROVAL_MS; its held forwards wait their 10 s */
  approve(rule: ForwardRuleRef, now: number): Promise<number>;
  /** "Stop": the rule is turned off (a filter keeps its other actions) and what it holds or waits is cancelled */
  stop(rule: ForwardRuleRef, now: number): Promise<number>;
  /**
   * drops what is no longer needed: old eligibility, settled history, held past FORWARD_HELD_MS (cancelled);
   * `keepAccounts` (plan 321 §5: accounts with a synced forward) keep their marks FORWARD_TAKEOVER_MS
   */
  prune(now: number, o?: { keepAccounts?: readonly number[] }): Promise<{ cancelled: number }>;
  /**
   * Plan 321 §5, the home's sent-through time: the receive time of the account's earliest marked message not finished
   * (a forward of it waiting, held, being queued, or queued with a send not settled; with `bodies`, one whose body
   * hasn't arrived), the mark's own time when the provider gave none; null when everything marked is finished.
   * `unplannedAfter` (a mark's message id, `lastMark`): the account's marks made after it are unfinished too, whatever
   * their forwards (this device stopped planning there: a planned move's drain, a hold).
   */
  unfinishedSince(accountId: number, o: { bodies: boolean; unplannedAfter?: number }): Promise<number | null>;
  /**
   * Plan 321 §5: another device is the account's home now: its forwards waiting or held are cancelled (`reason`), one
   * being queued stops there (partly sent, or cancelled when nothing went), and the sends queued and not settled are
   * returned for ops.cancelForwardOp.
   */
  leaveHome(accountId: number, reason: string, now: number): Promise<{ cancelled: number; opIds: string[] }>;
  /** a forward by id */
  get(id: number): Promise<ForwardRow | null>;
}

export type { CategoryForward };
