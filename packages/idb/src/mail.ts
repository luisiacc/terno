import { nativePrefs } from "@terno/core";
import { categoryReferenceCeiling, nextCategoryId, reserveCategoryIds } from "./category-identities";
import { keepCancel } from "./scheduled";
import type { ClosedOrder } from "./closed-order";
import { bodyCode, codeSubject, incomingCode, makeSnippet, readRuleState, storedReply } from "@terno/store";
import { saveFilterForward } from "./forwards";
import { folderPage, folderScopeIds, folderUnreadCounts, oneFolderFolders, refreshFolders } from "./folders";
import { placeMessage } from "./message-folders";
import { requireGmailRefresh, opAdmitter, ThreadMerges, type OpAdmission } from "@terno/store";
import { actionTargets, assetError, checkOwnerClaim, flagScope, isLocationAction, undoTarget, linkAssets, oneFolderFlags, oneFolderPerMessage, reaffirmFlagIntent, restoreDestination, restoreLocationOps, restoreOneFolderOps, sameLocation, samePlace, validateAssets, MOVE_TO_FOLDER, RETURN_TO, type MoveToFolderPayload, type ReturnToPayload } from "@terno/store";
import { RpcError } from "@terno/core/rpc";
import { L } from "@terno/i18n";
import { idbAssets, replaceAttachments } from "./attachments";
import {
  LIST_FILTERS,
  addressKey,
  canonicalEmail,
  canonicalMessageId,
  correspondentKeys,
  threadFacts,
  waitingCutoff,
  type FactContext,
  type FactRow,
  listFilterOf,
  type ListFilter,
  accountPrefs,
  baseSubject,
  forwardExcludedJson,
  BODY_TAIL_TOKENS,
  emailDomain,
  evaluateRule,
  ruleNeedsBody,
  ruleReadsBody,
  featuresFromBlob,
  normalizeText,
  trailingTokens,
  type Account,
  type AccountKind,
  type AccountPatch,
  type AccountPrefs,
  type AccountSyncState,
  type Address,
  type AttachmentInfo,
  type Category,
  type CategoryColor,
  type CategoryPatch,
  categoryColor,
  type Counts,
  filterState,
  sameFilterState,
  type Filter,
  type FilterRule,
  type FilterSave,
  type MessageDetail,
  type OpState,
  type RuleMessage,
  type ThreadAction,
  type ThreadSummary,
  type UserActionKind,
  type View,
  type SearchView,
  cleanFromName,
  storedAddresses,
  unsubscribeJson,
  pickUnsubscribeMessage,
  UNSUBSCRIBE_LOOKBACK,
  withAccountPrefs,
  patchesAccountPrefs,
  categoryAction,
  categoryOf,
  categoryOfJson,
  CATEGORY_ACTIONS,
  isCategoryAction,
  categoriesOf,
  tabsOf,
  TAB_CODE,
  tabRef,
  threadTabState,
  COUNTED_VIEWS,
  viewRef,
  type MessageCategory,
  type TabMessage,
  parseHandoff,
  draftChecksSchema,
  draftSignatureSchema,
} from "@terno/core";
import { accountScope, inAccountScope, isAccountKind, type AccountScope, type InboxPartCounts } from "@terno/core";
import type { OwnerIdentity } from "@terno/core/rpc";
import { acceptFlagObservation, bindFlagTarget, flagObservationValid, localFlagIntent, settleFlagEffects, type FlagObservation } from "@terno/store";
import { bindIdbPromotedFlags, idbFlags } from "./flag-intents";
import { AWAITING_AUTH, AWAITING_HOME, AWAITING_NETWORK, AWAITING_IDENTITY, DEFERRED_RETRY_MS, keepInPage, mergeAccountIds, mergeAccountPages, REF_PROBE_ROWS, referenceProbe, sentOrdered, sharesReferences, operationFlagFields, type LocalFlagField, type OpPark, type DraftInput, type DraftRow, type IncomingMessage, type InboxPartScope, type ListParams, type ModelDelta, type OpRow, type OwnerClaim, type MessageState, type Page, type ScopeParams, type SearchMessageDoc, type SearchThreadDoc, type StoredThreadDetail } from "@terno/store";
import type { MemDb, Row, Table } from "./mem";
import { accountsOutOfInbox, hiddenCategories, tabHiddenTest } from "./inbox-hidden";
import { answeredThreads, factsReady, noteSentMail, ownAddresses, ownMailChanged, recomputeContext, referencesOfOwn, type FactsQueue } from "./facts";
import { mergeReminder } from "./reminders";
import { mergePin } from "./pins";
import { mergeSyncThread } from "./sync-records";
import { mergeFollowups } from "./followups";
import { mergeDated } from "./dated";
import { noteRouteEvidence, type RouteContext } from "./routes";
import { mergeWanted } from "./what-matters";
import { mergeSummaries } from "./ai-summaries";

/**
 * The store commands' building blocks, ported from packages/db (same names,
 * same semantics, same columns) onto the in-memory tables. Booleans are 0/1
 * and JSON columns are strings, as in SQLite, so each function reads like
 * the SQL it mirrors; the conformance suite holds both to one contract.
 */

export type R = Row & Record<string, any>;

export interface Ctx {
  db: MemDb;
  uuid(): string;
  order: ThreadOrder;
  /** the same order, per quick filter (unread, attachments, starred): a filtered page never walks the threads it leaves out */
  filterOrders: Record<ListFilter, ThreadOrder>;
  /** plan 391: Sent's threads by the last you sent (`sentKey`) */
  sentOrder: ThreadOrder;
  /** plan 210: closed items and closed promises of yours by closing time (SQLite's `dated_closed` and `followups_closed`) */
  closedOrders: {
    dated: ClosedOrder;
    followups: ClosedOrder;
    /** plan 215: a waiting conversation's Done by `(at, message_id)` */
    waiting: ClosedOrder;
    /** plan 420: each table's rows the person closed (SQLite v98's `*_decided`), for their past acts' upload */
    decided: { dated: ClosedOrder; promise: ClosedOrder; wanted: ClosedOrder };
  };
  scopes: ScopeIndex;
  /** plan 17: the threads whose facts the backfill hasn't computed yet */
  facts: FactsQueue;
  /** plan 419: the threads whose newsletter fact it hasn't worked out yet */
  newsletters: FactsQueue;
  /** plan 419: the Inbox's newsletters by recency (SQLite's `threads_news_date`): Newsletters never walks the rest */
  newsletterOrder: ThreadOrder;
  /** the late tables (messages…) are in: until then a thread's messages read as none (plan 64: spam mail isn't known yet) */
  late?: { loaded: boolean };
  /** a message's stored body: written by this command, read ahead of it, or absent; throws if it wasn't read ahead */
  body(messageId: number): { body_text: string | null; body_html: string | null; body_preview?: string | null; capture_id?: string | null } | null;
  bodyProjection?: (capture: string) => Pick<SearchMessageDoc, "body" | "bodyTokenParts" | "releaseBody">;
  bodyTest?: (capture: string, op: import("@terno/core").TextOp, value: string, prefix?: boolean) => boolean;
}

export const T = (c: Ctx, name: string): Table<R> => c.db.table<R>(name);

/**
 * Each quick filter's test on a thread row (the SQL store's partial index
 * predicates). Waiting's is every thread that waits at all: the window is
 * applied where `now` is known (inWindow), on these orders and ids.
 */
export const FILTER_TEST: Record<ListFilter, (t: Record<string, unknown> | null | undefined) => boolean> = {
  unread: (t) => ((t?.unread_count as number | undefined) ?? 0) > 0,
  people: (t) => t?.person === 1,
  waiting: (t) => t?.waiting_since != null,
  attachments: (t) => t?.has_attachments === 1,
  starred: (t) => t?.is_starred === 1,
};

/** The Waiting filter's window at `now` (plan 17 §2.4): the caller's clock, never read here. */
function waitingFrom(now: number | undefined): number {
  if (now === undefined) throw new Error("the Waiting filter needs the caller's clock (now)");
  return waitingCutoff(now);
}

// ───────────────────────────── recency order ─────────────────────────────

/**
 * Threads by (last_date DESC, id DESC): the order every list and search
 * page walks. Kept current from row changes (undo included): a few changes
 * are placed by binary search, many (an import slice) re-sort once. With
 * `keep`, only the threads it accepts (the unread filter's order): a thread
 * crossing it is placed or taken out like a date change. With `date`, another
 * date than `last_date` (plan 391: Sent's, the last you sent).
 */
export class ThreadOrder {
  private ids: number[] = [];
  private readonly lastDate = new Map<number, number>();
  private readonly pending = new Set<number>();
  /** rows loaded before this order existed: sort them all once */
  private stale = true;

  constructor(
    db: MemDb,
    private readonly keep: (row: R) => boolean = () => true,
    private readonly date: (row: R) => number = (row) => row.last_date as number,
  ) {
    db.onRow((table, row, prev) => {
      if (table !== "threads") return;
      const id = (row ?? prev)!.id as number;
      if (row && prev && date(row) === date(prev) && keep(row) === keep(prev)) return;
      this.pending.add(id);
    });
  }

  private cmp = (a: number, b: number) => this.lastDate.get(b)! - this.lastDate.get(a)! || b - a;

  private position(id: number): number {
    let lo = 0;
    let hi = this.ids.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.cmp(this.ids[mid]!, id) < 0) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  /** the order needs no sort to be current (built, a few changes pending): walking it costs only the walk */
  get ready(): boolean {
    return !this.stale && this.pending.size <= 64;
  }

  /** the order, brought up to date with the rows */
  current(threads: Table<R>): readonly number[] {
    if (this.pending.size === 0 && !this.stale) return this.ids;
    if (this.stale || this.pending.size > 64) {
      this.stale = false;
      this.lastDate.clear();
      this.ids = [];
      for (const t of threads.all()) {
        if (!this.keep(t)) continue;
        this.lastDate.set(t.id, this.date(t));
        this.ids.push(t.id);
      }
      this.ids.sort(this.cmp);
    } else {
      for (const id of this.pending) {
        if (this.lastDate.has(id)) {
          const at = this.position(id);
          if (this.ids[at] === id) this.ids.splice(at, 1);
          else this.ids.splice(this.ids.indexOf(id), 1);
          this.lastDate.delete(id);
        }
        const row = threads.get(id);
        if (!row || !this.keep(row)) continue;
        this.lastDate.set(id, this.date(row));
        this.ids.splice(this.position(id), 0, id);
      }
    }
    this.pending.clear();
    return this.ids;
  }

  /** index of the first thread strictly after the keyset cursor */
  after(threads: Table<R>, cursor: { lastDate: number; id: number }): number {
    const ids = this.current(threads);
    let lo = 0;
    let hi = ids.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      const d = this.lastDate.get(ids[mid]!)!;
      // still at or before the cursor: (d, id) >= (cursor) in DESC order means d > lastDate or (d == lastDate and id >= cursor.id)
      if (d > cursor.lastDate || (d === cursor.lastDate && ids[mid]! >= cursor.id)) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }
}

// ───────────────────────────── scope pages ─────────────────────────────

/**
 * Ascending thread ids, and each category's member thread ids ascending:
 * what "select all N" pages seek into (binary search past the last id, then
 * forward until the page is full). Built on first use and dropped when ids
 * come or go (an update to a row keeps them), so pages never rescan and
 * re-sort the mailbox.
 */
export class ScopeIndex {
  private threadIds: number[] | null = null;
  private readonly members = new Map<number, number[]>();
  /** plan 68: a folder's members ("account:key"), ascending (scopes), and newest first (pages): kept until they change */
  private readonly folderIds = new Map<string, { ids: number[]; changes: { gone: number | null; added: number | null }[] }>();
  private readonly folderIdBuilds = new Map<string, Generator<void, number[], void>>();
  /**
   * a folder's members newest first, kept across reads, a few changes placed by search (Codex R48: an arrival used to
   * throw the order away); built a few milliseconds a turn, in the background once a read asked for it, so no read
   * sorts a big folder whole (until then a read selects its page from the members)
   */
  private readonly folderDates = new Map<string, { order: Dated[]; changes: { was: Dated | null; is: Dated | null }[] }>();
  private readonly folderBuilds = new Map<string, Generator<void, Dated[], void>>();
  /** plan 68 (Codex R12): a folder's unread members newest first, kept across reads; a few changes placed by search */
  private readonly folderUnread = new Map<string, { order: Dated[]; changes: { was: Dated | null; is: Dated | null }[] }>();
  /** per quick filter, the matching ids ascending (a filtered "select all N" and its count): kept by the threads that cross */
  private readonly filtered = new Map<ListFilter, number[]>();
  private readonly crossed: Record<ListFilter, Set<number>> = { unread: new Set(), people: new Set(), waiting: new Set(), attachments: new Set(), starred: new Set() };

  constructor(db: MemDb) {
    db.onRow((table, row, prev) => {
      if (table === "threads") {
        if (!row || !prev) this.threadIds = null;
        for (const f of LIST_FILTERS) if (FILTER_TEST[f](row) !== FILTER_TEST[f](prev)) this.crossed[f].add((row ?? prev)!.id as number);
      } else if (table === "thread_folders") {
        const key = `${(row ?? prev)!.account_id}:${(row ?? prev)!.folder}`;
        // a member in or out: placed in the kept ascending ids by search, a few at a time (Codex R51: one used to throw
        // them away); an order being built from rows that just changed starts over
        if (!row || !prev) {
          const kept = this.folderIds.get(key);
          if (kept) {
            if (kept.changes.length >= 64) this.folderIds.delete(key);
            else kept.changes.push({ gone: row ? null : (prev!.thread_id as number), added: row ? (row.thread_id as number) : null });
          }
          this.folderIdBuilds.delete(key);
        }
        const dates = this.folderDates.get(key);
        const dw = prev ? { date: prev.last_date as number, id: prev.thread_id as number } : null;
        const di = row ? { date: row.last_date as number, id: row.thread_id as number } : null;
        if (dates && (dw?.date !== di?.date || dw?.id !== di?.id)) {
          if (dates.changes.length >= 64) this.folderDates.delete(key);
          else dates.changes.push({ was: dw, is: di });
        }
        // an order being built from rows that just changed starts over
        this.folderBuilds.delete(key);
        this.folderBuilds.delete(`u:${key}`);
        const unread = this.folderUnread.get(key);
        const was = prev?.unread ? { date: prev.last_date as number, id: prev.thread_id as number } : null;
        const is = row?.unread ? { date: row.last_date as number, id: row.thread_id as number } : null;
        if (unread && (was?.date !== is?.date || was?.id !== is?.id)) {
          // many at once (a folder marked read) is a rebuild on the next read, not a splice each
          if (unread.changes.length >= 64) this.folderUnread.delete(key);
          else unread.changes.push({ was, is });
        }
      } else if (table === "thread_categories") {
        const was = prev?.category_id as number | undefined;
        const is = row?.category_id as number | undefined;
        if (was !== undefined && (!row || is !== was)) this.members.delete(was);
        if (is !== undefined && (!prev || is !== was)) this.members.delete(is);
      }
    });
  }

  /** every thread id, ascending */
  threads(c: Ctx): readonly number[] {
    if (!this.threadIds) {
      const ids: number[] = [];
      for (const t of T(c, "threads").all()) ids.push(t.id as number);
      this.threadIds = ids.sort((x, y) => x - y);
    }
    return this.threadIds;
  }

  /** every thread id a filter keeps, ascending: a few crossings are placed by binary search, many (a bulk read) rebuild once */
  matching(c: Ctx, filter: ListFilter): readonly number[] {
    const threads = T(c, "threads");
    const crossed = this.crossed[filter];
    const test = FILTER_TEST[filter];
    let ids = this.filtered.get(filter);
    if (ids && crossed.size > 64) ids = undefined;
    if (!ids) {
      // A list may already have refreshed this filter: reuse its global members, copying before the ID sort.
      const order = c.filterOrders[filter];
      if (order.ready) ids = [...order.current(threads)];
      else {
        ids = [];
        for (const t of threads.all()) if (test(t)) ids.push(t.id as number);
      }
      ids.sort((x, y) => x - y);
      this.filtered.set(filter, ids);
    } else {
      for (const id of crossed) {
        const at = seekAfter(ids, id - 1);
        const listed = ids[at] === id;
        const keeps = test(threads.get(id));
        if (listed && !keeps) ids.splice(at, 1);
        else if (!listed && keeps) ids.splice(at, 0, id);
      }
    }
    crossed.clear();
    return ids;
  }

  /** every unread thread id, ascending */
  unread(c: Ctx): readonly number[] {
    return this.matching(c, "unread");
  }

  /**
   * plan 68: a folder's member thread ids, ascending, kept across changes; built a step at a time (in the background
   * once asked for: Codex R51, 500,000 sorted at once were 140 ms), null until then (a scope selects its page)
   */
  folder(c: Ctx, accountId: number, key: string): readonly number[] | null {
    const at = `${accountId}:${key}`;
    const kept = this.folderIds.get(at);
    if (kept) {
      for (const { gone, added } of kept.changes) {
        if (gone !== null) {
          const i = seekAfter(kept.ids, gone - 1);
          if (kept.ids[i] === gone) kept.ids.splice(i, 1);
        }
        if (added !== null) {
          const i = seekAfter(kept.ids, added - 1);
          if (kept.ids[i] !== added) kept.ids.splice(i, 0, added);
        }
      }
      kept.changes.length = 0;
      return kept.ids;
    }
    let steps = this.folderIdBuilds.get(at);
    if (!steps) {
      steps = idSteps(c, accountId, key);
      this.folderIdBuilds.set(at, steps);
      const mine = steps;
      const go = () => {
        if (this.folderIdBuilds.get(at) !== mine) return;
        if (!this.advanceIds(at, mine, 4)) setTimeout(go, 0);
      };
      setTimeout(go, 0);
    }
    return this.advanceIds(at, steps, readBudget(c, "folder", accountId, key)) ? this.folderIds.get(at)!.ids : null;
  }

  private advanceIds(at: string, steps: Generator<void, number[], void>, budgetMs: number): boolean {
    const until = performance.now() + budgetMs;
    for (;;) {
      const r = steps.next();
      if (r.done) {
        this.folderIdBuilds.delete(at);
        this.folderIds.set(at, { ids: r.value, changes: [] });
        return true;
      }
      if (performance.now() >= until) return false;
    }
  }

  /** plan 68: a folder's member thread ids, newest first (last date, then id: the list's order) */
  folderByDate(c: Ctx, accountId: number, key: string): readonly Dated[] | null {
    const at = `${accountId}:${key}`;
    const cached = this.folderDates.get(at);
    if (cached) {
      applyDated(cached);
      return cached.order;
    }
    // built a step at a time: what fits in this read, the rest in the background
    let steps = this.folderBuilds.get(at);
    if (!steps) {
      steps = datedSteps(c, accountId, key);
      this.folderBuilds.set(at, steps);
      const mine = steps;
      const go = () => {
        if (this.folderBuilds.get(at) !== mine) return;
        if (!this.advance(at, mine, 4)) setTimeout(go, 0);
      };
      setTimeout(go, 0);
    }
    // (a read gives a small folder a millisecond, done at once; a big one's goes on in the background alone, the read
    // selecting its page)
    return this.advance(at, steps, readBudget(c, "folder", accountId, key)) ? this.folderDates.get(at)!.order : null;
  }

  /** a build's steps for a few milliseconds; true once its order is kept */
  private advance(at: string, steps: Generator<void, Dated[], void>, budgetMs: number): boolean {
    return this.advanceInto(this.folderDates, at, at, steps, budgetMs);
  }

  private advanceInto(into: Map<string, { order: Dated[]; changes: { was: Dated | null; is: Dated | null }[] }>, build: string, at: string, steps: Generator<void, Dated[], void>, budgetMs: number): boolean {
    const until = performance.now() + budgetMs;
    for (;;) {
      const r = steps.next();
      if (r.done) {
        this.folderBuilds.delete(build);
        into.set(at, { order: r.value, changes: [] });
        return true;
      }
      if (performance.now() >= until) return false;
    }
  }

  /** plan 68 (Codex R12): a folder's unread member thread ids, newest first: sorted once, then kept as they change */
  folderUnreadByDate(c: Ctx, accountId: number, key: string): readonly Dated[] | null {
    const at = `${accountId}:${key}`;
    const cached = this.folderUnread.get(at);
    if (cached) {
      applyDated(cached);
      return cached.order;
    }
    // built like the folder's own order, a step at a time (Codex R49: sorted whole on the first Unread page)
    const build = `u:${at}`;
    let steps = this.folderBuilds.get(build);
    if (!steps) {
      steps = datedSteps(c, accountId, key, "unread");
      this.folderBuilds.set(build, steps);
      const mine = steps;
      const go = () => {
        if (this.folderBuilds.get(build) !== mine) return;
        if (!this.advanceInto(this.folderUnread, build, at, mine, 4)) setTimeout(go, 0);
      };
      setTimeout(go, 0);
    }
    return this.advanceInto(this.folderUnread, build, at, steps, readBudget(c, "unread", accountId, key)) ? this.folderUnread.get(at)!.order : null;
  }

  /** a category's member thread ids, ascending */
  category(c: Ctx, categoryId: number): readonly number[] {
    let ids = this.members.get(categoryId);
    if (!ids) {
      ids = T(c, "thread_categories").by("fk_category_id", categoryId).map((m) => m.thread_id as number).sort((x, y) => x - y);
      this.members.set(categoryId, ids);
    }
    return ids;
  }
}

/** what a read gives a folder's order build: a millisecond for a small one, nothing for a big one (its page is selected) */
function readBudget(c: Ctx, index: "folder" | "unread", accountId: number, key: string): number {
  return (T(c, "thread_folders").bucket(index, accountId, key)?.size ?? 0) > 20_000 ? 0 : 1;
}

/** a folder's member ids ascending, a step at a time: read out, sorted as typed runs, merged a pass at a time */
function* idSteps(c: Ctx, accountId: number, key: string): Generator<void, number[], void> {
  const memberships = T(c, "thread_folders");
  const list: number[] = [];
  for (const k of memberships.keysBy("folder", accountId, key)) {
    list.push(memberships.rows.get(k)!.thread_id as number);
    if (list.length % 5000 === 0) yield;
  }
  let from = Float64Array.from(list);
  const RUN = 16_384;
  for (let i = 0; i < from.length; i += RUN) {
    from.subarray(i, Math.min(i + RUN, from.length)).sort();
    yield;
  }
  let to = new Float64Array(from.length);
  for (let width = RUN; width < from.length; width *= 2) {
    for (let lo = 0; lo < from.length; lo += 2 * width) {
      const mid = Math.min(lo + width, from.length);
      const hi = Math.min(lo + 2 * width, from.length);
      let i = lo;
      let j = mid;
      let k = lo;
      while (i < mid && j < hi) {
        to[k++] = from[j]! < from[i]! ? from[j++]! : from[i++]!;
        if ((k & 0x3fff) === 0) yield;
      }
      while (i < mid) to[k++] = from[i++]!;
      while (j < hi) to[k++] = from[j++]!;
    }
    [from, to] = [to, from];
  }
  const out: number[] = [];
  for (let i = 0; i < from.length; i++) {
    out.push(from[i]!);
    if (i % 20_000 === 19_999) yield;
  }
  return out;
}

/** a kept order's changes placed by binary search */
function applyDated(cached: { order: Dated[]; changes: { was: Dated | null; is: Dated | null }[] }): void {
  for (const { was, is } of cached.changes) {
    if (was) {
      const i = datedPlace(cached.order, was);
      if (cached.order[i]?.id === was.id) cached.order.splice(i, 1);
    }
    if (is) {
      const i = datedPlace(cached.order, is);
      if (cached.order[i]?.id !== is.id) cached.order.splice(i, 0, is);
    }
  }
  cached.changes.length = 0;
}

/** a folder's members newest first, a step at a time: read out, then merge-sorted, a pause every few thousand */
function* datedSteps(c: Ctx, accountId: number, key: string, index: "folder" | "unread" = "folder"): Generator<void, Dated[], void> {
  const memberships = T(c, "thread_folders");
  let items: Dated[] = [];
  for (const k of memberships.keysBy(index, accountId, key)) {
    const r = memberships.rows.get(k)!;
    items.push({ date: r.last_date as number, id: r.thread_id as number });
    if (items.length % 5000 === 0) yield;
  }
  let to: Dated[] = Array.from({ length: items.length });
  let compared = 0;
  for (let width = 1; width < items.length; width *= 2) {
    for (let lo = 0; lo < items.length; lo += 2 * width) {
      const mid = Math.min(lo + width, items.length);
      const hi = Math.min(lo + 2 * width, items.length);
      let i = lo;
      let j = mid;
      let k = lo;
      while (i < mid && j < hi) {
        to[k++] = newestFirst(items[j]!, items[i]!) < 0 ? items[j++]! : items[i++]!;
        if (++compared % 2000 === 0) yield;
      }
      while (i < mid) to[k++] = items[i++]!;
      while (j < hi) to[k++] = items[j++]!;
    }
    [items, to] = [to, items];
  }
  return items;
}

/** a thread's place in a folder's order: its last date, then its id */
export interface Dated {
  date: number;
  id: number;
}
const newestFirst = (x: Dated, y: Dated) => y.date - x.date || y.id - x.id;

/** where `d` is, or goes, in a newest-first order */
function datedPlace(order: readonly Dated[], d: Dated): number {
  let lo = 0;
  let hi = order.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (newestFirst(order[mid]!, d) < 0) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** the first position in an ascending list holding a value greater than `after` */
export function seekAfter(ids: ArrayLike<number>, after: number): number {
  let lo = 0;
  let hi = ids.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (ids[mid]! <= after) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

// ───────────────────────────── settings ─────────────────────────────

export function getSetting<V>(c: Ctx, key: string, fallback: V): V {
  const r = T(c, "settings").get(key);
  return r ? (JSON.parse(r.value_json) as V) : fallback;
}

export function setSetting(c: Ctx, key: string, value: unknown): void {
  T(c, "settings").put({ key, value_json: JSON.stringify(value) });
}

// ───────────────────────────── ingestion ─────────────────────────────

export interface IngestResult {
  inserted: number[];
  updated: number[];
  touchedThreads: Set<number>;
  mergedThreads: Map<number, number>;
  bodyCompleted: number[];
  deltas: ModelDelta[];
}

export function recipientsText(to: Address[], cc: Address[], bcc: Address[]): string {
  return [...to, ...cc, ...bcc].map((a) => (a.name ? `${a.name} ${a.email}` : a.email)).join(" ");
}


/** plan 201: the canonical form, which links name messages by */
const normalizeMessageId = canonicalMessageId;

export function bodyTail(body: string | null): string {
  return body ? trailingTokens(body, BODY_TAIL_TOKENS).join(" ") : "";
}

const b = (v: boolean) => (v ? 1 : 0);

function newThread(c: Ctx, accountId: number, providerThreadId: string | null): number {
  const row: R = {
    id: undefined,
    account_id: accountId,
    provider_thread_id: providerThreadId,
    subject: "",
    snippet: "",
    last_date: 0,
    last_from_name: "",
    last_from_email: "",
    message_count: 0,
    unread_count: 0,
    has_attachments: 0,
    is_starred: 0,
    in_inbox: 0,
    has_sent: 0,
    sent_date: null,
    in_trash: 0,
    in_spam: 0,
    person: null,
    waiting_since: null,
  };
  T(c, "threads").insert(row);
  return row.id as number;
}

function resolveThread(c: Ctx, msg: IncomingMessage, rfcId: string | null, refs: string[], result: IngestResult): number {
  const threads = T(c, "threads");
  if (msg.providerThreadId) {
    const existing = threads.by("provider", msg.accountId, msg.providerThreadId)[0];
    if (existing) return existing.id;
    return newThread(c, msg.accountId, msg.providerThreadId);
  }
  const messages = T(c, "messages");
  const candidates = new Set<number>();
  // plan 259 (review round 4): another copy of this very message (Sent's and the received one) shares its conversation
  for (const ref of rfcId ? [...refs, rfcId] : refs) for (const m of messages.by("rfc", msg.accountId, ref)) candidates.add(m.thread_id);
  if (rfcId) for (const r of T(c, "message_refs").by("ref", msg.accountId, rfcId)) candidates.add(messages.get(r.message_id)!.thread_id);
  // plan 391: messages that share one of its references (replies to an original we don't hold), bounded, on an account
  // threaded by references
  if (sharesReferences(String(T(c, "accounts").get(msg.accountId)?.kind))) {
    const refRows = T(c, "message_refs");
    for (const ref of referenceProbe(refs)) {
      let read = 0;
      for (const k of refRows.keysBy("ref", msg.accountId, ref)) {
        if (read++ >= REF_PROBE_ROWS) break;
        candidates.add(messages.get(refRows.rows.get(k)!.message_id)!.thread_id);
      }
    }
  }
  if (candidates.size === 0) return newThread(c, msg.accountId, null);
  const sorted = [...candidates].sort((x, y) => x - y);
  const keep = sorted[0]!;
  for (const other of sorted.slice(1)) mergeThreads(c, keep, other, result);
  return keep;
}

export function adoptProviderThread(c: Ctx, threadId: number, accountId: number, providerThreadId: string, result?: IngestResult, deltas?: ModelDelta[]): number {
  const threads = T(c, "threads");
  const current = threads.get(threadId);
  if (!current || current.provider_thread_id === providerThreadId) return threadId;
  if (current.provider_thread_id) return threadId;
  const other = threads.by("provider", accountId, providerThreadId)[0];
  const res = result ?? { inserted: [], updated: [], touchedThreads: new Set<number>(), mergedThreads: new Map(), bodyCompleted: [], deltas: [] };
  if (other) {
    const [keep, drop] = other.id < threadId ? [other.id, threadId] : [threadId, other.id];
    threads.update(threads.get(drop)!, { provider_thread_id: null });
    mergeThreads(c, keep, drop, res);
    threads.update(threads.get(keep)!, { provider_thread_id: providerThreadId });
    if (!result) {
      recomputeThreads(c, [keep]);
      deltas?.push(...res.deltas);
    }
    return keep;
  }
  threads.update(current, { provider_thread_id: providerThreadId });
  return threadId;
}

const merges = new WeakMap<MemDb, ThreadMerges>();

/** this store's thread merges, for an export's id walk (plan 107, Codex code review round 17 #1) */
export function threadMerges(c: Ctx): ThreadMerges {
  let m = merges.get(c.db);
  if (!m) merges.set(c.db, (m = new ThreadMerges()));
  return m;
}

/** Moves `from` into `into`: messages, categories (the newest explicit decision per category wins), decisions. */
export function mergeThreads(c: Ctx, into: number, from: number, result: IngestResult): void {
  const messages = T(c, "messages");
  for (const m of messages.by("fk_thread_id", from)) messages.update(m, { thread_id: into });
  threadMerges(c).record(from, into);
  const examples = T(c, "cls_examples");
  const both = [...examples.by("fk_thread_id", into), ...examples.by("fk_thread_id", from)];
  const winners = new Map<number, R>();
  for (const e of both) {
    const other = winners.get(e.category_id);
    const newer = !other || e.at > other.at || (e.at === other.at && e.thread_id === into);
    const loser = newer ? other : e;
    if (newer) winners.set(e.category_id, e);
    if (!loser) continue;
    examples.delete(loser.thread_id, loser.category_id);
    result.deltas.push({
      op: "untrain",
      example: { categoryId: loser.category_id, label: loser.label > 0 ? 1 : -1, weight: loser.weight, at: loser.at, content: loser.content === 1, features: featuresFromBlob(loser.features) },
      key: [loser.thread_id, loser.category_id],
    });
  }
  // UPDATE OR IGNORE: rows whose new key already exists stay behind (and go with the thread)
  for (const e of examples.by("fk_thread_id", from)) if (!examples.has(into, e.category_id)) examples.update(e, { thread_id: into });
  const memberships = T(c, "thread_categories");
  for (const tc of memberships.by("fk_thread_id", from)) memberships.insert({ ...tc, thread_id: into });
  for (const [categoryId, e] of winners) if (e.label < 0) memberships.delete(into, categoryId);
  const decisions = T(c, "cls_decisions");
  for (const d of decisions.by("fk_thread_id", from)) if (!decisions.has(into, d.category_id)) decisions.update(d, { thread_id: into });
  mergeReminder(c, into, from);
  mergePin(c, into, from);
  mergeSyncThread(c, into, from);
  mergeSummaries(c, into, from);
  mergeFollowups(c, into, from);
  mergeDated(c, into, from);
  mergeWanted(c, into, from);
  // a draft goes with its conversation (plan 391: never left without one by a merge)
  const drafts = T(c, "drafts");
  for (const d of drafts.by("fk_thread_id", from)) drafts.update(d, { thread_id: into });
  T(c, "threads").delete(from);
  result.touchedThreads.delete(from);
  result.touchedThreads.add(into);
  result.mergedThreads.set(from, into);
}

/** Message ids are never reused (a high-water mark, like SQL's message_id_hwm). */
function messageIdAllocator(c: Ctx): { next(): number; persist(): void } {
  let hwm = Math.max(getSetting(c, "message_id_hwm", 0), T(c, "messages").highestKey());
  return { next: () => ++hwm, persist: () => setSetting(c, "message_id_hwm", hwm) };
}


export function findIngestMessage(c: Ctx, msg: Pick<IncomingMessage, "accountId" | "providerMsgId" | "rfcMessageId"> & { isDraft?: boolean }): R | undefined {
  const messages = T(c, "messages");
  const byProvider = msg.providerMsgId === null ? undefined : messages.by("provider", msg.accountId, msg.providerMsgId)[0];
  if (byProvider) return byProvider;
  // plan 259 (review round 4): a draft on the server is never a sent message's copy
  if (msg.isDraft || msg.providerMsgId?.startsWith("local:smtp:") || T(c, "accounts").get(msg.accountId)?.kind === "imap") return undefined;
  const rfcLookup = normalizeMessageId(msg.rfcMessageId);
  return rfcLookup ? messages.by("rfc", msg.accountId, rfcLookup).filter((m) => String(m.provider_msg_id ?? "").startsWith("local:") && !String(m.provider_msg_id).startsWith("local:smtp:")).sort((x, y) => x.id - y.id)[0] : undefined;
}

export function ingestMessages(c: Ctx, batch: readonly IncomingMessage[], now: number, observation?: FlagObservation, preparedRecipients?: { text: string; normalized: string; toJson: string; ccJson: string; bccJson: string }): IngestResult {
  const result: IngestResult = { inserted: [], updated: [], touchedThreads: new Set(), mergedThreads: new Map(), bodyCompleted: [], deltas: [] };
  const messages = T(c, "messages");
  let own: Set<string> | null = null;
  // plan 484: shares `own`'s set, and goes with it
  let routes: RouteContext | null = null;
  c.db.tx(() => {
    const ids = messageIdAllocator(c);
    for (const msg of batch) {
      if (msg.bodyCapture) requireBodyCapture(c, msg.accountId, msg.bodyCapture);
      let existing = findIngestMessage(c, msg);
      if (existing && T(c, "imap_identity_holds").has(existing.id)) continue;
      if (existing && existing.provider_msg_id !== msg.providerMsgId) {
        existing = messages.update(existing, { provider_msg_id: msg.providerMsgId });
        bindIdbPromotedFlags(c, existing.id);
      }
      if (existing) {
        const before = existing.body_state;
        updateExisting(c, existing, msg, observation);
        placeMessage(c, existing.id as number, msg);
        // plan 17 (Codex review 1, #4): a draft that comes back sent (or the reverse) is your mail appearing or going
        if (existing.is_sent !== b(msg.isSent) || existing.is_draft !== b(msg.isDraft)) {
          own = null;
          routes = null;
          for (const t of ownMailChanged(c.db, existing.id)) result.touchedThreads.add(t);
        }
        if (before !== "full" && msg.bodyState === "full") result.bodyCompleted.push(existing.id);
        let threadId = messages.get(existing.id)!.thread_id as number;
        if (msg.providerThreadId) threadId = adoptProviderThread(c, threadId, msg.accountId, msg.providerThreadId, result);
        result.updated.push(existing.id);
        result.touchedThreads.add(threadId);
        continue;
      }
      const rfcId = normalizeMessageId(msg.rfcMessageId);
      const refs = [...new Set([msg.inReplyTo, ...msg.references].map(normalizeMessageId).filter((r): r is string => !!r && r !== rfcId))];
      const threadId = resolveThread(c, msg, rfcId, refs, result);
      const fromEmail = canonicalEmail(msg.from.email);
      const fromEmailFolded = normalizeText(fromEmail);
      const fromEmailNorm = fromEmailFolded !== fromEmail ? fromEmailFolded : null;
      const recipients = preparedRecipients?.text ?? recipientsText(msg.to, msg.cc, msg.bcc);
      const id = ids.next();
      messages.insert({
        id,
        account_id: msg.accountId,
        attachment_pending: msg.attachments === undefined ? 1 : 0,
        attachments_captured: msg.attachments === undefined ? 0 : 1,
        thread_id: threadId,
        provider_msg_id: msg.providerMsgId,
        rfc_message_id: rfcId,
        in_reply_to: normalizeMessageId(msg.inReplyTo),
        references_json: JSON.stringify(refs),
        from_name: msg.from.name,
        from_email: fromEmail,
        from_email_norm: fromEmailNorm,
        from_domain: emailDomain(fromEmail),
        from_name_norm: normalizeText(msg.from.name),
        to_json: preparedRecipients?.toJson ?? JSON.stringify(msg.to),
        cc_json: preparedRecipients?.ccJson ?? JSON.stringify(msg.cc),
        reply_to_json: JSON.stringify(msg.replyTo ?? []),
        bcc_json: preparedRecipients?.bccJson ?? JSON.stringify(msg.bcc),
        recipients_text: recipients,
        recipients_norm: preparedRecipients?.normalized ?? normalizeText(recipients),
        subject: msg.subject,
        subject_norm: normalizeText(msg.subject),
        date: msg.date,
        snippet: msg.bodyCapture?.snippet ?? (msg.snippet ? makeSnippet(msg.snippet) : makeSnippet(msg.bodyText)),
        code: incomingCode(msg),
        body_tail_norm: msg.bodyCapture?.tail ?? bodyTail(msg.bodyText),
        body_state: msg.bodyState,
        list_id: msg.listId ? normalizeText(msg.listId) : null,
        is_read: b(msg.isRead),
        is_starred: b(msg.isStarred),
        in_inbox: b(msg.inInbox),
        is_sent: b(msg.isSent),
        is_draft: b(msg.isDraft),
        is_trash: b(msg.isTrash),
        is_spam: b(msg.isSpam),
        has_attachments: b(msg.hasAttachments),
        gmail_labels: msg.gmailLabels ? JSON.stringify(msg.gmailLabels) : null,
        // plan 86
        category: msg.category ?? categoryOf(msg.gmailLabels) ?? msg.defaultCategory ?? null,
        size: msg.size,
        created_at: now,
        is_bulk: b(msg.bulk ?? false),
        // plan 96 (absent on records from before: none)
        unsubscribe: unsubscribeJson(msg.unsubscribe),
      });
      if (msg.bodyCapture || msg.bodyText !== null || msg.bodyHtml !== null) T(c, "message_bodies").put({ message_id: id, body_text: msg.bodyText, body_html: msg.bodyHtml, capture_id: msg.bodyCapture?.id ?? null, body_preview: msg.bodyCapture?.preview ?? null });
      else T(c, "message_bodies").markAbsent(id);
      if (msg.bodyCapture) { T(c, "body_heads").put({ message_id: id, capture_id: msg.bodyCapture.id }); const capture = T(c, "body_captures").get(msg.bodyCapture.id)!; T(c, "body_captures").update(capture, { message_id: id }); }
      for (const ref of refs) T(c, "message_refs").insert({ account_id: msg.accountId, ref, message_id: id });
      // plan 17: sent mail teaches your addresses and who you write to; mail of yours may answer another thread
      if (!msg.isDraft) {
        own ??= ownAddresses(c.db);
        if (msg.isSent && !msg.isSpam && !msg.providerMsgId?.startsWith("local:smtp:")) {
          noteSentMail(c.db, fromEmail, [...msg.to, ...msg.cc, ...msg.bcc]);
          own.add(addressKey(fromEmail));
        }
        if (refs.length && (msg.isSent || own.has(addressKey(fromEmail)))) for (const t of answeredThreads(c.db, refs)) result.touchedThreads.add(t);
        // plan 484: received mail to an address of nobody's here is evidence of a forward or an alias reaching the account
        if (!msg.isSent && !msg.isSpam && !msg.isTrash) {
          routes ??= { own, known: new Map() };
          noteRouteEvidence(c, routes, msg.accountId, { fromEmail, to: msg.to, cc: msg.cc, listId: msg.listId || null, sent: false, draft: false, spam: false, trash: false, date: msg.date }, now);
        }
      }
      if (msg.attachments !== undefined && !msg.captureUnavailable) replaceAttachments(c.db, id, msg.attachments);
      if (msg.captureUnavailable) messages.update(messages.get(id)!, { attachments_captured: 2, attachment_pending: 0 });
      upsertLocations(c, id, msg);
      placeMessage(c, id, msg);
      result.inserted.push(id);
      result.touchedThreads.add(threadId);
    }
    if (!observation || batch.some((message) => message.accountId !== observation.accountId) || !flagObservationValid(idbFlags(c), observation.accountId, observation)) requireIdbGmailRefresh(c, [...result.inserted, ...result.updated], observation);
    recomputeThreads(c, result.touchedThreads);
    ids.persist();
  });
  return result;
}

function updateExisting(c: Ctx, row: R, msg: IncomingMessage, observation?: FlagObservation): void {
  const pending = pendingFlagFields(c, msg.accountId, row.id);
  const protectedField = (field: LocalFlagField) => pending.has(field) || !acceptFlagObservation(idbFlags(c), row.id, field, observation);
  if (!observation || flagObservationValid(idbFlags(c), msg.accountId, observation)) {
    // plan 546: authoritative re-sync repairs a previously accent-stripped from_email without touching unrelated rows
    const nextFrom = canonicalEmail(msg.from.email);
    const nextFolded = normalizeText(nextFrom);
    const repairFrom = !!nextFrom && nextFolded !== nextFrom && row.from_email !== nextFrom && row.from_email === nextFolded;
    T(c, "messages").update(row, {
      is_read: protectedField("isRead") ? row.is_read : b(msg.isRead),
      is_starred: protectedField("isStarred") ? row.is_starred : b(msg.isStarred),
      in_inbox: protectedField("inInbox") ? row.in_inbox : b(msg.inInbox),
      is_sent: b(msg.isSent),
      is_draft: b(msg.isDraft),
      is_trash: protectedField("isTrash") ? row.is_trash : b(msg.isTrash),
      is_spam: protectedField("isSpam") ? row.is_spam : b(msg.isSpam),
      gmail_labels: msg.gmailLabels ? JSON.stringify(msg.gmailLabels) : row.gmail_labels,
      // plan 86: a category the user just set is theirs until Gmail confirms it
      category: (!msg.gmailLabels && msg.category === undefined) || protectedField("category") ? (row.category ?? null) : (msg.category ?? categoryOf(msg.gmailLabels)),
      ...(msg.replyTo === undefined ? {} : { reply_to_json: JSON.stringify(msg.replyTo) }),
      // plan 96: a copy without the header (an older parse, a header-only fetch) keeps what was read
      ...(unsubscribeJson(msg.unsubscribe) === null ? {} : { unsubscribe: unsubscribeJson(msg.unsubscribe) }),
      ...(repairFrom ? { from_email: nextFrom, from_email_norm: nextFolded, from_domain: emailDomain(nextFrom) } : {}),
    });
    if (repairFrom) {
      // plan 546 (Codex review #10): signal autocomplete to rebuild so the damaged ASCII address is dropped
      const curSeq = (T(c, "search_state").get(1)?.seq as number | undefined) ?? 0;
      setSetting(c, "contacts_repair_seq", curSeq + 1);
    }
  }
  if (msg.bodyState === "full") setMessageBody(c, row.id, msg.bodyText, msg.bodyHtml, "full", msg.bodyCapture);
  if (msg.attachments !== undefined && !msg.captureUnavailable) replaceAttachments(c.db, row.id, msg.attachments);
  if (msg.captureUnavailable) T(c, "messages").update(T(c, "messages").get(row.id)!, { attachments_captured: 2, attachment_pending: 0 });
  upsertLocations(c, row.id, msg);
}

function upsertLocations(c: Ctx, messageId: number, msg: IncomingMessage): void {
  for (const loc of msg.locations ?? []) {
    T(c, "message_locations").put({ message_id: messageId, account_id: msg.accountId, mailbox: loc.mailbox, uidvalidity: loc.uidvalidity, uid: loc.uid, flags: JSON.stringify(loc.flags) });
  }
}

function requireBodyCapture(c: Ctx, accountId: number, capture: NonNullable<IncomingMessage["bodyCapture"]>): void {
  const row = T(c, "body_captures").get(capture.id);
  if (!row?.ready || row.account_id !== accountId || T(c, "body_heads").count("capture", capture.id)) throw new Error("Body capture ownership changed before publication");
}

export function setMessageBody(c: Ctx, messageId: number, bodyText: string | null, bodyHtml: string | null, state: "partial" | "full", capture?: IncomingMessage["bodyCapture"]): void {
  const messages = T(c, "messages");
  const row = messages.get(messageId);
  if (!row) return;
  if (capture) requireBodyCapture(c, row.account_id, capture);
  // plan 261: the body's code replaces what the snippet gave (a capture staged without the subject leaves it)
  const code = row.is_sent || row.is_draft ? null : capture ? capture.code : bodyCode(codeSubject(row.subject, storedReply(row)), bodyText);
  messages.update(row, { body_tail_norm: capture?.tail ?? bodyTail(bodyText), body_state: state, snippet: row.snippet === "" ? capture?.snippet ?? makeSnippet(bodyText) : row.snippet, ...(code !== undefined ? { code } : {}) });
  if (!capture && bodyText === null && bodyHtml === null) T(c, "message_bodies").delete(messageId);
  else T(c, "message_bodies").put({ message_id: messageId, body_text: bodyText, body_html: bodyHtml, capture_id: capture?.id ?? null, body_preview: capture?.preview ?? null });
  if (capture) { T(c, "body_heads").put({ message_id: messageId, capture_id: capture.id }); T(c, "body_captures").update(T(c, "body_captures").get(capture.id)!, { message_id: messageId }); }
  else T(c, "body_heads").delete(messageId);
  // plan 419: a code the body brought makes no newsletter: its thread's fact is worked out again (in the Inbox meanwhile)
  const thread = code ? T(c, "threads").get(row.thread_id) : undefined;
  if (thread?.newsletter === 1) T(c, "threads").update(thread, { newsletter: null, newsletter_from: null });
}

function newer(x: R, y: R): boolean {
  const hx = x.is_trash || x.is_spam ? 1 : 0;
  const hy = y.is_trash || y.is_spam ? 1 : 0;
  return hx !== hy ? hx < hy : x.date !== y.date ? x.date > y.date : x.id > y.id;
}

/** Recomputes the derived columns of the given threads from their messages; empty threads go. */
export function recomputeThreads(c: Ctx, threadIds: Iterable<number>): void {
  const threads = T(c, "threads");
  const messages = T(c, "messages");
  const written: number[] = [];
  // plan 17: read once per call; null while the backfill still collects your addresses (facts stay NULL)
  let facts: FactContext | null | undefined;
  for (const threadId of threadIds) {
    const rows = messages.by("fk_thread_id", threadId);
    const thread = threads.get(threadId);
    if (rows.length === 0) {
      if (thread) threads.delete(threadId);
      continue;
    }
    if (!thread) continue;
    let unread = 0;
    let spamUnread = 0;
    let att = 0;
    let starred = 0;
    let inbox = 0;
    let sent = 0;
    // plan 391: the newest message you sent that makes it Sent's (what Sent is ordered by)
    let sentDate: number | null = null;
    let draftDate: number | null = null;
    let trashAll = 1;
    let visible = 0;
    let visibleNonspam = 0;
    let latest = rows[0]!;
    let counterpart: R | null = null;
    let first = rows[0]!;
    for (const m of rows) {
      if (!m.is_read && !m.is_trash) {
        if (m.is_spam) spamUnread++;
        else unread++;
      }
      if (m.has_attachments) att = 1;
      if (m.is_starred && !m.is_trash) starred = 1;
      if (m.in_inbox && !m.is_trash && !m.is_spam) inbox = 1;
      if (m.is_sent && !m.is_trash && !m.is_spam) {
        sent = 1;
        // a server draft of yours (sent and draft) moves Sent only when it's all there is
        if (m.is_draft) draftDate = Math.max(draftDate ?? m.date, m.date);
        else if (sentDate === null || m.date > sentDate) sentDate = m.date;
      }
      if (!m.is_trash) {
        trashAll = 0;
        visible++;
        if (!m.is_spam) visibleNonspam++;
      }
      if (newer(m, latest)) latest = m;
      if (!m.is_sent && (!counterpart || newer(m, counterpart))) counterpart = m;
      if (m.date < first.date || (m.date === first.date && m.id < first.id)) first = m;
    }
    if (facts === undefined) facts = recomputeContext(c.db);
    const f = facts ? threadFacts(rows as unknown as FactRow[], facts) : null;
    // plan 86: Gmail's tab (only Gmail messages carry a category; your own mail never decides it)
    const ctx = facts;
    // plan 256: and whether none of its Inbox mail is someone else's (no tab can take it)
    const tabs = inbox ? threadTabState(rows as unknown as TabMessage[], ctx ? (m) => ctx.own(addressKey((m as unknown as R).from_email)) : undefined) : { tab: 0, onlyYours: false };
    threads.update(thread, {
      tab: tabs.tab,
      only_yours: tabs.onlyYours ? 1 : 0,
      subject: baseSubject(first.subject) || first.subject,
      snippet: latest.snippet,
      code: latest.code ?? null,
      last_date: latest.date,
      last_from_name: (counterpart ?? latest).from_name,
      last_from_email: (counterpart ?? latest).from_email,
      message_count: rows.length,
      // spam raises nothing where the rest of the conversation lives; the Spam folder still reads unread
      unread_count: visibleNonspam > 0 ? unread : spamUnread,
      has_attachments: att,
      is_starred: starred,
      in_inbox: inbox,
      has_sent: sent,
      sent_date: sentDate ?? draftDate,
      in_trash: trashAll,
      in_spam: visible > 0 && visibleNonspam === 0 ? 1 : 0,
      person: f ? f.person : null,
      waiting_since: f ? f.waitingSince : null,
      // plan 419
      newsletter: f ? f.newsletter : null,
      newsletter_from: f ? f.newsletterFrom : null,
    });
    written.push(threadId);
  }
  // plan 68: folder memberships, with the aggregates they carry (date, unread)
  refreshFolders(c, written);
}

export function deleteMessages(c: Ctx, messageIds: readonly number[]): Set<number> {
  const touched = new Set<number>();
  if (messageIds.length === 0) return touched;
  messageIds = messageIds.filter((id) => !T(c, "imap_identity_holds").has(id));
  const messages = T(c, "messages");
  c.db.tx(() => {
    // plan 17 (Codex R5): a reply of yours that goes may leave what it answered waiting again
    const refs = referencesOfOwn(c.db, messageIds);
    for (const id of messageIds) {
      const m = messages.get(id);
      if (!m) continue;
      touched.add(m.thread_id);
      messages.delete(id);
    }
    pruneOpTargets(c, messageIds);
    for (const t of answeredThreads(c.db, refs)) touched.add(t);
    recomputeThreads(c, touched);
  });
  return touched;
}

// ───────────────────────────── actions ─────────────────────────────

export interface ActionResult {
  threadIds: number[];
  targets: { accountId: number; messageIds: number[] }[];
  /** each changed message as it was before */
  before: MessageState[];
}

function plan(action: ThreadAction, msgs: R[], explicit: boolean, kindOf: (accountId: number) => string = () => ""): { ids: number[]; set: Partial<R>; scope?: number[] } {
  const latestPerThread = new Map<number, R>();
  for (const m of msgs) {
    const cur = latestPerThread.get(m.thread_id);
    if (!cur || m.date > cur.date || (m.date === cur.date && m.id > cur.id)) latestPerThread.set(m.thread_id, m);
  }
  const latest = explicit ? msgs : [...latestPerThread.values()];
  const ids = (list: R[]) => list.map((m) => m.id as number);
  if (isCategoryAction(action)) {
    // plan 86: messages someone else wrote (yours never decide a tab), of an account whose kind has this category
    // (plan 275, Codex critique #5: Gmail's labels, Outlook's focused and other; never another kind's)
    const target = CATEGORY_ACTIONS[action];
    // an Outlook row whose classification isn't known yet (stored before plan 275) is Focused (code review #11)
    const category = (m: R) => categoryOfRow(m) ?? (kindOf(m.account_id) === "outlook" ? 1 : null);
    const chosen = msgs.filter((m) => category(m) !== null && !m.is_sent && !m.is_draft && !!categoriesOf(kindOf(m.account_id))?.has(target));
    return { ids: ids(chosen.filter((m) => category(m) !== target)), set: { category: target }, scope: ids(chosen) };
  }
  switch (action) {
    case "archive":
      return { ids: ids(msgs.filter((m) => m.in_inbox)), set: { in_inbox: 0 } };
    case "trash":
      return { ids: ids(msgs.filter((m) => !m.is_trash)), set: { is_trash: 1, in_inbox: 0 } };
    case "spam":
      return { ids: ids(msgs.filter((m) => !m.is_spam || m.in_inbox)), set: { is_spam: 1, in_inbox: 0 } };
    case "notSpam":
      return { ids: ids(msgs.filter((m) => m.is_spam)), set: { is_spam: 0, in_inbox: 1 } };
    case "moveToInbox": {
      const scope = new Set(msgs.filter((m) => !m.is_sent).map((m) => m.thread_id));
      const chosen = msgs.filter((m) => !m.is_sent || !scope.has(m.thread_id));
      return { ids: ids(chosen.filter((m) => !m.in_inbox || m.is_trash || m.is_spam)), set: { in_inbox: 1, is_trash: 0, is_spam: 0 }, scope: ids(chosen) };
    }
    case "markRead":
      return { ids: ids(msgs.filter((m) => !m.is_read)), set: { is_read: 1 } };
    case "markUnread":
      return { ids: ids(latest.filter((m) => m.is_read)), set: { is_read: 0 }, scope: ids(latest) };
    case "star":
      return { ids: ids(latest.filter((m) => !m.is_starred)), set: { is_starred: 1 }, scope: ids(latest) };
    case "unstar":
      return { ids: ids(msgs.filter((m) => m.is_starred)), set: { is_starred: 0 } };
  }
}

export function applyThreadAction(c: Ctx, threadIds: readonly number[], action: ThreadAction): ActionResult {
  const messages = T(c, "messages");
  return c.db.tx(() => applyToMessages(c, threadIds.flatMap((t) => messages.by("fk_thread_id", t)).sort((x, y) => x.id - y.id), action, false));
}

/**
 * Plan 86 (SQLite's untabThreads): Move to Inbox also takes these threads out of Gmail's Promotions and Social, and
 * (plan 275) Outlook's Other, where their account keeps them apart: their tabbed messages of someone else's go to Primary.
 */
export function untabThreads(c: Ctx, threadIds: readonly number[]): ActionResult {
  const messages = T(c, "messages");
  const accounts = T(c, "accounts");
  const separating = (id: number) => {
    const a = accounts.get(id);
    return !!a && (a.kind === "gmail" || a.kind === "outlook") && (JSON.parse(a.provider_config as string) as AccountPrefs).separateTabs !== false;
  };
  const tabbed = (m: R) => (T(c, "accounts").get(m.account_id)?.kind === "outlook" ? [6] : [2, 3]).includes(categoryOfRow(m) ?? -1);
  return c.db.tx(() => {
    const msgs = threadIds.flatMap((t) => messages.by("fk_thread_id", t)).filter((m) => separating(m.account_id) && tabbed(m));
    return applyToMessages(c, msgs.sort((x, y) => x.id - y.id), "toPrimary", true);
  });
}

export function applyMessageAction(c: Ctx, messageIds: readonly number[], action: ThreadAction): ActionResult {
  const messages = T(c, "messages");
  return c.db.tx(() => applyToMessages(c, messageIds.map((id) => messages.get(id)).filter((m): m is R => !!m), action, true));
}

function applyToMessages(c: Ctx, msgs: R[], action: ThreadAction, explicit: boolean): ActionResult {
  const { ids, set, scope } = plan(action, msgs, explicit, (accountId) => T(c, "accounts").get(accountId)?.kind ?? "");
  const changed = new Set(ids);
  reaffirmFlagIntent(idbFlags(c), (scope ?? msgs.map((m) => m.id as number)).filter((id) => !changed.has(id)), action);
  const messages = T(c, "messages");
  const touched = new Set<number>();
  const before: MessageState[] = [];
  // plan 259: a location action's undo puts an Outlook message back in its own folder, where it is once what's on its way lands
  const folders = isLocationAction(action) ? oneFolderPlaces(c, ids.map((id) => messages.get(id)!)) : undefined;
  for (const id of ids) {
    const m = messages.get(id)!;
    // plan 86: only a category move's undo puts a category back (an archive's never touches one Gmail changed since)
    const state = stateOf(m, isCategoryAction(action));
    // an Outlook row with no category yet was Focused (code review #11): its undo puts that back
    if (isCategoryAction(action) && state.category === null && T(c, "accounts").get(m.account_id)?.kind === "outlook") state.category = 1;
    const only = flagScope(action);
    before.push(folders?.has(id) ? { ...state, folder: folders.get(id)! } : only ? { ...state, only } : state);
    // plan 259 (Codex code review #1): Graph keeps a message in one place, so one trashed is out of Junk and one marked
    // spam out of Deleted Items, and its undo knows which it came from
    const one = folders?.has(id) && (action === "trash" || action === "spam");
    messages.update(m, one ? { ...set, ...(action === "trash" ? { is_spam: 0 } : { is_trash: 0 }) } : set);
    touched.add(m.thread_id);
  }
  // plan 229: Gmail hears a conversation's action for every message it governs, not only those this copy saw differ
  const whole = new Set<number>();
  if (!explicit) for (const accountId of new Set(msgs.map((m) => m.account_id))) if (T(c, "accounts").get(accountId)?.kind === "gmail") whole.add(accountId);
  recomputeThreads(c, touched);
  return { threadIds: [...touched], targets: actionTargets(msgs as { id: number; account_id: number; thread_id: number; date: number }[], action, changed, scope, whole), before };
}

/** plan 86: a row stored before it has no category yet: its labels say */
const categoryOfRow = (m: R): number | null => (m.category === undefined ? categoryOfJson(m.gmail_labels) : m.category);
const stateOf = (m: R, category = true): MessageState => ({ id: m.id, isRead: !!m.is_read, isStarred: !!m.is_starred, inInbox: !!m.in_inbox, isTrash: !!m.is_trash, isSpam: !!m.is_spam, ...(category ? { category: categoryOfRow(m) } : {}) });
/** Plan 259: these messages' user folders (with what's on its way replayed), for those of a one-folder (Outlook) account only. */
function oneFolderPlaces(c: Ctx, msgs: readonly R[]): Map<number, string | null> {
  const accounts = T(c, "accounts");
  const ids = msgs.filter((m) => oneFolderPerMessage(accounts.get(m.account_id)?.kind as string | undefined)).map((m) => m.id as number);
  return ids.length ? oneFolderFolders(c, ids) : new Map();
}

export interface RestoreOp {
  accountId: number;
  kind: string;
  messageIds: number[];
  payload?: MoveToFolderPayload | ReturnToPayload;
}

/** An undo: messages back exactly as they were, and the provider ops that take them there (in order). */
export function restoreMessages(c: Ctx, states: readonly MessageState[]): { threadIds: number[]; ops: RestoreOp[] } {
  return c.db.tx(() => {
    const messages = T(c, "messages");
    const steps = [new Map<string, RestoreOp>(), new Map<string, RestoreOp>()];
    const add = (step: number, accountId: number, kind: string, id: number, payload?: MoveToFolderPayload | ReturnToPayload) => {
      // plan 259: one op a destination (a folder, a role)
      const key = `${accountId}:${kind}:${restoreDestination(payload)}`;
      const op = steps[step]!.get(key) ?? { accountId, kind, messageIds: [], ...(payload && { payload }) };
      op.messageIds.push(id);
      steps[step]!.set(key, op);
    };
    const sorted = [...states].sort((x, y) => x.id - y.id);
    // plan 259: an Outlook snapshot of a location action says its folder: where each is now is read the same way
    const folders = oneFolderPlaces(c, sorted.flatMap((s) => (s.folder !== undefined ? messages.get(s.id) ?? [] : [])));
    const touched = new Set<number>();
    for (const snapshot of sorted) {
      const m = messages.get(snapshot.id);
      if (!m) continue;
      const now = stateOf(m);
      // plan 259: a read or star action's undo puts back that flag alone
      const saved = undoTarget(snapshot, now);
      const placed = saved.folder !== undefined && folders.has(m.id) ? { now: { ...now, folder: folders.get(m.id)! }, was: oneFolderFlags({ ...saved, folder: saved.folder }) } : undefined;
      const was: MessageState = placed?.was ?? saved;
      // plan 86: a snapshot from before it, or of a message without a category, leaves the category as it is
      const current = now.category ?? null;
      const category = was.category == null || current === null ? current : was.category;
      if (now.isRead === was.isRead && now.isStarred === was.isStarred && sameLocation(now, was) && (!placed || samePlace(placed.now, placed.was)) && category === current) continue;
      messages.update(m, { is_read: +was.isRead, is_starred: +was.isStarred, in_inbox: +was.inInbox, is_trash: +was.isTrash, is_spam: +was.isSpam, category });
      touched.add(m.thread_id);
      if (now.isRead !== was.isRead) add(0, m.account_id, was.isRead ? "markRead" : "markUnread", m.id);
      if (now.isStarred !== was.isStarred) add(0, m.account_id, was.isStarred ? "star" : "unstar", m.id);
      if (category !== current) add(0, m.account_id, categoryAction(category as MessageCategory), m.id);
      if (!placed) restoreLocationOps(now, was).forEach((kind, step) => add(step, m.account_id, kind, m.id));
      else {
        restoreOneFolderOps(placed.now, placed.was, { isSent: !!m.is_sent, isDraft: !!m.is_draft }).forEach((op, step) => {
          if (op.kind === MOVE_TO_FOLDER) {
            // a filing back, as the filing itself: what it takes out of the Inbox here comes back if it never lands
            const queued = steps[step]!.get(`${m.account_id}:${MOVE_TO_FOLDER}:folder:${op.folder}`)?.payload as MoveToFolderPayload | undefined;
            const payload: MoveToFolderPayload = queued ?? { folder: op.folder, from: null, keepInbox: false };
            if (now.inInbox) (payload.fromInbox ??= []).push(m.id);
            add(step, m.account_id, MOVE_TO_FOLDER, m.id, payload);
          } else if (op.kind === RETURN_TO) add(step, m.account_id, RETURN_TO, m.id, { role: op.role });
          else add(step, m.account_id, op.kind, m.id);
        });
      }
    }
    recomputeThreads(c, touched);
    return { threadIds: [...touched], ops: steps.flatMap((s) => [...s.values()]) };
  });
}

// ───────────────────────────── lists, threads, counts ─────────────────────────────

/** Plan 391: what Sent is ordered by, SQLite's `coalesce(sent_date, last_date)`: a row from before reads as its last date. */
export const sentKey = (t: R): number => (t.sent_date ?? t.last_date) as number;

export const VIEW_TEST: Record<View, (t: R) => boolean> = {
  inbox: (t) => t.in_inbox === 1,
  starred: (t) => t.is_starred === 1 && t.in_trash === 0 && t.in_spam === 0,
  sent: (t) => t.has_sent === 1 && t.in_trash === 0 && t.in_spam === 0,
  archive: (t) => t.in_inbox === 0 && t.in_trash === 0 && t.in_spam === 0,
  spam: (t) => t.in_spam === 1 && t.in_trash === 0,
  trash: (t) => t.in_trash === 1,
  all: (t) => t.in_trash === 0 && t.in_spam === 0,
};

/** Plan 64: a search looks everywhere unless it says in:… (Spam and Trash too). */
export const SEARCH_VIEW_TEST: Record<SearchView, (t: R) => boolean> = { ...VIEW_TEST, anywhere: () => true };

/**
 * Plan 83: a test that a thread is in a category hidden from the Inbox, or
 * null when none is. Per thread, its own memberships (a thread in none is
 * one index lookup): never the hidden categories' member lists, which a
 * membership change would make the next read rebuild and sort whole (Codex review).
 */
export function inboxHiddenTest(c: Ctx, tabs = true): ((threadId: number) => boolean) | null {
  const hidden = hiddenCategories(c.db);
  // plan 86: a Gmail tab its account keeps apart (a column of the thread row); plan 419: All shows them (`tabs` false)
  const tabbed = tabs ? tabHiddenTest(c.db) : null;
  if (!hidden && !tabbed) return null;
  const memberships = T(c, "thread_categories");
  const threads = T(c, "threads");
  return (id) => {
    if (tabbed) {
      const t = threads.get(id);
      if (t && tabbed(t)) return true;
    }
    if (!hidden) return false;
    const keys = memberships.bucket("fk_thread_id", id);
    if (!keys) return false;
    for (const k of keys) if (hidden.has(memberships.rows.get(k)!.category_id as number)) return true;
    return false;
  };
}

/**
 * What the view leaves out: the plain Inbox's hidden threads (not a category's tab of it, plan 67, a folder nor a
 * Gmail tab), and in the all-accounts one plan 238's accounts too; all-accounts Sent leaves out those accounts alone
 * (plan 356); else nothing.
 */
function hiddenFor(c: Ctx, p: ScopeParams): ((threadId: number) => boolean) | null {
  if ((p.view !== "inbox" && p.view !== "sent") || p.categoryId !== undefined || p.folder !== undefined || p.tab !== undefined) return null;
  // plan 419: All shows the tabs; plan 439: Newsletters too (a newsletter in Promotions is one)
  const hidden = p.view === "inbox" ? inboxHiddenTest(c, p.part !== "all" && p.part !== "newsletters") : null;
  // plan 326: a space's Inbox and Sent hold an account out of the all-accounts ones (the space names it)
  const out = p.accountId === undefined && p.accounts === undefined ? accountsOutOfInbox(c.db) : null;
  if (!out) return hidden;
  const threads = T(c, "threads");
  return (id) => out.has(threads.get(id)?.account_id as number) || !!hidden?.(id);
}

/** Plan 419: the Inbox's newsletters as the fact says (`newsletterOrder` keeps these): what the reader tests comes after. */
export const NEWSLETTER_ROW = (t: R): boolean => t.in_inbox === 1 && t.newsletter === 1;

/**
 * Plan 419 (SQLite's newsletterSql): a newsletter of the Inbox (plan 439: whatever tab it's in) at read: its fact, and none
 * starred, answered or Social, nor from a sender kept in the Inbox (plan 166's list, the shown senders).
 */
export function newsletterTest(keys: readonly string[] | undefined): (t: R) => boolean {
  const kept = keys?.length ? new Set(keys) : null;
  return (t) => NEWSLETTER_ROW(t) && t.is_starred === 0 && t.has_sent === 0 && t.tab !== 2 && !kept?.has(t.newsletter_from as string);
}

/**
 * Plan 419: an Inbox part's own test beyond its hiding (All's is the hiding without the tabs): null for none. Plan 439: a
 * tab's too (the phone's Promotions, less its newsletters).
 */
function partTest(p: ScopeParams): ((t: R) => boolean) | null {
  if (p.view !== "inbox" || p.part === undefined || p.part === "all") return null;
  const news = newsletterTest(p.notNewsletters);
  return p.part === "newsletters" ? news : (t) => !news(t);
}

/** Does a thread pass a tab list's view, account and filter (Waiting: inside its window)? */
function tabKeeps(p: ScopeParams): (t: R | undefined) => t is R {
  const filter = listFilterOf(p);
  const cutoff = filter === "waiting" ? waitingFrom(p.now) : null;
  const code = TAB_CODE[p.tab!];
  const inPart = partTest(p);
  return (t): t is R => !!t && t.in_inbox === 1 && t.tab === code && t.account_id === p.accountId && (!filter || FILTER_TEST[filter](t)) && (cutoff === null || t.waiting_since >= cutoff) && (!inPart || inPart(t));
}

/**
 * Plan 86: a page of a Gmail tab, from the tab's own index (account, tab): one walk of its members keeping the
 * newest `limit + 1` that pass, so a sparse or empty tab never walks the mailbox.
 */
function tabPage(c: Ctx, p: ListParams, scope: AccountScope): Page {
  // plan 419: a tab across accounts is each account's own walk, merged (as SQLite's space reads it)
  if (scope.kind === "set") {
    const page = mergeAccountPages(scope.ids.map((accountId) => tabPage(c, { ...p, accountId, accounts: undefined, keepIds: undefined }, { kind: "one", id: accountId })), p.limit);
    if (!listFilterOf(p) || !p.keepIds?.length) return page;
    const threads = T(c, "threads");
    const before = (t: R) => !p.cursor || t.last_date < p.cursor.lastDate || (t.last_date === p.cursor.lastDate && t.id < p.cursor.id);
    const kept = scope.ids.flatMap((accountId) => {
      const inView = tabKeeps({ ...p, accountId, filter: undefined, unreadOnly: false });
      return [...new Set(p.keepIds)].map((id) => threads.get(id)).filter((t): t is R => inView(t) && before(t));
    });
    return keepInPage(page, kept.map((t) => toSummary(c, t)));
  }
  const threads = T(c, "threads");
  const pass = tabKeeps(p);
  const before = (t: R) => !p.cursor || t.last_date < p.cursor.lastDate || (t.last_date === p.cursor.lastDate && t.id < p.cursor.id);
  const newer = (a: R, b: R) => b.last_date - a.last_date || b.id - a.id;
  const top: R[] = [];
  for (const k of threads.keysBy("tab", p.accountId, TAB_CODE[p.tab!])) {
    const t = threads.rows.get(k);
    if (!t || !before(t) || !pass(t)) continue;
    if (top.length > p.limit && newer(t, top[p.limit]!) >= 0) continue;
    let lo = 0;
    let hi = top.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (newer(top[mid]!, t) < 0) lo = mid + 1;
      else hi = mid;
    }
    top.splice(lo, 0, t);
    if (top.length > p.limit + 1) top.pop();
  }
  const hasMore = top.length > p.limit;
  const items = (hasMore ? top.slice(0, p.limit) : top).map((t) => toSummary(c, t));
  const last = items[items.length - 1];
  const page = { items, nextCursor: hasMore && last ? { lastDate: last.lastDate, id: last.id } : null };
  if (!listFilterOf(p) || !p.keepIds?.length) return page;
  const inView = tabKeeps({ ...p, filter: undefined, unreadOnly: false });
  const kept = [...new Set(p.keepIds)].map((id) => threads.get(id)).filter((t): t is R => inView(t) && before(t));
  return keepInPage(page, kept.map((t) => toSummary(c, t)));
}

/** A tab's thread ids above `after`, ascending: its members that pass, sorted (a tab is a part of one Inbox). */
function tabScopeIds(c: Ctx, p: ScopeParams & { after?: number; limit: number }, scope: AccountScope): number[] {
  // plan 419: across accounts, each account's, merged
  if (scope.kind === "set") return mergeAccountIds(scope.ids.map((accountId) => tabScopeIds(c, { ...p, accountId, accounts: undefined }, { kind: "one", id: accountId })), p.limit);
  const threads = T(c, "threads");
  const pass = tabKeeps(p);
  const after = p.after ?? 0;
  const out: number[] = [];
  for (const k of threads.keysBy("tab", p.accountId, TAB_CODE[p.tab!])) {
    const t = threads.rows.get(k);
    if (t && (t.id as number) > after && pass(t)) out.push(t.id as number);
  }
  return out.sort((x, y) => x - y).slice(0, p.limit);
}

export function categoryIdsOf(c: Ctx, threadId: number): number[] {
  return T(c, "thread_categories")
    .by("fk_thread_id", threadId)
    .map((r) => r.category_id as number)
    .sort((x, y) => x - y);
}

export function toSummary(c: Ctx, t: R): ThreadSummary {
  return {
    id: t.id,
    accountId: t.account_id,
    subject: t.subject,
    snippet: t.snippet,
    lastDate: t.last_date,
    fromName: cleanFromName(t.last_from_name) || t.last_from_email,
    fromEmail: t.last_from_email,
    messageCount: t.message_count,
    unread: t.unread_count > 0,
    starred: t.is_starred === 1,
    hasAttachments: t.has_attachments === 1,
    categoryIds: categoryIdsOf(c, t.id),
    person: t.person === 1,
    waitingSince: t.waiting_since ?? null,
    inInbox: t.in_inbox === 1,
    inSpam: t.in_spam === 1,
    inTrash: t.in_trash === 1,
    // before the messages load (an early read) any thread may hold spam (trashed, or beside a reply): no icon until it's known (plan 22)
    hasSpam: c.late && !c.late.loaded ? true : T(c, "messages").by("fk_thread_id", t.id).some((m) => m.is_spam === 1),
    ...(t.tab ? { tab: t.tab } : {}),
    ...(t.only_yours ? { onlyYours: true as const } : {}),
    ...(t.code ? { code: t.code as string } : {}),
  };
}

/** Plan 391: a Sent row, dated by the last you sent; its code keeps its own message's date. */
function sentSummary(c: Ctx, t: R): ThreadSummary {
  const s = { ...toSummary(c, t), lastDate: sentKey(t) };
  return s.code && s.lastDate !== t.last_date ? { ...s, codeDate: t.last_date as number } : s;
}

/**
 * Plan 326: one read's accounts as a test of a row's, and its parameters with one account as `accountId` (a folder's and
 * a tab's paths read that); null when the scope reaches none. A space is a set test in the walk the whole mailbox's read
 * already makes: one pass, never a pass per account.
 */
function scoped<P extends ScopeParams>(asked: P): { p: P; scope: AccountScope; reaches: (accountId: number) => boolean } | null {
  const scope = accountScope(asked);
  if (scope.kind === "none") return null;
  // no space asked: the parameters as they came (a read's lazy fields stay unread: expired-waiting's gate)
  const p = asked.accounts === undefined ? asked : { ...asked, accountId: scope.kind === "one" ? scope.id : undefined, accounts: scope.kind === "set" ? scope.ids : undefined };
  return { p, scope, reaches: (accountId) => inAccountScope(scope, accountId) };
}

export function listThreads(c: Ctx, asked: ListParams): Page {
  const s = scoped(asked);
  if (!s) return { items: [], nextCursor: null };
  const { p, reaches } = s;
  if (p.folder !== undefined) return folderPage(c, p);
  if (p.tab !== undefined) return tabPage(c, p, s.scope);
  const threads = T(c, "threads");
  const filter = listFilterOf(p);
  // plan 391: Sent walks its own order (the last you sent), filtered or not, testing the filter on its rows
  const bySent = sentOrdered(p);
  // plan 419: Newsletters walks the Inbox's newsletters alone (a filter's order still wins: it's the sparser)
  const order = bySent ? c.sentOrder : filter ? c.filterOrders[filter] : p.part === "newsletters" ? c.newsletterOrder : c.order;
  const date = bySent ? sentKey : (t: R) => t.last_date as number;
  const summary = bySent ? (t: R) => sentSummary(c, t) : (t: R) => toSummary(c, t);
  const ids = order.current(threads);
  const test = VIEW_TEST[p.view];
  const inCategory = p.categoryId === undefined ? null : T(c, "thread_categories");
  const hidden = hiddenFor(c, p);
  const inPart = partTest(p);
  // waiting: the window at the caller's clock; its order is by date and waiting_since <= last_date, so the walk stops at the cutoff
  // (Sent's order is by another date: there a thread outside the window is skipped)
  const cutoff = filter === "waiting" ? waitingFrom(p.now) : null;
  const rows: R[] = [];
  for (let i = p.cursor ? order.after(threads, p.cursor) : 0; i < ids.length && rows.length <= p.limit; i++) {
    const t = threads.get(ids[i]!)!;
    if (cutoff !== null) {
      if (t.last_date < cutoff) {
        if (bySent) continue;
        break;
      }
      if (t.waiting_since < cutoff) continue;
    }
    if (bySent && filter && !FILTER_TEST[filter](t)) continue;
    if (!test(t)) continue;
    if (!reaches(t.account_id)) continue;
    if (inCategory && !inCategory.has(t.id, p.categoryId)) continue;
    if (hidden?.(t.id)) continue;
    if (inPart && !inPart(t)) continue;
    rows.push(t);
  }
  const hasMore = rows.length > p.limit;
  const items = (hasMore ? rows.slice(0, p.limit) : rows).map(summary);
  const last = items[items.length - 1];
  const page = { items, nextCursor: hasMore && last ? { lastDate: last.lastDate, id: last.id } : null };
  if (!filter || !p.keepIds?.length) return page;
  // the kept threads, against the view without the filter (and after the cursor, like the page)
  const after = (t: R) => !p.cursor || date(t) < p.cursor.lastDate || (date(t) === p.cursor.lastDate && t.id < p.cursor.id);
  const kept = [...new Set(p.keepIds)]
    .map((id) => threads.get(id))
    .filter((k): k is R => !!k && test(k) && reaches(k.account_id) && (!inCategory || inCategory.has(k.id, p.categoryId)) && !hidden?.(k.id) && (!inPart || inPart(k)) && after(k));
  return keepInPage(page, kept.map(summary));
}

/** A view's thread ids above `after`, ascending, up to `limit`: a category walks its memberships, not the whole mailbox. */
export function scopeThreadIds(c: Ctx, asked: ScopeParams & { after?: number; limit: number }): number[] {
  const s = scoped(asked);
  if (!s) return [];
  const { p, reaches } = s;
  if (p.folder !== undefined) return folderScopeIds(c, p);
  if (p.tab !== undefined) return tabScopeIds(c, p, s.scope);
  const threads = T(c, "threads");
  const test = VIEW_TEST[p.view];
  // ascending ids, seeked past the last page and walked until this one is full
  // (the unread filter: only the unread ids, so a scope of few or none never walks the read mailbox)
  const filter = listFilterOf(p);
  if (filter === "waiting" && p.categoryId === undefined) return waitingScope(c, p, reaches);
  const cutoff = filter === "waiting" ? waitingFrom(p.now) : null;
  const ids = p.categoryId !== undefined ? c.scopes.category(c, p.categoryId) : filter ? c.scopes.matching(c, filter) : c.scopes.threads(c);
  const hidden = hiddenFor(c, p);
  const inPart = partTest(p);
  const out: number[] = [];
  for (let i = seekAfter(ids, p.after ?? 0); i < ids.length && out.length < p.limit; i++) {
    const t = threads.get(ids[i]!);
    if (t && test(t) && reaches(t.account_id) && (!filter || FILTER_TEST[filter](t)) && (cutoff === null || t.waiting_since >= cutoff) && !hidden?.(t.id) && (!inPart || inPart(t))) out.push(t.id as number);
  }
  return out;
}

/**
 * Waiting's scope (Codex R9): the window's part of its date order, from the
 * top to the cutoff, ordered by id after; the threads that wait in the last
 * 30 days, never every thread that ever waited.
 */
function waitingScope(c: Ctx, p: ScopeParams & { after?: number; limit: number }, reaches: (accountId: number) => boolean): number[] {
  const threads = T(c, "threads");
  const test = VIEW_TEST[p.view];
  const cutoff = waitingFrom(p.now);
  const after = p.after ?? 0;
  const hidden = hiddenFor(c, p);
  const inPart = partTest(p);
  const ids: number[] = [];
  for (const id of c.filterOrders.waiting.current(threads)) {
    const t = threads.get(id)!;
    if (t.last_date < cutoff) break;
    if (t.waiting_since >= cutoff && id > after && test(t) && reaches(t.account_id) && !hidden?.(id) && (!inPart || inPart(t))) ids.push(id);
  }
  return ids.sort((x, y) => x - y).slice(0, p.limit);
}

export function summariesInOrder(c: Ctx, ids: readonly number[]): ThreadSummary[] {
  const threads = T(c, "threads");
  return ids
    .map((id) => threads.get(id))
    .filter((t): t is R => !!t)
    .sort((x, y) => y.last_date - x.last_date || y.id - x.id)
    .map((t) => toSummary(c, t));
}

export function getThread(c: Ctx, threadId: number): StoredThreadDetail | null {
  const t = T(c, "threads").get(threadId);
  if (!t) return null;
  const messages = T(c, "messages")
    .by("fk_thread_id", threadId)
    .sort((x, y) => x.date - y.date || x.id - y.id);
  const attachments = T(c, "attachments");
  return {
    thread: { ...toSummary(c, t), inInbox: t.in_inbox === 1, inTrash: t.in_trash === 1, inSpam: t.in_spam === 1 },
    messages: messages.map((m): MessageDetail => {
      const body = c.body(m.id);
      return {
        id: m.id,
        threadId: m.thread_id,
        accountId: m.account_id,
        // repaired at read (plan 34): mail an older parser stored reads right, no backfill
        ...storedAddresses(m as Parameters<typeof storedAddresses>[0]),
        subject: m.subject,
        date: m.date,
        snippet: m.snippet,
        bodyText: body?.body_text ?? null,
        bodyHtml: body?.body_html ?? null,
        bodyState: m.body_state,
        attachmentState: m.attachments_captured === 1 ? "complete" : m.attachments_captured === 2 ? "unavailable" : "pending",
        ...(m.attachments_captured === 2 && m.body_state !== "full" ? { bodyUnavailable: "size" as const } : {}),
        isRead: m.is_read === 1,
        isStarred: m.is_starred === 1,
        isSent: m.is_sent === 1,
        hasAttachments: m.has_attachments === 1,
        isSpam: m.is_spam === 1,
        isTrash: m.is_trash === 1,
        isDraft: m.is_draft === 1,
        rfcMessageId: m.rfc_message_id,
        references: m.references_json === "[]" ? [] : JSON.parse(m.references_json),
        listId: m.list_id,
        attachments: m.has_attachments
          ? attachments
              .by("fk_message_id", m.id)
              .sort((x, y) => x.id - y.id)
              .map((a): AttachmentInfo => ({ id: a.id, filename: a.filename, mime: a.mime, size: a.size, assetId: a.asset_id ?? undefined, contentId: a.content_id ?? null }))
          : [],
      };
    }),
    // plan 561: match newsletterSenders' exact predicate (newsletter = 1 and non-null newsletter_from)
    newsletterFrom: t.newsletter === 1 && t.newsletter_from != null ? String(t.newsletter_from) : null,
  };
}

/** To sort's number per category; plan 323: not the threads of accounts out of the all-accounts Inbox (plan 238). */
/** `scope` (plan 326): a space's To sort, its accounts' (one out of the all-accounts Inbox too). */
export function pendingSuggestionCounts(c: Ctx, out = accountsOutOfInbox(c.db), scope?: AccountScope): Record<number, number> {
  const counts: Record<number, number> = {};
  const threads = T(c, "threads");
  const memberships = T(c, "thread_categories");
  for (const d of T(c, "cls_decisions").by("kind", "suggest")) {
    if (d.outcome !== null) continue;
    const t = threads.get(d.thread_id);
    if (!t || t.in_trash || t.in_spam || (scope ? !inAccountScope(scope, t.account_id) : out?.has(t.account_id)) || memberships.has(d.thread_id, d.category_id)) continue;
    counts[d.category_id] = (counts[d.category_id] ?? 0) + 1;
  }
  return counts;
}

/** `accounts` (plan 326): a space's counts, as SQLite's `getCounts` says. */
export function getCounts(c: Ctx, now: number, accounts?: readonly number[]): Counts {
  const scope = accounts === undefined ? undefined : accountScope({ accounts });
  const byAccount: Record<number, number> = {};
  let inboxUnread = 0;
  const threads = T(c, "threads");
  const hidden = inboxHiddenTest(c);
  // plan 238: an account out of the all-accounts Inbox keeps its own count, not a share of the total
  const out = accountsOutOfInbox(c.db);
  const total = (accountId: number) => (scope ? inAccountScope(scope, accountId) : !out?.has(accountId));
  // plan 86: unread threads per Gmail tab, from the tab's unread index (its buckets' sizes)
  const tabUnread: Record<string, number> = {};
  // unread threads in each account's Archive and Spam
  const viewUnread: Record<string, number> = {};
  for (const t of threads.all()) {
    if (!(t.unread_count > 0)) continue;
    if (t.in_inbox === 1 && !hidden?.(t.id)) {
      byAccount[t.account_id] = (byAccount[t.account_id] ?? 0) + 1;
      if (total(t.account_id)) inboxUnread++;
    }
    for (const v of COUNTED_VIEWS) if (VIEW_TEST[v](t)) viewUnread[viewRef(t.account_id, v)] = (viewUnread[viewRef(t.account_id, v)] ?? 0) + 1;
  }
  // each account's own tabs (plan 275: Outlook's Other, bucket 3)
  for (const a of T(c, "accounts").all()) {
    for (const tab of tabsOf(a.kind as string)) {
      const n = threads.bucket("tab_unread", a.id, TAB_CODE[tab])?.size ?? 0;
      if (n) tabUnread[tabRef(a.id, tab)] = n;
    }
  }
  const categoryUnread: Record<number, number> = {};
  const categoryTotal: Record<number, number> = {};
  for (const tc of T(c, "thread_categories").all()) {
    const t = threads.get(tc.thread_id)!;
    if (t.in_trash || t.in_spam || (scope && !inAccountScope(scope, t.account_id))) continue;
    categoryTotal[tc.category_id] = (categoryTotal[tc.category_id] ?? 0) + 1;
    // plan 483: a category's list is its Inbox, and its count says what that shows
    categoryUnread[tc.category_id] = (categoryUnread[tc.category_id] ?? 0) + (t.unread_count > 0 && t.in_inbox === 1 ? 1 : 0);
  }
  return { inboxUnread, inboxUnreadByAccount: byAccount, categoryUnread, categoryTotal, categorySuggestions: pendingSuggestionCounts(c, out, scope), ...waitingCounts(c, now, scope), folderUnread: folderUnreadCounts(c), tabUnread, viewUnread };
}

/** Plan 419: see the store's `newsletterSenders`. */
export function newsletterSenders(c: Ctx, threadIds: readonly number[]): { threadId: number; email: string; name: string }[] {
  const threads = T(c, "threads");
  const messages = T(c, "messages");
  const out: { threadId: number; email: string; name: string }[] = [];
  for (const id of threadIds) {
    const t = threads.get(id);
    if (!t || t.newsletter !== 1 || t.newsletter_from == null) continue;
    const key = String(t.newsletter_from);
    let m: Row | undefined;
    for (const r of messages.by("fk_thread_id", id)) if (addressKey(String(r.from_email ?? "")) === key && (!m || r.date > (m.date as number) || (r.date === m.date && r.id > (m.id as number)))) m = r;
    out.push({ threadId: id, email: m ? String(m.from_email) : key, name: m ? cleanFromName(String(m.from_name ?? "")) : "" });
  }
  return out;
}

/**
 * Plan 419 (SQLite's inboxPartCounts): unread threads in each of the phone's pills, with the lists' own tests, from the
 * unread order (never the read mailbox); Promotions from the tab's unread index over the accounts the backend resolved.
 */
export function inboxPartCounts(c: Ctx, s: InboxPartScope): InboxPartCounts {
  const out: InboxPartCounts = { main: 0, newsletters: 0, promotions: 0, all: 0 };
  const threads = T(c, "threads");
  // an empty scope reaches nothing, Promotions included (Astra's code review 9)
  const scope = accountScope(s);
  if (scope.kind === "none") return out;
  const news = newsletterTest(s.notNewsletters);
  // plan 439: Promotions less its newsletters, as the pill's list
  for (const id of new Set(s.tabAccounts)) {
    for (const k of threads.bucket("tab_unread", id, TAB_CODE.promotions) ?? []) {
      const t = threads.rows.get(k);
      if (t && !news(t)) out.promotions++;
    }
  }
  // all accounts leave plan 238's out; a space names its own
  const kept = scope.kind === "all" ? accountsOutOfInbox(c.db) : null;
  const hidden = inboxHiddenTest(c, false);
  const tabbed = tabHiddenTest(c.db);
  for (const id of c.filterOrders.unread.current(threads)) {
    const t = threads.get(id)!;
    if (t.in_inbox !== 1 || !inAccountScope(scope, t.account_id) || kept?.has(t.account_id) || hidden?.(id)) continue;
    out.all++;
    // plan 439: a newsletter is one whatever tab it's in; the main part is the plain Inbox's rest
    if (news(t)) out.newsletters++;
    else if (!tabbed?.(t)) out.main++;
  }
  return out;
}

/** Inbox threads waiting for your reply (plan 17): the waiting order from the top to the cutoff; unknown while facts are pending. */
export function waitingCounts(c: Ctx, now: number, scope?: AccountScope): Pick<Counts, "inboxWaiting" | "inboxWaitingByAccount"> {
  if (!factsReady(c.db, c.facts)) return { inboxWaiting: null, inboxWaitingByAccount: {} };
  const threads = T(c, "threads");
  const cutoff = waitingCutoff(now);
  const byAccount: Record<number, number> = {};
  let total = 0;
  const hidden = inboxHiddenTest(c);
  const out = accountsOutOfInbox(c.db);
  for (const id of c.filterOrders.waiting.current(threads)) {
    const t = threads.get(id)!;
    if (t.last_date < cutoff) break;
    if (t.waiting_since < cutoff || t.in_inbox !== 1 || hidden?.(id)) continue;
    byAccount[t.account_id] = (byAccount[t.account_id] ?? 0) + 1;
    if (scope ? inAccountScope(scope, t.account_id) : !out?.has(t.account_id)) total++;
  }
  return { inboxWaiting: total, inboxWaitingByAccount: byAccount };
}

// ───────────────────────────── accounts, categories, filters ─────────────────────────────

const DEFAULT_SYNC: AccountSyncState = { status: "idle", syncedSince: null, bodiesPending: 0, lastError: null, lastSyncAt: null };

const toAccount = (r: R): Account => ({
  id: r.id,
  kind: r.kind,
  email: r.email,
  displayName: r.display_name,
  color: categoryColor(r.color),
  ...nativePrefs(r.native_senders),
  ...accountPrefs(JSON.parse(r.provider_config) as AccountPrefs, r.display_name),
  syncState: { ...DEFAULT_SYNC, ...JSON.parse(r.sync_state) },
});

const byPosition = (x: R, y: R) => x.position - y.position || x.id - y.id;

export function listAccounts(c: Ctx): Account[] {
  return [...T(c, "accounts").all()].sort(byPosition).map(toAccount);
}

export function getAccount(c: Ctx, id: number): Account | null {
  const r = T(c, "accounts").get(id);
  return r ? toAccount(r) : null;
}

export function getAccountConfig<V>(c: Ctx, id: number): { config: V; secretRef: string | null } | null {
  const r = T(c, "accounts").get(id);
  return r ? { config: JSON.parse(r.provider_config) as V, secretRef: r.secret_ref } : null;
}

export function createAccount(c: Ctx, a: { kind: AccountKind; email: string; displayName: string; color: string; providerConfig?: unknown; secretRef?: string | null }, now: number): Account {
  if (!isAccountKind(a.kind)) throw new Error("Unknown account kind");
  return c.db.tx(() => {
    const accounts = T(c, "accounts");
    const id = Math.max(getSetting(c, "account_id_hwm", 0), accounts.highestKey()) + 1;
    setSetting(c, "account_id_hwm", id);
    let position = -1;
    for (const r of accounts.all()) position = Math.max(position, r.position);
    accounts.insert({ id, kind: a.kind, email: a.email.toLowerCase(), display_name: a.displayName, color: a.color, provider_config: JSON.stringify(a.providerConfig ?? {}), secret_ref: a.secretRef ?? null, sync_state: "{}", position: position + 1, created_at: now });
    return getAccount(c, id)!;
  });
}

export function updateAccount(c: Ctx, id: number, patch: AccountPatch): Account | null {
  const accounts = T(c, "accounts");
  const r = accounts.get(id);
  if (!r) return null;
  const prefs = patchesAccountPrefs(patch);
  accounts.update(r, {
    ...(patch.displayName !== undefined ? { display_name: patch.displayName } : {}),
    ...(patch.color !== undefined ? { color: patch.color } : {}),
    ...(prefs ? { provider_config: JSON.stringify(withAccountPrefs(JSON.parse(r.provider_config) as AccountPrefs, patch)) } : {}),
  });
  return getAccount(c, id);
}

/** Plan 169: positions in the given order; accounts it leaves out keep their order after those. */
export function reorderAccounts(c: Ctx, ids: readonly number[]): Account[] {
  const accounts = T(c, "accounts");
  const current = listAccounts(c).map((x) => x.id);
  const order = [...new Set(ids.filter((id) => current.includes(id))), ...current.filter((id) => !ids.includes(id))];
  order.forEach((id, position) => accounts.update(accounts.get(id)!, { position }));
  return listAccounts(c);
}

export function listCategories(c: Ctx): Category[] {
  return [...T(c, "categories").all()].sort(byPosition).map((r) => {
    const forward = readRuleState(r.forward_json);
    return { id: r.id, name: r.name, color: categoryColor(r.color), position: r.position, autoApply: r.auto_apply === 1, showInInbox: r.show_in_inbox !== 0, ...(forward && { forward: { addresses: forward.addresses ?? [], enabled: forward.enabled, since: forward.since } }), ...(r.ai_note && { aiNote: r.ai_note as string }), ...(typeof r.sync_id === "string" && { syncId: r.sync_id }) };
  });
}

/** `syncId` (plan 321): another device's category, under its name there; absent: a new one */
export function createCategory(c: Ctx, name: string, color: CategoryColor, { showInInbox = true, syncId }: { showInInbox?: boolean; syncId?: string } = {}): Category {
  const categories = T(c, "categories");
  const sync = syncId ?? c.uuid();
  // SQL's unique index
  if (categories.by("sync", sync).length) throw new Error("A category has this sync id already");
  let position = -1;
  for (const r of categories.all()) position = Math.max(position, r.position);
  const row: R = { id: nextCategoryId(c.db), name, color, position: position + 1, auto_apply: 1, show_in_inbox: showInInbox ? 1 : 0, sync_id: sync };
  categories.insert(row);
  return { id: row.id, name, color: categoryColor(color), position: position + 1, autoApply: true, showInInbox, syncId: sync };
}

export function updateCategory(c: Ctx, id: number, patch: CategoryPatch): Category | null {
  const categories = T(c, "categories");
  const r = categories.get(id);
  if (r) {
    categories.update(r, {
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(patch.color !== undefined ? { color: patch.color } : {}),
      ...(patch.position !== undefined ? { position: patch.position } : {}),
      ...(patch.autoApply !== undefined ? { auto_apply: patch.autoApply ? 1 : 0 } : {}),
      ...(patch.showInInbox !== undefined ? { show_in_inbox: patch.showInInbox ? 1 : 0 } : {}),
      ...(patch.aiNote !== undefined ? { ai_note: patch.aiNote?.trim() || null } : {}),
    });
  }
  return listCategories(c).find((x) => x.id === id) ?? null;
}

/** Positions in the given order; categories it leaves out keep their order after those. */
export function reorderCategories(c: Ctx, ids: readonly number[]): Category[] {
  const categories = T(c, "categories");
  const current = listCategories(c).map((x) => x.id);
  const order = [...new Set(ids.filter((id) => current.includes(id))), ...current.filter((id) => !ids.includes(id))];
  order.forEach((id, position) => categories.update(categories.get(id)!, { position }));
  return listCategories(c);
}

// plan 90: a record written before `auto` existed is automatic when SimilarFilters made it (manual with a learned key), as SQL's v35 backfill says
const autoOf = (r: R): boolean => (r.auto === undefined ? r.source === "manual" && r.learned_key != null : r.auto === 1);
const toFilter = (r: R): Filter => ({ id: r.id, name: r.name, enabled: r.enabled === 1, source: r.source, auto: autoOf(r), rule: JSON.parse(r.rule_json) as FilterRule, hits: r.hits, createdAt: r.created_at, ...(readRuleState(r.forward_json)?.enabled === false && { forwardPaused: true }), ...(readRuleState(r.forward_json) && { forwardSince: readRuleState(r.forward_json)!.since }), ...(typeof r.sync_id === "string" && { syncId: r.sync_id }), ...(typeof r.learned_key === "string" && { learnedKey: r.learned_key }) });

export function listFilters(c: Ctx): Filter[] {
  return [...T(c, "filters").all()].sort(byPosition).map(toFilter);
}

export function getFilter(c: Ctx, id: number): Filter | null {
  const r = T(c, "filters").get(id);
  return r ? toFilter(r) : null;
}

export function saveFilter(c: Ctx, f: FilterSave, now: number): Filter {
  const filters = T(c, "filters");
  return c.db.tx(() => {
    const ruleJson = JSON.stringify(f.rule);
    if (f.id !== undefined) {
      const previous = filters.get(f.id);
      // plan 90: an automatic write only lands on the filter it read (an edit or a deletion meanwhile wins)
      if (f.expect && (!previous || !sameFilterState(filterState(toFilter(previous)), f.expect))) throw new RpcError("CANCELLED", L("errors.filterChanged"));
      if (!previous) return getFilter(c, f.id)!;
      if (previous.rule_json !== ruleJson && !f.keepApplications) for (const a of T(c, "filter_applications").by("fk_filter_id", f.id)) T(c, "filter_applications").deleteRow(a);
      const wasEnabled = previous.enabled === 1;
      filters.update(previous, { name: f.name, enabled: f.enabled ? 1 : 0, source: f.source, rule_json: ruleJson, auto: (f.auto ?? autoOf(previous)) ? 1 : 0 });
      reserveCategoryIds(c.db, categoryReferenceCeiling(ruleJson));
      saveFilterForward(c, f.id, wasEnabled, now, f.forwardPaused === true);
      return getFilter(c, f.id)!;
    }
    let position = -1;
    for (const r of filters.all()) position = Math.max(position, r.position);
    const sync = f.syncId ?? c.uuid();
    // SQL's unique index
    if (filters.by("sync", sync).length) throw new Error("A filter has this sync id already");
    const row: R = { id: undefined, name: f.name, enabled: f.enabled ? 1 : 0, source: f.source, auto: f.auto ? 1 : 0, rule_json: ruleJson, learned_key: f.learnedKey ?? null, hits: 0, position: position + 1, created_at: now, last_applied_at: null, sync_id: sync };
    filters.insert(row);
    reserveCategoryIds(c.db, categoryReferenceCeiling(ruleJson));
    saveFilterForward(c, row.id, false, now, f.forwardPaused === true);
    return getFilter(c, row.id)!;
  });
}

export function claimFilterApplications(c: Ctx, filterId: number, messageIds: readonly number[], now: number): number[] {
  const fresh: number[] = [];
  const applications = T(c, "filter_applications");
  for (const id of messageIds) if (applications.insert({ filter_id: filterId, message_id: id, applied_at: now })) fresh.push(id);
  if (fresh.length > 0) {
    const filters = T(c, "filters");
    const f = filters.get(filterId);
    if (f) filters.update(f, { hits: f.hits + fresh.length, last_applied_at: now });
  }
  return fresh;
}

// ───────────────────────────── rules ─────────────────────────────

/** core's evaluator per message (the SQL compiler is held to it by the parity suite; here it is the implementation). */
export function ruleMessage(m: R, bodyText: string | null): RuleMessage {
  return { accountId: m.account_id, fromName: m.from_name, fromEmail: m.from_email, recipients: m.recipients_text, subject: m.subject, snippet: m.snippet, bodyText, bodyComplete: m.body_state === "full", listId: m.list_id, hasAttachments: m.has_attachments === 1, date: m.date };
}

export { ruleAwaitsBody, ruleNeedsBody, ruleReadsBody } from "@terno/core";

/**
 * Plan 282: of these messages, those in conversations no one you've written to took part in (what a rule Terno made may
 * move: `sparesCorrespondents`), as packages/db's
 */
export function withoutCorrespondents(c: Ctx, messageIds: readonly number[]): number[] {
  const messages = T(c, "messages");
  const people = T(c, "correspondents");
  const spared = new Map<number, boolean>();
  const written = (threadId: number) => {
    let s = spared.get(threadId);
    if (s === undefined) {
      s = messages.by("fk_thread_id", threadId).some((o) => {
        if (o.is_sent === 1) return false;
        return correspondentKeys(String(o.from_email)).some((k) => {
          const who = people.get(k);
          return who?.written === 1 && who.own !== 1;
        });
      });
      spared.set(threadId, s);
    }
    return s;
  };
  return messageIds.filter((id) => {
    const m = messages.get(id);
    return !!m && !written(m.thread_id as number);
  });
}

/** Messages (not in trash) matching a rule among the given ones (their bodies read ahead when the rule needs them). */
export function findRuleMatches(c: Ctx, rule: FilterRule, now: number, messageIds: readonly number[]): { messageIds: number[]; threadIds: number[] } {
  const messages = T(c, "messages");
  const needsBody = ruleNeedsBody(rule);
  // a text rule (plan 89) reads a complete body, and decides an incomplete one on its subject
  const readsBody = ruleReadsBody(rule);
  const ids: number[] = [];
  const threads = new Set<number>();
  for (const id of messageIds) {
    const m = messages.get(id);
    if (!m || m.is_trash || m.is_spam || (needsBody && m.body_state !== "full")) continue;
    const body = readsBody && m.body_state === "full" ? c.body(id) : null;
    const message = ruleMessage(m, body?.body_text ?? null);
    if (body?.capture_id) message.testBody = (op, value) => c.bodyTest!(body.capture_id!, op, value);
    if (!evaluateRule(rule, message, now)) continue;
    ids.push(id);
    threads.add(m.thread_id);
  }
  return { messageIds: ids, threadIds: [...threads] };
}

// ───────────────────────────── ops ─────────────────────────────

// plan 275 (code review #3): a category move too, so a retry in backoff never takes back the undo that came after it
const SUPERSEDABLE = new Set(["read", "star", "category"]);
// plan 259: returnTo, an Outlook undo back to Archive, Sent or Drafts, is ordered after the action it takes back
const GROUP: Record<string, string> = { markRead: "read", markUnread: "read", star: "star", unstar: "star", archive: "location", trash: "location", spam: "location", notSpam: "location", moveToInbox: "location", moveToFolder: "location", leaveFolder: "location", returnTo: "location", toNoCategory: "category", toPrimary: "category", toPromotions: "category", toSocial: "category", toUpdates: "category", toForums: "category", toOther: "category" };
export const MAX_OP_ATTEMPTS = 8;

const targetOf = (op: R) => JSON.parse(op.target_json) as { messageIds?: number[] } & Record<string, unknown>;

function dropTargets(c: Ctx, opId: string, messageIds?: Iterable<number>): void {
  const targets = T(c, "op_targets");
  if (!messageIds) for (const t of targets.by("fk_op_id", opId)) targets.deleteRow(t);
  else for (const m of messageIds) targets.delete(opId, m);
}

export function enqueueOp(c: Ctx, op: { accountId: number; kind: string; target: { messageIds?: number[] } & Record<string, unknown>; payload?: unknown }, now: number, intentVersion?: number): string | null {
  const ops = T(c, "ops");
  const targetJson = JSON.stringify(op.target);
  const group = GROUP[op.kind];
  return c.db.tx(() => {
    const flagVersion = localFlagIntent(idbFlags(c), op.accountId, op.target.messageIds ?? [], op.kind, intentVersion);
    if (group && SUPERSEDABLE.has(group) && op.target.messageIds?.length) {
      const mine = new Set(op.target.messageIds);
      const overlapping = new Set<string>();
      for (const m of mine) for (const t of T(c, "op_targets").by("message", m)) if (t.grp === group) overlapping.add(t.op_id);
      for (const id of overlapping) {
        const older = ops.get(id);
        if (!older || older.account_id !== op.accountId || older.state !== "queued") continue;
        const target = targetOf(older);
        const remaining = (target.messageIds ?? []).filter((m) => !mine.has(m));
        const removed = (target.messageIds ?? []).filter((m) => mine.has(m));
        for (const messageId of removed) bindFlagTarget(idbFlags(c), idbFlags(c).op(older.id)!, messageId, null);
        settleFlagEffects(idbFlags(c), idbFlags(c).op(older.id)!, "removed", removed);
        if (remaining.length === 0) ops.deleteRow(older);
        else {
          ops.update(older, { target_json: JSON.stringify({ ...target, messageIds: remaining }) });
          dropTargets(c, id, mine);
        }
      }
    }
    const id = c.uuid();
    ops.insert({ id, seq: ops.peak("seq") + 1, account_id: op.accountId, kind: op.kind, target_json: targetJson, payload_json: JSON.stringify(op.payload ?? {}), state: "queued", attempts: 0, next_attempt_at: 0, last_error: null, created_at: now, updated_at: now });
    const flagged = idbFlags(c).op(id)!;
    for (const messageId of new Set(op.target.messageIds ?? [])) {
      T(c, "op_targets").insert({ op_id: id, message_id: messageId, grp: group ?? op.kind });
      bindFlagTarget(idbFlags(c), flagged, messageId, flagVersion);
    }
    return id;
  });
}

const opRow = (r: R): OpRow => ({ id: r.id, seq: r.seq, account_id: r.account_id, kind: r.kind, target_json: r.target_json, payload_json: r.payload_json, state: r.state, attempts: r.attempts, next_attempt_at: r.next_attempt_at, last_error: r.last_error, created_at: r.created_at });

/**
 * A location op waits for older unsettled location ops on the same messages. Each message's oldest
 * unsettled location op is looked up once a pass and only when asked (Codex review): asking per op
 * walked every op on a shared message for each of them (quadratic with a long queue on one thread),
 * and building the whole map up front walked every target of a bulk move on every pass. An op stops
 * at its first blocked message.
 */
function locationBlockers(c: Ctx): (o: R) => boolean {
  const ops = T(c, "ops");
  const targets = T(c, "op_targets");
  const oldest = new Map<number, number>();
  const oldestOn = (messageId: number): number => {
    let seq = oldest.get(messageId);
    if (seq !== undefined) return seq;
    seq = Infinity;
    for (const t of targets.by("message", messageId)) {
      if (t.grp !== "location") continue;
      const o2 = ops.get(t.op_id);
      if (o2 && (o2.state === "queued" || o2.state === "running") && o2.seq < seq) seq = o2.seq as number;
    }
    oldest.set(messageId, seq);
    return seq;
  };
  return (o) => {
    for (const key of targets.keysBy("fk_op_id", o.id)) {
      const mine = targets.get(key)!;
      if (mine.grp === "location" && oldestOn(mine.message_id as number) < o.seq) return true;
    }
    return false;
  };
}

function admittedOps(c: Ctx, input?: OpAdmission): (o: R) => boolean {
  const admits = opAdmitter(input);
  return (o) => admits(o.account_id as number, T(c, "accounts").get(o.account_id)?.kind as string | undefined, o.kind as string, o.kind === "send" && JSON.parse(o.target_json).smtpSender !== undefined);
}
export function claimReadyOps(c: Ctx, now: number, limit: number, admission?: OpAdmission): OpRow[] {
  const ops = T(c, "ops");
  const admitted = admission && admittedOps(c, admission);
  return c.db.tx(() => {
    const ready = ops.by("state", "queued").filter((o) => o.next_attempt_at <= now && (!admitted || admitted(o))).sort((x, y) => x.seq - y.seq);
    // claiming moves queued → running: both count as blockers, so the map stays right for the pass
    const blocked = locationBlockers(c);
    const out: OpRow[] = [];
    for (const o of ready) {
      if (out.length >= limit) break;
      if (blocked(o)) continue;
      const running = ops.update(o, { state: "running", attempts: o.attempts + 1, updated_at: now });
      out.push(opRow(running));
    }
    return out;
  });
}

/** When the next op can be claimed (see the SQL store's nextOpAttemptAt): blocked and parked ones aren't due. */
export function nextOpAttemptAt(c: Ctx, admission?: OpAdmission): number | null {
  const admitted = admission && admittedOps(c, admission);
  const blocked = locationBlockers(c);
  let t: number | null = null;
  for (const o of T(c, "ops").by("state", "queued")) {
    if ((admitted && !admitted(o)) || o.next_attempt_at >= AWAITING_HOME || (t !== null && o.next_attempt_at >= t) || blocked(o)) continue;
    t = o.next_attempt_at;
  }
  return t;
}

export function getOp(c: Ctx, id: string): OpRow | null {
  const r = T(c, "ops").get(id);
  return r ? opRow(r) : null;
}

export function completeOp(c: Ctx, id: string, now: number): void {
  const ops = T(c, "ops");
  const r = ops.get(id);
  if (r && idbFlags(c).clock(r.account_id) && operationFlagFields(r.kind).length) {
    if (r.state !== "running") return;
    settleFlagEffects(idbFlags(c), idbFlags(c).op(id)!, "success");
  }
  if (r) ops.update(r, { state: "succeeded", last_error: null, updated_at: now });
  dropTargets(c, id);
}

function yieldToNewerOps(c: Ctx, id: string): boolean {
  const ops = T(c, "ops");
  const targets = T(c, "op_targets");
  const op = ops.get(id);
  const group = op ? GROUP[op.kind] : undefined;
  if (!op || !group || !SUPERSEDABLE.has(group)) return true;
  const covered = new Set<number>();
  for (const t1 of targets.by("fk_op_id", id)) {
    for (const t2 of targets.by("message", t1.message_id)) {
      if (t2.grp !== t1.grp) continue;
      const o2 = ops.get(t2.op_id);
      if (o2 && o2.seq > op.seq && o2.account_id === op.account_id && o2.state !== "failed") covered.add(t2.message_id);
    }
  }
  if (covered.size === 0) return true;
  const target = targetOf(op);
  const remaining = (target.messageIds ?? []).filter((m) => !covered.has(m));
  if (remaining.length === 0) {
    settleFlagEffects(idbFlags(c), idbFlags(c).op(id)!, "removed");
    ops.deleteRow(op);
    return false;
  }
  ops.update(op, { target_json: JSON.stringify({ ...target, messageIds: remaining }) });
  settleFlagEffects(idbFlags(c), idbFlags(c).op(id)!, "removed", [...covered]);
  dropTargets(c, id, covered);
  return true;
}

export function pruneOpTargets(c: Ctx, messageIds: readonly number[]): void {
  messageIds = messageIds.filter((id) => !T(c, "imap_identity_holds").has(id));
  if (messageIds.length === 0) return;
  const ops = T(c, "ops");
  const targets = T(c, "op_targets");
  const gone = new Set(messageIds);
  const affected = new Set<string>();
  for (const m of gone) for (const t of targets.by("message", m)) affected.add(t.op_id);
  for (const id of affected) {
    const op = ops.get(id);
    if (!op || !["queued", "running", "unknown"].includes(op.state)) continue;
    const target = targetOf(op);
    const remaining = (target.messageIds ?? []).filter((m) => !gone.has(m));
    if (remaining.length === 0 && op.kind !== "send") ops.deleteRow(op);
    else ops.update(op, { target_json: JSON.stringify({ ...target, messageIds: remaining }) });
  }
  for (const m of gone) for (const t of targets.by("message", m)) targets.deleteRow(t);
}

/** See the SQL store's failOp: backoff, or parked for the network (an outage gives the attempt back). */
export function failOp(c: Ctx, id: string, error: string, retryable: boolean, now: number, park?: OpPark): OpState {
  const ops = T(c, "ops");
  const op = ops.get(id);
  if (!op) return "failed";
  if (op.state !== "running") return op.state;
  const deferring = !!park && "deferred" in park && now - op.created_at < DEFERRED_RETRY_MS;
  const state: OpState = retryable && (park?.keepAttempt || op.attempts < MAX_OP_ATTEMPTS || deferring) ? "queued" : "failed";
  const delay = Math.min(1000 * 2 ** (op.attempts - 1), 300_000);
  const attempts = park?.keepAttempt ? Math.max(op.attempts - 1, 0) : op.attempts;
  ops.update(op, { state, attempts, last_error: error, next_attempt_at: park && state === "queued" && !("deferred" in park) ? ("retryAt" in park ? Math.max(now + delay, park.retryAt) : "identity" in park ? AWAITING_IDENTITY : AWAITING_NETWORK) : now + delay, updated_at: now });
  if (state === "failed") { settleFlagEffects(idbFlags(c), idbFlags(c).op(id)!, "removed"); dropTargets(c, id); }
  else if (!(park && "identity" in park) && !yieldToNewerOps(c, id)) return "succeeded";
  return state;
}

export function awaitAuthOp(c: Ctx, id: string, error: string, now: number): void {
  const ops = T(c, "ops");
  const op = ops.get(id);
  if (op && op.state === "running") ops.update(op, { state: "queued", attempts: Math.max(op.attempts - 1, 0), next_attempt_at: AWAITING_AUTH, last_error: error, updated_at: now });
}

/** A claimed op that never reached its provider goes back exactly as it was (quit or update before it started). */
export function releaseOp(c: Ctx, id: string, now: number): void {
  const ops = T(c, "ops");
  const op = ops.get(id);
  if (op && op.state === "running") ops.update(op, { state: "queued", attempts: Math.max(op.attempts - 1, 0), updated_at: now });
}

export function resumeAuthOps(c: Ctx, accountId: number, now: number): string[] {
  const ops = T(c, "ops");
  const out: string[] = [];
  // the queued ops only: an account's ops include its whole history (every success), and this runs on every sync
  for (const o of ops.by("state", "queued")) {
    if (o.next_attempt_at !== AWAITING_AUTH || o.account_id !== accountId) continue;
    ops.update(o, { next_attempt_at: 0, updated_at: now });
    out.push(o.id);
  }
  return out;
}

/** Plan 321 §5: a forward's send this device may not make now waits for the home to confirm: the attempt given back. */
export function awaitHomeOp(c: Ctx, id: string, error: string, now: number): void {
  const ops = T(c, "ops");
  const op = ops.get(id);
  if (op && op.state === "running") ops.update(op, { state: "queued", attempts: Math.max(op.attempts - 1, 0), next_attempt_at: AWAITING_HOME, last_error: error, updated_at: now });
}

/** …the home confirmed (one account's, or all with null): its parked forward sends are ready now. */
export function resumeHomeOps(c: Ctx, accountId: number | null, now: number): string[] {
  const ops = T(c, "ops");
  const out: string[] = [];
  for (const o of ops.by("state", "queued")) {
    if (o.next_attempt_at !== AWAITING_HOME || (accountId !== null && o.account_id !== accountId)) continue;
    ops.update(o, { next_attempt_at: 0, last_error: null, updated_at: now });
    out.push(o.id);
  }
  return out;
}

export function resumeNetworkOps(c: Ctx, accountId: number | null, now: number): string[] {
  const ops = T(c, "ops");
  const out: string[] = [];
  // the queued ops only: an account's ops include its whole history (every success), and this runs on every sync
  for (const o of ops.by("state", "queued")) {
    if (o.next_attempt_at !== AWAITING_NETWORK || (accountId !== null && o.account_id !== accountId)) continue;
    ops.update(o, { next_attempt_at: 0, updated_at: now });
    out.push(o.id);
  }
  return out;
}

export function markOpUnknown(c: Ctx, id: string, error: string, now: number): void {
  const ops = T(c, "ops");
  const op = ops.get(id);
  if (op && op.state === "running") {
    settleFlagEffects(idbFlags(c), idbFlags(c).op(id)!, "unknown");
    ops.update(op, { state: "unknown", last_error: error, updated_at: now });
  }
}

export function recoverOps(c: Ctx, now: number): { requeued: number; unknown: number } {
  const ops = T(c, "ops");
  return c.db.tx(() => {
    let unknown = 0;
    const running: string[] = [];
    // only running ops (by() returns a snapshot array, safe to mutate during iteration)
    for (const o of ops.by("state", "running")) {
      if (o.kind === "send") {
        ops.update(o, { state: "unknown", last_error: "Interrupted while sending", updated_at: now });
        unknown++;
      } else running.push(o.id);
    }
    for (const id of running) ops.update(ops.get(id)!, { state: "queued", updated_at: now });
    for (const id of running) yieldToNewerOps(c, id);
    return { requeued: running.length, unknown };
  });
}

export function listRecentOps(c: Ctx, limit: number): OpRow[] {
  const since = Date.now() - 3_600_000;
  return [...T(c, "ops").all()]
    .filter((o) => o.state !== "succeeded" || o.updated_at > since)
    .sort((x, y) => y.seq - x.seq)
    .slice(0, limit)
    .map(opRow);
}

export function messagesWithPendingOps(c: Ctx, accountId: number): Set<number> {
  const out = new Set<number>();
  const targets = T(c, "op_targets");
  for (const o of T(c, "ops").by("fk_account_id", accountId)) {
    if (o.state !== "queued" && o.state !== "running") continue;
    for (const t of targets.by("fk_op_id", o.id)) out.add(t.message_id);
  }
  return out;
}

/** Only the current message's targets; unrelated account operations are not scanned. */
export function pendingFlagFields(c: Ctx, accountId: number, messageId: number): Set<LocalFlagField> {
  const out = new Set<LocalFlagField>();
  const ops = T(c, "ops");
  for (const target of T(c, "op_targets").by("message", messageId)) {
    const op = ops.get(target.op_id);
    if (!op || op.account_id !== accountId || (op.state !== "queued" && op.state !== "running")) continue;
    for (const field of operationFlagFields(op.kind)) out.add(field);
  }
  return out;
}

// ───────────────────────────── learning ─────────────────────────────

export function recordUserActions(c: Ctx, threadIds: readonly number[], action: UserActionKind, now: number): void {
  const messages = T(c, "messages");
  for (const threadId of threadIds) {
    const m = messages
      .by("fk_thread_id", threadId)
      .sort((x, y) => x.is_sent - y.is_sent || y.date - x.date || y.id - x.id)[0];
    if (!m) continue;
    T(c, "user_actions").insert({ id: undefined, thread_id: threadId, action, from_email: m.from_email, from_domain: m.from_domain, list_id: m.list_id, at: now });
  }
}

export function loadUserActions(c: Ctx, since: number) {
  return [...T(c, "user_actions").all()]
    .filter((a) => a.at >= since || a.action === "star" || a.action === "reply" || a.action === "markImportant")
    .sort((x, y) => x.id - y.id)
    .map((a) => ({ action: a.action as UserActionKind, fromEmail: a.from_email as string, fromDomain: a.from_domain as string, listId: a.list_id as string | null, at: a.at as number }));
}

// ───────────────────────────── drafts ─────────────────────────────

export const draftRow = (r: R): DraftRow => ({
  id: r.id,
  generation: r.generation ?? "",
  account_id: r.account_id,
  thread_id: r.thread_id ?? null,
  format: r.format ?? 1,
  mode: r.mode ?? "new",
  to_json: r.to_json,
  cc_json: r.cc_json,
  bcc_json: r.bcc_json ?? "[]",
  subject: r.subject,
  subject_edited: r.subject_edited ?? 0,
  reply_context_json: r.reply_context_json ?? null,
  body_text: r.body_text,
  // drafts stored before plan 16 have none: plain
  body_html: r.body_html ?? "",
  attachments_json: r.attachments_json ?? "[]",
  quoted_text: r.quoted_text ?? "",
  include_quote: r.include_quote ?? 0,
  in_reply_to_message_id: r.in_reply_to_message_id ?? null,
  forward_of_message_id: r.forward_of_message_id ?? null,
  show_source_context: r.show_source_context === 1 ? 1 : 0,
  presentation_thread_id: null,
  ui_state: r.ui_state ?? "open",
  revision: r.revision ?? 1,
  updated_at: r.updated_at,
  // plan 210 (iteration 4): a draft stored before it has none
  handoff_json: r.handoff_json ?? null,
  // plan 351: a draft stored before it follows its account's default
  send_as: r.send_as ?? null,
  signature_json: r.signature_json ?? null,
  // plan 433: a draft stored before has dismissed nothing
  checks_json: r.checks_json ?? null,
  // plan 545: a draft stored before has unknown exclusions (null: fail closed)
  forward_excluded_json: r.forward_excluded_json ?? null,
});

/** As SQL's: a hand-off as a draft keeps it, checked and bounded, else none. */
const draftHandoff = (h: import("@terno/core").Handoff | null): string | null => {
  const checked = h ? parseHandoff(h) : null;
  return checked ? JSON.stringify(checked) : null;
};

/** As SQL's (plan 433): a draft's dismissed checks, checked, else none. */
const draftChecksJson = (c: import("@terno/core").DraftChecks | null): string | null => {
  const checked = c ? draftChecksSchema.safeParse(c) : null;
  return checked?.success && Object.keys(checked.data).length ? JSON.stringify(checked.data) : null;
};

/** As SQL's (plan 351): a draft's signature, checked, else none. */
const draftSignatureJson = (s: import("@terno/core").DraftSignature | null): string | null => {
  const checked = s ? draftSignatureSchema.safeParse(s) : null;
  return checked?.success ? JSON.stringify(checked.data) : null;
};

/** The same contract as SQL's saveDraft: revisions, stale edits become new drafts, null when gone. */
export function saveDraft(c: Ctx, d: DraftInput, now: number): DraftRow | null {
  const drafts = T(c, "drafts");
  const row = d.id !== undefined ? drafts.get(d.id) : undefined;
  if (d.id !== undefined && (!row || (row.generation ?? "") !== (d.generation ?? ""))) return null;
  if (!T(c, "accounts").has(d.accountId)) throw new RpcError("NOT_FOUND", L("errors.accountGone"), { reason: "account" });
  const inReplyTo = d.inReplyToMessageId !== undefined ? d.inReplyToMessageId : (row?.in_reply_to_message_id ?? null);
  const original = inReplyTo ? T(c, "messages").get(inReplyTo) : undefined;
  const previous = JSON.parse(row?.attachments_json ?? "[]") as import("@terno/core").AttachmentRef[];
  if (row && row.account_id !== d.accountId && (previous.length || d.attachments?.length)) throw assetError();
  let attachments: import("@terno/core").AttachmentRef[];
  try { attachments = validateAssets(idbAssets(c.db), d.accountId, d.attachments ?? previous); }
  catch (error) {
    if (error instanceof RpcError && error.i18n?.key === "attachments.tooLarge") throw new RpcError("BAD_REQUEST", L("attachments.tooLarge"), { reason: "size" });
    throw new RpcError("BAD_REQUEST", L("attachments.unavailable"), { reason: "assets" });
  }
  const requestedThread = d.threadId !== undefined ? d.threadId : row ? (row.thread_id ?? null) : original?.thread_id ?? null;
  const forwardOf = d.forwardOfMessageId !== undefined ? d.forwardOfMessageId : (row?.forward_of_message_id ?? null);
  const exists = (id: number | null) => id === null || T(c, "messages").has(id);
  const retainedContext = row?.reply_context_json ? JSON.parse(row.reply_context_json) as import("@terno/core/rpc").ReplyContext : null;
  const reply = exists(inReplyTo) || (inReplyTo !== null && (retainedContext?.sourceId === inReplyTo || d.replyContext?.sourceId === inReplyTo)) ? inReplyTo : null;
  const forward = exists(forwardOf) ? forwardOf : null;
  const sourceMode = d.mode ?? row?.mode ?? (inReplyTo ? "reply" : "new");
  const source = sourceMode === "forward" ? (forward ? T(c, "messages").get(forward) : undefined) : sourceMode === "new" ? undefined : original;
  const thread = requestedThread !== null ? T(c, "threads").get(requestedThread) : undefined;
  const sourceThread = source?.thread_id === requestedThread ? thread : source ? T(c, "threads").get(source.thread_id) : undefined;
  const threadId = requestedThread === null ? null : source ? (source.account_id === d.accountId && sourceThread?.account_id === d.accountId ? sourceThread.id : null) : thread?.account_id === d.accountId ? thread.id : null;
  const lost = !reply && !forward && (requestedThread !== threadId || !exists(inReplyTo) || !exists(forwardOf));
  const mode = lost ? "new" : d.mode ?? row?.mode ?? (inReplyTo ? "reply" : "new");
  const selected = mode === "forward" ? forward : mode === "new" ? null : reply;
  const selectedSource = selected ? T(c, "messages").get(selected) : undefined;
  const selectedThread = selectedSource ? T(c, "threads").get(selectedSource.thread_id) : undefined;
  const sameRevision = row && (d.baseRevision === undefined || d.baseRevision === row.revision);
  const priorSource = row?.mode === "forward" ? row.forward_of_message_id : row?.in_reply_to_message_id;
  const intent = d.showSourceContext ?? Boolean(sameRevision && row?.show_source_context === 1 && row.mode === mode && priorSource === selected);
  const showSourceContext = Boolean(intent && selectedSource && selectedThread && selectedSource.account_id === selectedThread.account_id);
  const unchangedReply = row && row.mode !== "new" && row.mode !== "forward" && mode !== "new" && mode !== "forward" && row.in_reply_to_message_id === reply;
  const newContext = Boolean(d.replyContext?.contextId && d.replyContext.contextId !== retainedContext?.contextId);
  const candidate = unchangedReply && ((sameRevision && !newContext) || d.replyContext === undefined) ? retainedContext : d.replyContext ?? null;
  if (candidate && (candidate.sourceId !== reply || (selectedSource && selectedSource.account_id !== candidate.sourceAccountId))) throw new RpcError("BAD_REQUEST", L("errors.replySourceGone"));
  const replyContext = mode === "reply" || mode === "replyAll" ? candidate : null;
  const values = {
    account_id: d.accountId,
    thread_id: threadId,
    mode,
    show_source_context: Number(showSourceContext),
    to_json: JSON.stringify(d.to),
    cc_json: JSON.stringify(d.cc),
    bcc_json: d.bcc !== undefined ? JSON.stringify(d.bcc) : (row?.bcc_json ?? "[]"),
    subject: d.subject,
    reply_context_json: replyContext ? JSON.stringify(replyContext) : null,
    subject_edited: d.subjectEdited !== undefined ? Number(d.subjectEdited) : (row?.subject_edited ?? 0),
    body_text: d.bodyText,
    body_html: d.bodyHtml ?? "",
    attachments_json: JSON.stringify(attachments),
    quoted_text: d.quotedText ?? row?.quoted_text ?? "",
    include_quote: d.includeQuote !== undefined ? Number(d.includeQuote) : (row?.include_quote ?? 0),
    in_reply_to_message_id: reply,
    forward_of_message_id: forward,
    ui_state: d.uiState ?? row?.ui_state ?? "open",
    // plan 210 (iteration 4): as SQL's: a hand-off rides only on a forward
    handoff_json: mode !== "forward" ? null : d.handoff !== undefined ? draftHandoff(d.handoff) : (row?.handoff_json ?? null),
    send_as: d.sendAs !== undefined ? d.sendAs : row?.account_id === d.accountId ? row.send_as ?? null : null,
    signature_json: d.signature !== undefined ? draftSignatureJson(d.signature) : (row?.signature_json ?? null),
    checks_json: d.checks !== undefined ? draftChecksJson(d.checks) : (row?.checks_json ?? null),
    // plan 545: as SQL's: removed original forward parts
    forward_excluded_json:
      mode !== "forward"
        ? null
        : d.forwardExcluded !== undefined
          ? forwardExcludedJson(d.forwardExcluded)
          : row && row.mode === "forward" && row.forward_of_message_id === forward
            ? (row.forward_excluded_json ?? null)
            : null,
    updated_at: now,
  };
  if (row && (d.baseRevision === undefined || d.baseRevision === row.revision)) {
    // plan 94: as SQL's: an edit to a scheduled draft wins, in this transaction (plan 371, Astra's review 6: a shared
    // one's cancel is kept for the server with it)
    keepCancel(c, row.id);
    T(c, "scheduled_sends").delete(row.id);
    const saved = draftRow(drafts.update(row, { ...values, revision: (row.revision ?? 1) + 1 }));
    linkAssets(idbAssets(c.db), "draft", saved.id, attachments);
    return projectDraft(c, saved, false);
  }
  const counter = T(c, "draft_counter");
  const id = Math.max(counter.get(1)?.last_id ?? 0, drafts.highestKey()) + 1;
  counter.put({ id: 1, last_id: id });
  const fresh: R = { id, generation: c.uuid(), ...values, format: 2, revision: 1 };
  drafts.insert(fresh);
  linkAssets(idbAssets(c.db), "draft", fresh.id, attachments);
  return projectDraft(c, draftRow(fresh), false);
}

/** Every draft, newest first; a reply or forward whose conversation or original is gone comes back as a new message (as in SQL). */
function projectDraft(c: Ctx, d: DraftRow, normalize = true): DraftRow {
  const sourceId = d.mode === "forward" ? d.forward_of_message_id : d.mode === "new" ? null : d.in_reply_to_message_id;
  const source = sourceId ? T(c, "messages").get(sourceId) : undefined;
  const thread = source ? T(c, "threads").get(source.thread_id) : undefined;
  const presentation = d.show_source_context === 1 && source && thread && source.account_id === thread.account_id ? thread.id : null;
  const lost = d.mode !== "new" && !source && (d.thread_id === null || sourceId !== null);
  return normalize && lost && !d.reply_context_json ? { ...d, mode: "new", thread_id: null, in_reply_to_message_id: null, forward_of_message_id: null, presentation_thread_id: null } : { ...d, presentation_thread_id: presentation };
}

export function listDrafts(c: Ctx, options?: { unscheduled?: boolean }): DraftRow[] {
  const scheduled = options?.unscheduled ? T(c, "scheduled_sends") : null;
  return [...T(c, "drafts").all()]
    .filter((d) => !scheduled?.has(d.id))
    .sort((x, y) => y.updated_at - x.updated_at || y.id - x.id)
    .map(draftRow)
    .map((d) => projectDraft(c, d));
}

/** Plan 562: drafts on `threadId` after orphan normalization, newest first (uses `fk_thread_id`). */
export function listDraftsForThread(c: Ctx, threadId: number, options?: { unscheduled?: boolean }): DraftRow[] {
  const scheduled = options?.unscheduled ? T(c, "scheduled_sends") : null;
  return T(c, "drafts")
    .by("fk_thread_id", threadId)
    .filter((d) => !scheduled?.has(d.id))
    .sort((x, y) => y.updated_at - x.updated_at || y.id - x.id)
    .map(draftRow)
    .map((d) => projectDraft(c, d))
    .filter((d) => d.thread_id === threadId);
}

// ───────────────────────────── owner ─────────────────────────────

export function getOwner(c: Ctx): OwnerIdentity | null {
  const r = T(c, "owner").get(1);
  if (!r) return null;
  return {
    userId: r.user_id,
    email: r.email,
    displayName: r.display_name,
    provider: r.provider,
    verifiedBy: r.verified_by,
    verifiedAt: r.verified_at,
    migrated: (JSON.parse(r.evidence_json) as { migrated?: boolean }).migrated === true,
    accountId: r.account_id,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export function claimOwner(c: Ctx, claim: OwnerClaim, now: number): boolean {
  checkOwnerClaim(claim);
  return T(c, "owner").insert({
    id: 1,
    user_id: c.uuid(),
    email: claim.email.toLowerCase(),
    display_name: claim.displayName,
    provider: claim.provider,
    verified_by: claim.verifiedBy,
    evidence_json: JSON.stringify(claim.evidence),
    verified_at: now,
    account_id: claim.accountId,
    cloud_json: null,
    created_at: now,
    updated_at: now,
  });
}

export function changeOwner(c: Ctx, claim: OwnerClaim, reason: string, now: number): void {
  checkOwnerClaim(claim);
  const owner = T(c, "owner");
  const current = owner.get(1);
  if (!current) {
    claimOwner(c, claim, now);
    return;
  }
  T(c, "owner_history").insert({ id: undefined, user_id: current.user_id, email: current.email, provider: current.provider, verified_by: current.verified_by, evidence_json: current.evidence_json, verified_at: current.verified_at, replaced_at: now, reason });
  owner.update(current, { email: claim.email.toLowerCase(), display_name: claim.displayName, provider: claim.provider, verified_by: claim.verifiedBy, evidence_json: JSON.stringify(claim.evidence), verified_at: now, account_id: claim.accountId, updated_at: now });
}

// ───────────────────────────── search projections ─────────────────────────────

export function messageDoc(m: R, bodyText: string | null, bodyTokenParts?: () => AsyncIterable<string>): SearchMessageDoc {
  // plan 546: project the folded sender into instant search (absent/null reuses already-folded from_email)
  const fromEmail = (m.from_email_norm ?? m.from_email) as string;
  return {
    messageId: m.id,
    threadId: m.thread_id,
    accountId: m.account_id,
    date: m.date,
    subject: m.subject,
    fromText: `${m.from_name} ${fromEmail}`,
    fromEmail,
    recipients: m.recipients_text,
    body: bodyTokenParts ? null : bodyText ?? "",
    ...(bodyTokenParts ? { bodyTokenParts } : {}),
    hasAttachments: m.has_attachments === 1,
    bodyState: m.body_state,
  };
}

export function threadDoc(c: Ctx, t: R): SearchThreadDoc {
  return {
    threadId: t.id,
    accountId: t.account_id,
    lastDate: t.last_date,
    inInbox: t.in_inbox === 1,
    hasSent: t.has_sent === 1,
    inTrash: t.in_trash === 1,
    inSpam: t.in_spam === 1,
    isStarred: t.is_starred === 1,
    unreadCount: t.unread_count,
    person: t.person === 1,
    waitingSince: t.waiting_since ?? null,
    categoryIds: categoryIdsOf(c, t.id),
  };
}

export function deferOp(c: Ctx, id: string, now: number, refundClaim: boolean): void {
  const ops = T(c, "ops"), op = ops.get(id);
  if (op?.state === "running") ops.update(op, { state: "queued", attempts: Math.max(op.attempts - (refundClaim ? 1 : 0), 0), updated_at: now });
}

export function requireIdbGmailRefresh(c: Ctx, ids: readonly number[], observation?: FlagObservation): boolean {
  return requireGmailRefresh(idbFlags(c), ids, (id) => {
    const row = T(c, "accounts").get(id);
    return row ? { kind: row.kind as string, cursor: (JSON.parse(row.provider_config as string) as { cursor?: unknown }).cursor } : null;
  }, observation);
}

/**
 * Plan 96: one thread's newest messages that aren't yours (sync: the body, if wanted, is read by the caller).
 * One pass keeping the newest UNSUBSCRIBE_LOOKBACK in a small sorted window: no filtered copy, no sort of the
 * whole conversation (Codex review #5).
 */
export function unsubscribeCandidate(c: Ctx, threadId: number) {
  const newer = (x: R, y: R) => x.date > y.date || (x.date === y.date && x.id > y.id);
  const window: R[] = [];
  const messages = T(c, "messages");
  // the index's keys, read one row at a time (no copy of the conversation)
  for (const key of messages.keysBy("fk_thread_id", threadId)) {
    const m = messages.get(key as number)!;
    if (m.is_sent === 1 || m.is_draft === 1 || m.is_spam === 1) continue;
    if (window.length === UNSUBSCRIBE_LOOKBACK && !newer(m, window[window.length - 1]!)) continue;
    let i = window.length;
    while (i > 0 && newer(m, window[i - 1]!)) i--;
    window.splice(i, 0, m);
    if (window.length > UNSUBSCRIBE_LOOKBACK) window.pop();
  }
  const rows = window.map((m) => ({ id: m.id as number, account_id: m.account_id as number, from_name: m.from_name as string, from_email: m.from_email as string, unsubscribe: m.unsubscribe as unknown }));
  return pickUnsubscribeMessage(rows, ownAddresses(c.db), addressKey);
}
