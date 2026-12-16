import { accountScope, addressKey, cleanFromName, inAccountScope, COUNTED_VIEWS, folderRef, listFilterOf, scopeParams, storedAddresses, TAB_CODE, tabOfCode, tabRef, viewRef, waitingCutoff } from "@terno/core";
import type {
  AccountScope,
  InboxPartCounts,
  AttachmentInfo,
  Counts,
  ListFilter,
  MessageDetail,
  ThreadDetail,
  ThreadSummary,
  View,
  SearchView,
} from "@terno/core";
import { keepInPage, mergeAccountIds, mergeAccountPages, sentOrdered, type InboxPartScope, type ListParams, type Page, type ScopeParams } from "@terno/store";
import { placeholders, type Db, type Param } from "./sqlite";
import { factsReady } from "./facts";
import { accountsOffSql, hidingSql, inboxHiding, NO_HIDING, type InboxHiding } from "./inbox-hiding";

export { accountsOffSql, hiddenCategories, hidingSql, inboxHiding, NO_HIDING, shownInInbox, type InboxHiding } from "./inbox-hiding";
import { isCurrentStamp, readThread, readThreadSnapshot, warmThread, type ThreadSnapshot } from "./thread-read-cache";

export type { Cursor, ListParams, Page } from "@terno/store";

/**
 * WHERE fragments per view. They textually match the partial index predicates
 * in migrations.ts so SQLite's planner can prove the partial indexes usable.
 */
export const VIEW_WHERE: Record<View, string> = {
  inbox: "t.in_inbox = 1",
  starred: "t.is_starred = 1 AND t.in_trash = 0 AND t.in_spam = 0",
  sent: "t.has_sent = 1 AND t.in_trash = 0 AND t.in_spam = 0",
  archive: "t.in_inbox = 0 AND t.in_trash = 0 AND t.in_spam = 0",
  spam: "t.in_spam = 1 AND t.in_trash = 0",
  trash: "t.in_trash = 1",
  all: "t.in_trash = 0 AND t.in_spam = 0",
};

/** Plan 64: a search looks everywhere unless it says in:… (Spam and Trash too). */
export const SEARCH_VIEW_WHERE: Record<SearchView, string> = { ...VIEW_WHERE, anywhere: "1" };

/** The Inbox itself, not a category's tab of it (plan 67), a folder nor a Gmail tab: what hiding applies to. */
export const plainInbox = (p: ScopeParams) => p.view === "inbox" && p.categoryId === undefined && p.folder === undefined && p.tab === undefined;

/** Plan 356: Sent of every account (no account, category, folder nor tab), which leaves out plan 238's accounts as that Inbox does. */
export const allSent = (p: ScopeParams) => p.view === "sent" && p.accountId === undefined && p.categoryId === undefined && p.folder === undefined && p.tab === undefined;

/** What a view reads of the hiding: the plain Inbox's and all-accounts Sent's; nothing for any other (its SQL is what it was). */
const hidingOf = (db: Db, p: ScopeParams): InboxHiding => (plainInbox(p) || allSent(p) ? inboxHiding(db) : NO_HIDING);

/**
 * Plan 419: a newsletter of the Inbox (plan 439: whatever tab it's in), at read: its fact, and none starred, answered or
 * Social, nor from a sender kept in the Inbox (`keys`: plan 166's list and the shown senders, one bound parameter). Textually the newsletter
 * indexes' predicate, whose columns carry the rest.
 */
export function newsletterSql(alias: string, keys: readonly string[] | undefined): { where: string; params: Param[] } {
  const where = `${alias}.in_inbox = 1 AND ${alias}.newsletter = 1 AND ${alias}.is_starred = 0 AND ${alias}.has_sent = 0 AND ${alias}.tab != 2`;
  return keys?.length ? { where: `${where} AND ${alias}.newsletter_from NOT IN (SELECT value FROM json_each(?))`, params: [JSON.stringify(keys)] } : { where, params: [] };
}

/** Plan 419: the Inbox's main part leaves out exactly what `newsletterSql` keeps (a fact not worked out, NULL, stays in). */
function notNewsletterSql(alias: string, keys: readonly string[] | undefined): { where: string; params: Param[] } {
  const where = `(${alias}.newsletter IS NOT 1 OR ${alias}.is_starred = 1 OR ${alias}.has_sent = 1 OR ${alias}.tab = 2`;
  return keys?.length ? { where: `${where} OR ${alias}.newsletter_from IN (SELECT value FROM json_each(?)))`, params: [JSON.stringify(keys)] } : { where: `${where})`, params: [] };
}

/** Plan 419: a part's newsletter split (Newsletters: the test; main: all but them); none for All or no part. */
function splitSql(alias: string, p: ScopeParams): { where: string; params: Param[] } | null {
  if (p.part === undefined || p.part === "all") return null;
  return p.part === "newsletters" ? newsletterSql(alias, p.notNewsletters) : notNewsletterSql(alias, p.notNewsletters);
}

/**
 * Plan 419: what the plain Inbox's part adds to its hiding: All shows the tabs (the hiding without them), the main part is
 * the plain Inbox less its newsletters. Plan 439: Newsletters are the Inbox's whatever tab they're in (All's hiding), so a
 * newsletter Gmail files under Promotions is one. Absent: the plain Inbox as it was.
 */
function partSql(alias: string, p: ScopeParams, hidden: InboxHiding): { hidden: InboxHiding; where: string[]; params: Param[] } {
  const all = p.part === "all" || p.part === "newsletters" ? { ...hidden, tabsOff: null } : hidden;
  const n = splitSql(alias, p);
  return { hidden: all, where: n ? [n.where] : [], params: n?.params ?? [] };
}

/** Plan 419: the plain Inbox's part, its hiding included; `all`: all accounts' Inbox, which leaves out plan 238's. */
function inboxPartSql(alias: string, p: ScopeParams, hidden: InboxHiding, all = p.accountId === undefined): { where: string[]; params: Param[] } {
  const part = partSql(alias, p, hidden);
  const h = hidingSql(alias, part.hidden, all);
  return { where: [...h.where, ...part.where], params: [...h.params, ...part.params] };
}

/** Plan 391: what Sent is ordered by, textually `threads_sent_on`'s expression so the planner can use it. */
export const SENT_KEY = "coalesce(t.sent_date, t.last_date)";

/** A summary's columns; `date`: what its `last_date` is (Sent's rows: the last you sent, plan 391). */
const summaryColumns = (date = "t.last_date") => `t.id, t.account_id, t.subject, t.snippet, ${date} AS last_date, t.last_from_name,
  t.last_from_email, t.message_count, t.unread_count, t.is_starred, t.has_attachments, t.person, t.waiting_since, t.in_inbox, t.in_spam, t.in_trash,
  t.tab, t.only_yours, t.code, EXISTS (SELECT 1 FROM messages s INDEXED BY messages_thread WHERE s.thread_id = t.id AND s.is_spam = 1) AS has_spam,
  (SELECT group_concat(category_id) FROM thread_categories WHERE thread_id = t.id) AS cats`;

export const SUMMARY_COLUMNS = summaryColumns();

export interface SummaryRow {
  id: number;
  account_id: number;
  subject: string;
  snippet: string;
  last_date: number;
  last_from_name: string;
  last_from_email: string;
  message_count: number;
  unread_count: number;
  is_starred: number;
  has_attachments: number;
  person: number | null;
  waiting_since: number | null;
  tab: number;
  only_yours: number;
  code: string | null;
  /** plan 391: Sent's rows, their newest message's date (their `last_date` is the last you sent) */
  code_date?: number;
  in_inbox: number;
  in_spam: number;
  in_trash: number;
  has_spam: number;
  cats: string | null;
}

export function toSummary(r: SummaryRow): ThreadSummary {
  return {
    id: r.id,
    accountId: r.account_id,
    subject: r.subject,
    snippet: r.snippet,
    lastDate: r.last_date,
    fromName: cleanFromName(r.last_from_name) || r.last_from_email,
    fromEmail: r.last_from_email,
    messageCount: r.message_count,
    unread: r.unread_count > 0,
    starred: r.is_starred === 1,
    hasAttachments: r.has_attachments === 1,
    categoryIds: r.cats ? r.cats.split(",").map(Number) : [],
    person: r.person === 1,
    waitingSince: r.waiting_since,
    inInbox: r.in_inbox === 1,
    inSpam: r.in_spam === 1,
    inTrash: r.in_trash === 1,
    hasSpam: r.has_spam === 1,
    ...(r.tab ? { tab: r.tab } : {}),
    ...(r.only_yours ? { onlyYours: true as const } : {}),
    ...(r.code ? { code: r.code } : {}),
    ...(r.code && r.code_date !== undefined && r.code_date !== r.last_date ? { codeDate: r.code_date } : {}),
  };
}




export function pageFrom(rows: SummaryRow[], limit: number): Page {
  const hasMore = rows.length > limit;
  const items = (hasMore ? rows.slice(0, limit) : rows).map(toSummary);
  const last = items[items.length - 1];
  return { items, nextCursor: hasMore && last ? { lastDate: last.lastDate, id: last.id } : null };
}

/**
 * Each quick filter's predicate, textually its partial indexes' (unread:
 * migration v11; attachments and starred: v12; people and waiting: v14), and
 * those indexes: by date for pages, by id for scopes. Waiting has no id
 * index: its window bounds the date index's range (waiting_since <=
 * last_date), so a scope walks that range and orders the few it holds.
 */
interface FilterSql {
  where: string;
  params: Param[];
  byDate: string;
  byId: string | null;
}

const FILTER: Record<Exclude<ListFilter, "waiting">, FilterSql> = {
  unread: { where: "t.unread_count > 0", params: [], byDate: "threads_unread", byId: "threads_unread_id" },
  people: { where: "t.person = 1", params: [], byDate: "threads_people", byId: "threads_people_id" },
  attachments: { where: "t.has_attachments = 1", params: [], byDate: "threads_attach", byId: "threads_attach_id" },
  starred: { where: "t.is_starred = 1", params: [], byDate: "threads_starred_f", byId: "threads_starred_f_id" },
};

/** The Waiting filter at `now`: the threads whose waiting began inside the window (plan 17 §2.4). */
export function waitingSql(now: number | undefined): FilterSql {
  if (now === undefined) throw new Error("the Waiting filter needs the caller's clock (now)");
  const cutoff = waitingCutoff(now);
  return { where: "t.waiting_since IS NOT NULL AND t.last_date >= ? AND t.waiting_since >= ?", params: [cutoff, cutoff], byDate: "threads_waiting", byId: null };
}

function filterSql(filter: ListFilter, now: number | undefined): FilterSql {
  return filter === "waiting" ? waitingSql(now) : FILTER[filter];
}

/**
 * Keyset-paginated list of a view, optionally scoped to an account, a space's accounts (plan 326) and/or a category. A
 * space reads each account's page on its own path (the per-account indexes) and merges them: never `account_id IN (…)`
 * over the whole mailbox's order, which walks a large account's rows to fill a small one's page.
 */
export function listThreads(db: Db, asked: ListParams): Page {
  const scope = accountScope(asked);
  if (scope.kind === "none") return { items: [], nextCursor: null };
  if (scope.kind === "set") {
    const page = mergeAccountPages(scope.ids.map((accountId) => listThreads(db, { ...asked, accounts: undefined, accountId, keepIds: undefined })), asked.limit);
    if (!listFilterOf(asked) || !asked.keepIds?.length) return page;
    return keepInPage(page, scope.ids.flatMap((accountId) => keptRows(db, { ...asked, accounts: undefined, accountId })));
  }
  const p = { ...asked, accounts: undefined, ...scopeParams(scope) };
  const page = pageFrom(listRows(db, p), p.limit);
  if (!listFilterOf(p) || !p.keepIds?.length) return page;
  return keepInPage(page, keptRows(db, p));
}

function listRows(db: Db, p: ListParams): SummaryRow[] {
  const q = listSql(p, undefined, hidingOf(db, p));
  return db.all<SummaryRow>(q.sql, ...q.params);
}

/** The kept threads (`keepIds`), by key, against the view without the filter. */
function keptRows(db: Db, p: ListParams): ThreadSummary[] {
  const k = listSql({ ...p, unreadOnly: false, filter: undefined, limit: p.keepIds!.length }, p.keepIds, hidingOf(db, p));
  return db.all<SummaryRow>(k.sql, ...k.params).map(toSummary);
}

/**
 * The SQL a list page runs (query-plan tests: the unread filter walks threads_unread); `only`: those threads, the ones
 * the page's view holds; `hidden`: the plain Inbox's hidden categories (plan 83).
 */
export function listSql(p: ListParams, only?: readonly number[], hidden: InboxHiding = NO_HIDING): { sql: string; params: Param[] } {
  const where = [VIEW_WHERE[p.view]];
  const params: Param[] = [];
  // unread: pinned to the unread index, which tests view and account in the index (the planner
  // picks a view's date index instead and reads a row per thread, or sorts a category: measured in plan 12)
  const filter = listFilterOf(p);
  const f = filter ? filterSql(filter, p.now) : null;
  // plan 391: Sent walks its own order (the last you sent), filtered or not, testing the filter on its rows
  const bySent = sentOrdered(p);
  const date = bySent ? SENT_KEY : "t.last_date";
  // plan 68: a folder walks its memberships by date (outer, CROSS JOIN), filtered or not, and joins the threads
  // plan 86: a Gmail tab walks its own index (account, tab, date), filtered or not, testing the filter on its rows
  // plan 419: Newsletters walks its own index (all accounts', or one's), testing in it what the reader leaves out
  const news = p.part === "newsletters" && !f && only === undefined;
  const threads =
    news ? `threads t INDEXED BY ${p.accountId === undefined ? "threads_news_date" : "threads_news_acct"}`
    : p.tab !== undefined ? "threads t INDEXED BY threads_tab_date"
    // (the kept rows by key: never a walk of Sent's index to avoid sorting a handful)
    : bySent ? (only !== undefined ? "threads t NOT INDEXED" : p.categoryId !== undefined ? "threads t" : `threads t INDEXED BY ${p.accountId === undefined ? "threads_sent_on" : "threads_acct_sent_on"}`)
    : f && p.folder === undefined ? `threads t INDEXED BY ${f.byDate}`
    : "threads t";
  if (f) {
    where.push(f.where);
    params.push(...f.params);
  }
  if (p.tab !== undefined) {
    where.push("t.tab > 0 AND t.tab = ?");
    params.push(TAB_CODE[p.tab]);
    // plan 439: the phone's Promotions is the tab less its newsletters (they're in Newsletters), tested on the tab's rows
    const n = splitSql("t", p);
    if (n) {
      where.push(n.where);
      params.push(...n.params);
    }
  }
  if (plainInbox(p) || allSent(p)) {
    const h = plainInbox(p) ? inboxPartSql("t", p, hidden) : accountsOffSql("t", hidden);
    where.push(...h.where);
    params.push(...h.params);
  }
  let from = threads;
  let order = `${date} DESC, t.id DESC`;
  // the kept threads of a filtered folder: looked up by key, each tested for the folder (never a walk of it, Codex R1)
  const folderPage = p.folder !== undefined && only === undefined;
  // a folder reads through the account's list: one it no longer lists holds nothing (its rows wait unseen)
  if (folderPage) {
    // the "Unread" filter walks the folder's unread memberships alone (their own date index)
    const unread = filter === "unread";
    from = `thread_folders tf INDEXED BY ${unread ? "thread_folders_unread_date" : "thread_folders_date"} CROSS JOIN ${threads} ON t.id = tf.thread_id`;
    if (unread) where.unshift("tf.unread = 1");
    // "Waiting" ends at its window's start, the date index's range (Codex R26: an expired folder walked whole)
    if (filter === "waiting") {
      where.unshift("tf.last_date >= ?");
      params.unshift(waitingSql(p.now).params[0]!);
    }
    where.unshift("tf.account_id = ? AND tf.folder = ? AND EXISTS (SELECT 1 FROM folders WHERE account_id = ? AND key = ?)");
    params.unshift(p.accountId!, p.folder!, p.accountId!, p.folder!);
    order = "tf.last_date DESC, tf.thread_id DESC";
  } else if (p.folder !== undefined) {
    where.push("EXISTS (SELECT 1 FROM thread_folders tf WHERE tf.thread_id = t.id AND tf.folder = ?) AND EXISTS (SELECT 1 FROM folders WHERE account_id = ? AND key = ?)");
    params.push(p.folder, p.accountId!, p.folder);
  }
  if (p.categoryId !== undefined) {
    from = `thread_categories tc JOIN ${threads} ON t.id = tc.thread_id`;
    where.unshift("tc.category_id = ?");
    params.unshift(p.categoryId);
  }
  if (p.accountId !== undefined) {
    where.push("t.account_id = ?");
    params.push(p.accountId);
  }
  if (p.cursor && bySent) {
    // the bound first: with it SQLite seeks the expression's index; the row value alone is a walk from the top (measured)
    where.push(`${SENT_KEY} <= ? AND (${SENT_KEY}, t.id) < (?, ?)`);
    params.push(p.cursor.lastDate, p.cursor.lastDate, p.cursor.id);
  } else if (p.cursor) {
    where.push(folderPage ? "(tf.last_date, tf.thread_id) < (?, ?)" : "(t.last_date, t.id) < (?, ?)");
    params.push(p.cursor.lastDate, p.cursor.id);
  }
  if (only !== undefined) {
    where.push(`t.id IN (${placeholders(only.length)})`);
    params.push(...only);
  }
  params.push(p.limit + 1);
  return {
    sql: `SELECT ${bySent ? `${summaryColumns(SENT_KEY)}, t.last_date AS code_date` : SUMMARY_COLUMNS} FROM ${from} WHERE ${where.join(" AND ")}
     ORDER BY ${order} LIMIT ?`,
    params,
  };
}

/** What a view (account/category optional) is, for the id-only scope queries: index-backed, no display columns. */
function scopeFrom(p: ScopeParams, paged = false, hidden: InboxHiding = NO_HIDING): { from: string; where: string; params: Param[] } {
  const where = [VIEW_WHERE[p.view]];
  const params: Param[] = [];
  // pages walk an index in id order and stop at the limit: the threads by key, an account's by (account_id, id),
  // the unread ones by threads_unread_id (testing view and account in it), a category's memberships by
  // (category_id, thread_id); pinned, so the planner never picks a date index and sorts
  // (a count lets the planner pick: a view's partial index counts fastest; an unread count walks the unread
  // index, testing in it, where a view's index reads a row per thread; a category's counts its memberships)
  // (waiting: the window's range of its date index, ordered by id after; a sort of the threads that wait, never the mailbox)
  const filter = listFilterOf(p);
  const f = filter ? filterSql(filter, p.now) : null;
  let from = f ? `threads t INDEXED BY ${f.byId ?? f.byDate}` : p.part === "newsletters" ? "threads t INDEXED BY threads_news_id" : !paged ? "threads t" : p.accountId !== undefined ? "threads t INDEXED BY threads_account_id" : "threads t NOT INDEXED";
  if (p.tab !== undefined) {
    // plan 86: a Gmail tab's threads by (account, tab, id), in key order for pages
    from = "threads t INDEXED BY threads_tab_id";
    where.push("t.tab > 0 AND t.tab = ?");
    params.push(TAB_CODE[p.tab]);
    // plan 439: less its newsletters, as its list
    const n = splitSql("t", p);
    if (n) {
      where.push(n.where);
      params.push(...n.params);
    }
  }
  if (p.folder !== undefined) {
    // plan 68: a folder's memberships by (account, folder, thread), outer like a category's
    from = paged ? "thread_folders tf INDEXED BY thread_folders_id CROSS JOIN threads t ON t.id = tf.thread_id" : "thread_folders tf JOIN threads t ON t.id = tf.thread_id";
    where.unshift("tf.account_id = ? AND tf.folder = ? AND EXISTS (SELECT 1 FROM folders WHERE account_id = ? AND key = ?)");
    params.unshift(p.accountId!, p.folder, p.accountId!, p.folder);
  }
  if (p.categoryId !== undefined) {
    // CROSS JOIN keeps the memberships outer (SQLite never reorders it)
    from = paged ? "thread_categories tc INDEXED BY thread_categories_c CROSS JOIN threads t ON t.id = tc.thread_id" : "thread_categories tc JOIN threads t ON t.id = tc.thread_id";
    where.unshift("tc.category_id = ?");
    params.unshift(p.categoryId);
  }
  if (p.accountId !== undefined) {
    where.push("t.account_id = ?");
    params.push(p.accountId);
  }
  if (f) {
    where.push(f.where);
    params.push(...f.params);
  }
  if (plainInbox(p) || allSent(p)) {
    const h = plainInbox(p) ? inboxPartSql("t", p, hidden) : accountsOffSql("t", hidden);
    where.push(...h.where);
    params.push(...h.params);
  }
  return { from, where: where.join(" AND "), params };
}

/**
 * A view's thread ids above `after`, ascending ("select all N" in keyset
 * pages): a category walks its membership index (category_id, thread_id) in
 * order, any other view the threads by key.
 */
export function scopeThreadIds(db: Db, asked: ScopeParams & { after?: number; limit: number }): number[] {
  // plan 326: a space's ids from each account's own ascending walk (threads_account_id and the like), merged
  const scope = accountScope(asked);
  if (scope.kind === "none") return [];
  if (scope.kind === "set") return mergeAccountIds(scope.ids.map((accountId) => scopeThreadIds(db, { ...asked, accounts: undefined, accountId })), asked.limit);
  const p = { ...asked, accounts: undefined, ...scopeParams(scope) };
  const q = scopeIdsSql(p, hidingOf(db, p));
  return db.all<{ id: number }>(q.sql, ...q.params).map((r) => r.id);
}

/** The SQL a scope page runs (query-plan tests: an index walk in key order, never a sort). */
export function scopeIdsSql(p: ScopeParams & { after?: number; limit: number }, hidden: InboxHiding = NO_HIDING): { sql: string; params: Param[] } {
  const s = scopeFrom(p, true, hidden);
  const key = p.folder !== undefined ? "tf.thread_id" : p.categoryId !== undefined ? "tc.thread_id" : "t.id";
  return { sql: `SELECT ${key} AS id FROM ${s.from} WHERE ${s.where} AND ${key} > ? ORDER BY ${key} LIMIT ?`, params: [...s.params, p.after ?? 0, p.limit] };
}

/** How many threads a view holds, counted (up to `limit`). */
export function countScopeThreads(db: Db, asked: ScopeParams & { limit: number }): number {
  const scope = accountScope(asked);
  if (scope.kind === "none") return 0;
  // plan 326: a thread is in one account, so a space's count is its accounts' counts added (each capped like the whole)
  if (scope.kind === "set") return Math.min(asked.limit, scope.ids.reduce((n, accountId) => n + countScopeThreads(db, { ...asked, accounts: undefined, accountId }), 0));
  const p = { ...asked, accounts: undefined, ...scopeParams(scope) };
  const s = scopeFrom(p, false, hidingOf(db, p));
  return db.get<{ c: number }>(`SELECT count(*) AS c FROM (SELECT 1 FROM ${s.from} WHERE ${s.where} LIMIT ?)`, ...s.params, p.limit)!.c;
}

export function getSummaries(db: Db, threadIds: readonly number[]): ThreadSummary[] {
  if (threadIds.length === 0) return [];
  const rows = db.all<SummaryRow>(
    `SELECT ${SUMMARY_COLUMNS} FROM threads t WHERE t.id IN (${placeholders(threadIds.length)})
     ORDER BY t.last_date DESC, t.id DESC`,
    ...threadIds,
  );
  return rows.map(toSummary);
}

interface MessageRow {
  id: number;
  thread_id: number;
  account_id: number;
  from_name: string;
  from_email: string;
  to_json: string;
  cc_json: string;
  reply_to_json: string;
  subject: string;
  date: number;
  snippet: string;
  body_text: string | null;
  body_html: string | null;
  body_state: "none" | "partial" | "full";
  attachments_captured: number;
  is_read: number;
  is_starred: number;
  is_sent: number;
  has_attachments: number;
  is_spam: number;
  is_trash: number;
  is_draft: number;
  rfc_message_id: string | null;
  references_json: string;
  list_id: string | null;
}

export function getThread(db: Db, threadId: number): ThreadDetail | null {
  return readThread(db, threadId, () => loadThread(db, threadId));
}

/** Before a selection transaction: loads once, warms the LRU cache, and returns a validated snapshot to reuse inside the tx. */
export function readThreadForSelection(db: Db, threadId: number): ThreadSnapshot {
  return readThreadSnapshot(db, threadId, () => loadThread(db, threadId));
}

export { isCurrentStamp };

/** Before a selection transaction: a repeated open then copies the committed image instead of materializing it again. */
export function warmThreadRead(db: Db, threadId: number): void {
  warmThread(db, threadId, () => loadThread(db, threadId));
}

function loadThread(db: Db, threadId: number): ThreadDetail | null {
  // the summary's columns carry the place (plan 64)
  const row = db.get<SummaryRow>(
    `SELECT ${SUMMARY_COLUMNS} FROM threads t WHERE t.id = ?`,
    threadId,
  );
  if (!row) return null;
  const messages = db.all<MessageRow>(
    `SELECT m.id, m.thread_id, m.account_id, m.from_name, m.from_email, m.to_json, m.cc_json, m.reply_to_json, m.subject, m.date, m.snippet,
            b.body_text, b.body_html, m.body_state, m.attachments_captured, m.is_read, m.is_starred, m.is_sent, m.has_attachments, m.is_spam, m.is_trash,
            m.is_draft, m.rfc_message_id, m.references_json, m.list_id
     FROM messages m LEFT JOIN message_bodies b ON b.message_id = m.id WHERE m.thread_id = ? ORDER BY m.date ASC, m.id ASC`,
    threadId,
  );
  const attachments = new Map<number, AttachmentInfo[]>();
  if (messages.some((m) => m.has_attachments)) {
    for (const a of db.all<AttachmentInfo & { message_id: number }>(
      `SELECT a.id, a.message_id, a.filename, a.mime, a.size, a.asset_id AS assetId, a.content_id AS contentId FROM attachments a
       JOIN messages m ON m.id = a.message_id WHERE m.thread_id = ?`,
      threadId,
    )) {
      const list = attachments.get(a.message_id) ?? [];
      list.push({ id: a.id, filename: a.filename, mime: a.mime, size: a.size, assetId: a.assetId ?? undefined, contentId: a.contentId });
      attachments.set(a.message_id, list);
    }
  }
  return {
    thread: { ...toSummary(row), inInbox: row.in_inbox === 1, inTrash: row.in_trash === 1, inSpam: row.in_spam === 1 },
    messages: messages.map(
      (m): MessageDetail => ({
        id: m.id,
        threadId: m.thread_id,
        accountId: m.account_id,
        // repaired at read (plan 34): mail an older parser stored reads right, no backfill
        ...storedAddresses(m),
        subject: m.subject,
        date: m.date,
        snippet: m.snippet,
        bodyText: m.body_text,
        bodyHtml: m.body_html,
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
        attachments: attachments.get(m.id) ?? [],
      }),
    ),
  };
}

/**
 * Sidebar counts. Unread semantics: unread THREADS. `accounts` (plan 326): a space's counts: its accounts' Inbox and
 * Waiting added (an account out of the all-accounts Inbox included: the space names it), its categories' and To sort's
 * threads only; the per-account numbers stay whole (each is one account's already).
 */
export function getCounts(db: Db, now: number, accounts?: readonly number[]): Counts {
  const scope = accounts === undefined ? null : accountScope({ accounts });
  const byAccount: Record<number, number> = {};
  let inboxUnread = 0;
  // read once for every count (plans 83, 86)
  const hiding = inboxHiding(db);
  // plan 238: an account out of the all-accounts Inbox keeps its own count, not a share of the total
  const out = new Set(hiding.accountsOff);
  const total = (accountId: number) => (scope ? inAccountScope(scope, accountId) : !out.has(accountId));
  let tabUnread: Record<string, number>;
  if (!hiding.categories.length) {
    // plan 86: one walk of the unread Inbox's (account, tab) index gives the Inbox's counts and each tab's
    tabUnread = {};
    const off = new Set(hiding.tabsOff ?? []);
    for (const r of db.all<{ account_id: number; tab: number; c: number }>(
      "SELECT account_id, tab, count(*) AS c FROM threads INDEXED BY threads_unread_tab WHERE in_inbox = 1 AND unread_count > 0 GROUP BY account_id, tab",
    )) {
      const tab = tabOfCode(r.tab);
      if (tab) tabUnread[tabRef(r.account_id, tab)] = r.c;
      if (tab && hiding.tabsOff !== null && !off.has(r.account_id)) continue;
      byAccount[r.account_id] = (byAccount[r.account_id] ?? 0) + r.c;
      if (total(r.account_id)) inboxUnread += r.c;
    }
  } else {
    const shown = shownSql(hiding);
    for (const r of db.all<{ account_id: number; c: number }>(
      `SELECT account_id, count(*) AS c FROM threads WHERE in_inbox = 1 AND unread_count > 0${shown.where} GROUP BY account_id`,
      ...shown.params,
    )) {
      byAccount[r.account_id] = r.c;
      if (total(r.account_id)) inboxUnread += r.c;
    }
    tabUnread = tabUnreadCounts(db);
  }
  const categoryUnread: Record<number, number> = {};
  const categoryTotal: Record<number, number> = {};
  // plan 326: a space's categories count its accounts' threads (the account is the thread row's: read per membership,
  // only while a space asks; the whole count stays on its covering index)
  const within = scope ? accountsSql("t", scope) : null;
  for (const r of db.all<{ category_id: number; total: number }>(
    `SELECT tc.category_id, count(*) AS total
     FROM thread_categories tc JOIN threads t${within ? "" : " INDEXED BY threads_category_counts"} ON t.id = tc.thread_id
     WHERE t.in_trash = 0 AND t.in_spam = 0${within ? ` AND ${within.where}` : ""} GROUP BY tc.category_id`,
    ...(within?.params ?? []),
  )) {
    categoryTotal[r.category_id] = r.total;
    categoryUnread[r.category_id] = 0;
  }
  // plan 483: a category's list is its Inbox, and its count says what that shows (a seek per membership into the unread
  // threads' covering index: no table reads; a space's, as the total's, left to the planner)
  for (const r of db.all<{ category_id: number; unread: number }>(
    `SELECT tc.category_id, count(*) AS unread
     FROM thread_categories tc JOIN threads t${within ? "" : " INDEXED BY threads_unread_id"} ON t.id = tc.thread_id
     WHERE t.unread_count > 0 AND t.in_inbox = 1 AND t.in_trash = 0 AND t.in_spam = 0${within ? ` AND ${within.where}` : ""} GROUP BY tc.category_id`,
    ...(within?.params ?? []),
  )) categoryUnread[r.category_id] = r.unread;
  return { inboxUnread, inboxUnreadByAccount: byAccount, categoryUnread, categoryTotal, categorySuggestions: pendingSuggestionCounts(db, hiding.accountsOff, scope ?? undefined), ...waitingCounts(db, now, hiding, scope ?? undefined), folderUnread: folderUnreadCounts(db), tabUnread, viewUnread: viewUnreadCounts(db) };
}

/**
 * Plan 419: unread threads in each of the phone's pills, with the lists' own SQL: one walk of the unread Inbox's (account,
 * tab) index gives All and the plain Inbox; the newsletter index the newsletters (the main part is the plain Inbox less
 * those of them it holds, its exact complement); the tab's index Promotions less its newsletters (plan 439), over the
 * accounts the backend resolved. A space names its
 * accounts, plan 238's kept-out ones too; all accounts leave those out, as the lists do.
 */
export function inboxPartCounts(db: Db, s: InboxPartScope): InboxPartCounts {
  const out: InboxPartCounts = { main: 0, newsletters: 0, promotions: 0, all: 0 };
  // an empty scope reaches nothing, Promotions included (Astra's code review 9)
  const scope = accountScope(s);
  if (scope.kind === "none") return out;
  const promotions = accountScope({ accounts: s.tabAccounts });
  if (promotions.kind !== "none") {
    const a = accountsSql("t", promotions);
    const tab = db.get<{ c: number }>(`SELECT count(*) AS c FROM threads t INDEXED BY threads_unread_tab WHERE t.in_inbox = 1 AND t.unread_count > 0 AND t.tab = ? AND ${a.where}`, TAB_CODE.promotions, ...a.params)!.c;
    // plan 439: less its newsletters, as the pill's list (`tab` with `part: "main"`): both counts index-only (the newsletter
    // index carries every column the test reads), never a row read per unread Promotion
    const n = newsletterSql("t", s.notNewsletters);
    out.promotions = tab - db.get<{ c: number }>(`SELECT count(*) AS c FROM threads t INDEXED BY threads_news_acct WHERE t.unread_count > 0 AND t.tab = ? AND ${a.where} AND ${n.where}`, TAB_CODE.promotions, ...a.params, ...n.params)!.c;
  }
  const hidden = inboxHiding(db);
  const every = scope.kind === "all";
  const within = accountsSql("t", scope);
  const and = (where: readonly string[]) => [...where, within.where].map((w) => ` AND ${w}`).join("");
  const all = inboxPartSql("t", { view: "inbox", part: "all" }, hidden, every);
  // the plain Inbox's tests beyond All's are the tabs' alone, a column of the index walked
  const tabs = hidingSql("t", { ...NO_HIDING, tabsOff: hidden.tabsOff });
  const r = db.get<{ a: number; p: number | null }>(
    `SELECT count(*) AS a, sum(${tabs.where.length ? tabs.where.join(" AND ") : "1"}) AS p FROM threads t INDEXED BY threads_unread_tab
     WHERE t.in_inbox = 1 AND t.unread_count > 0${and(all.where)}`,
    ...tabs.params,
    ...all.params,
    ...within.params,
  )!;
  // plan 439: Newsletters take in the tabs; the main part is the plain Inbox less those of them it holds (the tabs' test)
  const news = inboxPartSql("t", { view: "inbox", part: "newsletters", notNewsletters: s.notNewsletters }, hidden, every);
  const n = db.get<{ c: number; p: number | null }>(
    `SELECT count(*) AS c, sum(${tabs.where.length ? tabs.where.join(" AND ") : "1"}) AS p FROM threads t INDEXED BY ${every ? "threads_news_date" : "threads_news_acct"} WHERE t.unread_count > 0${and(news.where)}`,
    ...tabs.params,
    ...news.params,
    ...within.params,
  )!;
  out.newsletters = n.c;
  out.all = r.a;
  out.main = (r.p ?? 0) - (n.p ?? 0);
  return out;
}

/**
 * Plan 419: the sender each conversation's newsletter fact names, as their newest message in it wrote it (the fact keeps
 * the address's key, so the name comes from the message). A conversation that's no newsletter is left out.
 */
export function newsletterSenders(db: Db, threadIds: readonly number[]): { threadId: number; email: string; name: string }[] {
  const out: { threadId: number; email: string; name: string }[] = [];
  for (const t of db.all<{ id: number; key: string }>("SELECT id, newsletter_from AS key FROM threads WHERE id IN (SELECT value FROM json_each(?)) AND newsletter = 1 AND newsletter_from IS NOT NULL", JSON.stringify(threadIds))) {
    const rows = db.all<{ from_email: string; from_name: string }>("SELECT from_email, from_name FROM messages INDEXED BY messages_thread WHERE thread_id = ? ORDER BY date DESC, id DESC", t.id);
    const m = rows.find((r) => addressKey(r.from_email) === t.key);
    out.push({ threadId: t.id, email: m?.from_email ?? t.key, name: m ? cleanFromName(m.from_name) : "" });
  }
  return out;
}

/** Plan 326: `alias.account_id` inside a scope that names accounts (one, a set, none). */
export function accountsSql(alias: string, scope: AccountScope): { where: string; params: Param[] } {
  switch (scope.kind) {
    case "all":
      return { where: "1", params: [] };
    case "one":
      return { where: `${alias}.account_id = ?`, params: [scope.id] };
    case "set":
      return { where: `${alias}.account_id IN (${placeholders(scope.ids.length)})`, params: [...scope.ids] };
    case "none":
      return { where: "0", params: [] };
  }
}

/**
 * Unread threads in each account's Archive and Spam: the tallies the threads keep (migration v41), one row a folder.
 * None while the upgrade still tallies the mail from before (a partial number would be wrong; no number is quiet).
 */
export function viewUnreadCounts(db: Db): Record<string, number> {
  const out: Record<string, number> = {};
  if (db.get("SELECT 1 FROM view_unread_backfill") !== undefined) return out;
  for (const r of db.all<{ account_id: number; view: number; n: number }>("SELECT account_id, view, n FROM view_unread WHERE n > 0")) {
    const view = COUNTED_VIEWS[r.view - 1];
    if (view) out[viewRef(r.account_id, view)] = r.n;
  }
  return out;
}

/** The Inbox counts' extra tests (plans 83, 86): none while nothing is hidden. */
export function shownSql(hiding: InboxHiding): { where: string; params: Param[] } {
  const h = hidingSql("threads", hiding);
  return { where: h.where.map((w) => ` AND ${w}`).join(""), params: h.params };
}

/** plan 86: unread threads per Gmail tab ("accountId:promotions"), from the unread Inbox's (account, tab) index. */
export function tabUnreadCounts(db: Db): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of db.all<{ account_id: number; tab: number; c: number }>(
    "SELECT account_id, tab, count(*) AS c FROM threads INDEXED BY threads_unread_tab WHERE in_inbox = 1 AND unread_count > 0 AND tab > 0 GROUP BY account_id, tab",
  )) {
    const tab = tabOfCode(r.tab);
    if (tab) out[tabRef(r.account_id, tab)] = r.c;
  }
  return out;
}

/** plan 68: unread threads per listed folder ("accountId:key"). */
export function folderUnreadCounts(db: Db): Record<string, number> {
  const out: Record<string, number> = {};
  // the tallies the memberships keep (migration v24's triggers), one row per folder, never the memberships themselves
  for (const r of db.all<{ account_id: number; folder: string; c: number }>(
    "SELECT u.account_id, u.folder, u.n AS c FROM folder_unread u JOIN folders f ON f.account_id = u.account_id AND f.key = u.folder WHERE u.n > 0",
  )) out[folderRef(r.account_id, r.folder)] = r.c;
  return out;
}

/**
 * Inbox threads waiting for your reply (plan 17), per account: the window's range of
 * threads_waiting. Unknown (null) while any thread's facts are pending.
 */
export function waitingCounts(db: Db, now: number, hiding = inboxHiding(db), scope?: AccountScope): Pick<Counts, "inboxWaiting" | "inboxWaitingByAccount"> {
  if (!factsReady(db)) return { inboxWaiting: null, inboxWaitingByAccount: {} };
  const byAccount: Record<number, number> = {};
  let total = 0;
  const shown = shownSql(hiding);
  const out = new Set(hiding.accountsOff);
  // threads_waiting_inbox holds only the inbox's waiting threads: the window is its range (waiting_since <= last_date, so no date test)
  for (const r of db.all<{ account_id: number; c: number }>(
    // plan 86: with Gmail's tabs apart, the index that also holds the tab (never a row read per waiting thread)
    `SELECT account_id, count(*) AS c FROM threads INDEXED BY ${hiding.tabsOff === null ? "threads_waiting_inbox" : "threads_waiting_inbox_tab"} WHERE in_inbox = 1 AND waiting_since IS NOT NULL AND waiting_since >= ?${shown.where} GROUP BY account_id`,
    waitingCutoff(now),
    ...shown.params,
  )) {
    byAccount[r.account_id] = r.c;
    if (scope ? inAccountScope(scope, r.account_id) : !out.has(r.account_id)) total += r.c;
  }
  return { inboxWaiting: total, inboxWaitingByAccount: byAccount };
}

/**
 * Suggestions waiting for an answer, per category (To sort's number). Plan 323: To sort is an all-accounts list, so the
 * accounts out of the all-accounts Inbox (`accountsOff`, plan 238) aren't counted.
 */
export function pendingSuggestionCounts(db: Db, accountsOff: readonly number[] = inboxHiding(db).accountsOff, scope?: AccountScope): Record<number, number> {
  const out: Record<number, number> = {};
  // (a constant false leaves the pinned index no plan: nothing to count)
  if (scope?.kind === "none") return out;
  // plan 326: a space's To sort is its accounts' (one out of the all-accounts Inbox too: the space names it)
  const within = scope ? accountsSql("t", scope) : null;
  const off = within ? ` AND ${within.where}` : accountsOff.length ? ` AND t.account_id NOT IN (${placeholders(accountsOff.length)})` : "";
  for (const r of db.all<{ category_id: number; n: number }>(
    `SELECT d.category_id, count(*) AS n FROM cls_decisions d INDEXED BY cls_decisions_pending JOIN threads t ON t.id = d.thread_id
     WHERE d.kind = 'suggest' AND d.outcome IS NULL AND t.in_trash = 0 AND t.in_spam = 0${off}
       AND NOT EXISTS (SELECT 1 FROM thread_categories tc WHERE tc.thread_id = d.thread_id AND tc.category_id = d.category_id)
     GROUP BY d.category_id`,
    ...(within ? within.params : accountsOff),
  )) {
    out[r.category_id] = r.n;
  }
  return out;
}
