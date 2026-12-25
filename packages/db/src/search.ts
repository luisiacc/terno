import { isFullEmail, normalizeText, parseSearch, resolveSearch, searchTerms, tokenize, type MessageTerm, type ResolvedSearch, type ScopeLookup, type SearchView, type ThreadFilter } from "@terno/core";
import { bodyTestKey } from "@terno/store";
import { pageFrom, SUMMARY_COLUMNS, SEARCH_VIEW_WHERE, type Cursor, type Page, type SummaryRow } from "./queries";
import { placeholders, type Db, type Param } from "./sqlite";

export interface SearchParams {
  query: string;
  accountId?: number;
  /** plan 287's set of accounts, plan 326's space (`accountId`, when given, wins) */
  accountIds?: readonly number[];
  categoryId?: number;
  /** only conversations with attachments (the list's quick filter, plan 15) */
  threadAttachments?: boolean;
  /** the list's thread filters (attachments, plan 17's people and waiting); waiting reads `now` */
  threadFilter?: ThreadFilter;
  cursor?: Cursor;
  limit: number;
  now?: number;
}

export type SearchStrategy = "fts" | "fts-exclude" | "sender-index" | "date-index" | "walk" | "empty";

export interface SearchResult extends Page {
  strategy: SearchStrategy;
}

const FTS_COLUMN: Record<MessageTerm["field"], string | null> = {
  text: null,
  from: "from_text",
  to: "recipients",
  subject: "subject",
  // only narrows: "maria.ana@acme.test" holds the phrase too, ADDRESS_SQL decides
  address: "{from_text recipients}",
};

/** Plan 546: folded sender expression backed by `messages_from_norm` (NULL reuses already-folded pre-migration from_email). */
const FOLDED_FROM = "coalesce(m.from_email_norm, m.from_email)";
/** Plan 140: the address is a whole space-bounded word of the sender and the recipients (recipients_text joins them with plain spaces). */
const ADDRESS_SQL = `instr(' ' || ${FOLDED_FROM} || ' ' || m.recipients_norm || ' ', ?) > 0`;
const addressNeedle = (term: MessageTerm) => ` ${term.value}${term.prefix ? "" : " "}`;
const isSenderEmail = (term: MessageTerm) => term.field === "from" && isFullEmail(term.value);

/**
 * Hits from which an address's search walks instead of materializing: the
 * user's own address is on most of the mailbox, and its hits are all among the
 * newest threads. Checking the words of 30,000 rows costs what the walk doesn't.
 */
const DENSE_ADDRESS_HITS = 4096;

/** Quote a term as an FTS5 string (double quotes doubled), with optional prefix star. */
function ftsPhrase(value: string, prefix: boolean): string | null {
  // Terms without any token characters would form an empty phrase.
  if (tokenize(value).length === 0) return null;
  const quoted = `"${value.replaceAll('"', '""')}"`;
  return prefix ? `${quoted} *` : quoted;
}

function ftsTerm(term: MessageTerm): string | null {
  // plan 546 (Codex review #11): messages_fts.from_text indexes folded sender addresses, so sender/address FTS terms must fold too
  const value = isSenderEmail(term) || term.field === "address" ? normalizeText(term.value) : term.value;
  const phrase = ftsPhrase(value, term.prefix);
  if (!phrase) return null;
  const column = FTS_COLUMN[term.field];
  return column ? `${column} : ${phrase}` : phrase;
}

interface Compiled {
  /** FTS MATCH expression for positive terms (with NOT clauses appended), if any */
  match: string | null;
  /** FTS expression of negative terms when there are no positive ones */
  excludeMatch: string | null;
  /** message-level SQL predicates on alias m (same-message semantics) */
  messageWhere: string[];
  messageParams: Param[];
  senderEquals: string | null;
  /** thread-level predicates on alias t */
  threadWhere: string[];
  threadParams: Param[];
  view: SearchView;
  impossible: boolean;
}

export function loadScope(db: Db): ScopeLookup {
  return {
    accounts: db.all("SELECT id, email, display_name FROM accounts"),
    categories: db.all("SELECT id, name FROM categories"),
  };
}

export function compileSearch(r: ResolvedSearch): Compiled {
  const q = r.query;
  const c: Compiled = {
    match: null,
    excludeMatch: null,
    messageWhere: [],
    messageParams: [],
    senderEquals: null,
    threadWhere: [],
    threadParams: [],
    view: r.view,
    impossible: r.impossible,
  };

  const positive: string[] = [];
  const negative: string[] = [];
  for (const term of q.terms) {
    if (term.field === "from" && isFullEmail(term.value)) {
      const email = normalizeText(term.value);
      if (term.negate) {
        c.messageWhere.push(`${FOLDED_FROM} != ?`);
        c.messageParams.push(email);
      } else if (c.senderEquals === null) {
        c.senderEquals = email;
      } else if (c.senderEquals !== email) {
        c.impossible = true; // a message has a single sender
      }
      continue;
    }
    const expr = ftsTerm(term);
    if (!expr) continue;
    (term.negate ? negative : positive).push(expr);
    if (term.field === "address") {
      c.messageWhere.push(ADDRESS_SQL);
      c.messageParams.push(addressNeedle(term));
    }
  }
  for (const group of q.anyOf) {
    // the MATCH finds what any of them may hold; a sender or an address then says exactly which do
    positive.push(`(${group.map(ftsTerm).filter((x) => x !== null).join(" OR ")})`);
    if (!group.some((t) => isSenderEmail(t) || t.field === "address")) continue;
    const exact = group.map((t) => exactPredicate(t, false));
    c.messageWhere.push(`(${exact.map((e) => e.sql).join(" OR ")})`);
    c.messageParams.push(...exact.flatMap((e) => e.params));
  }
  if (positive.length > 0) {
    c.match = [positive.join(" AND "), ...negative].join(" NOT ");
  } else if (negative.length > 0) {
    c.excludeMatch = negative.join(" OR ");
  }
  if (c.senderEquals !== null) {
    c.messageWhere.push(`${FOLDED_FROM} = ?`);
    c.messageParams.push(c.senderEquals);
  }
  if (q.hasAttachment !== undefined) c.messageWhere.push(`m.has_attachments = ${q.hasAttachment ? 1 : 0}`);
  // plan 299: is:bulk, the message's own list and bulk headers (the instant index has neither: it leaves this to here)
  if (q.bulk !== undefined) c.messageWhere.push(q.bulk ? "(m.list_id IS NOT NULL OR m.is_bulk = 1)" : "(m.list_id IS NULL AND m.is_bulk = 0)");
  if (q.before !== undefined) {
    c.messageWhere.push("m.date < ?");
    c.messageParams.push(q.before);
  }
  if (q.after !== undefined) {
    c.messageWhere.push("m.date >= ?");
    c.messageParams.push(q.after);
  }

  // thread-level scope (account:/category: already resolved to ids)
  if (r.accountIds) {
    c.threadWhere.push(`t.account_id IN (${placeholders(r.accountIds.length)})`);
    c.threadParams.push(...r.accountIds);
  }
  if (r.excludeAccountIds.length > 0) {
    c.threadWhere.push(`t.account_id NOT IN (${placeholders(r.excludeAccountIds.length)})`);
    c.threadParams.push(...r.excludeAccountIds);
  }
  for (const id of r.excludeCategoryIds) {
    c.threadWhere.push("NOT EXISTS (SELECT 1 FROM thread_categories tc WHERE tc.thread_id = t.id AND tc.category_id = ?)");
    c.threadParams.push(id);
  }
  // every requested category must contain the thread
  for (const id of r.categoryIds) {
    c.threadWhere.push("EXISTS (SELECT 1 FROM thread_categories tc WHERE tc.thread_id = t.id AND tc.category_id = ?)");
    c.threadParams.push(id);
  }
  if (q.unread !== undefined) c.threadWhere.push(q.unread ? "t.unread_count > 0" : "t.unread_count = 0");
  if (q.starred !== undefined) c.threadWhere.push(`t.is_starred = ${q.starred ? 1 : 0}`);
  if (q.threadAttachments) c.threadWhere.push("t.has_attachments = 1");
  if (q.threadPeople) c.threadWhere.push("t.person = 1");
  if (q.threadWaitingSince !== undefined) {
    c.threadWhere.push("t.waiting_since >= ?");
    c.threadParams.push(q.threadWaitingSince);
  }
  // Negative words alongside other message predicates apply to the SAME message
  // (from:ana -factura = a message from Ana that doesn't mention factura).
  // Only a purely negative query falls back to excluding whole threads.
  if (c.excludeMatch && c.messageWhere.length > 0) {
    c.messageWhere.push("m.id NOT IN (SELECT rowid FROM messages_fts WHERE messages_fts MATCH ?)");
    c.messageParams.push(c.excludeMatch);
    c.excludeMatch = null;
  }
  return c;
}

/** Parses and scopes a query the way every engine sees it. */
export function resolveQuery(db: Db, params: { query: string; accountId?: number; accountIds?: readonly number[]; categoryId?: number; threadAttachments?: boolean; threadFilter?: ThreadFilter; now?: number; place?: SearchView }): ResolvedSearch {
  return resolveSearch(parseSearch(params.query, params.now), params.query, params, loadScope(db));
}

function threadClause(c: Compiled, cursor: Cursor | undefined): { where: string; params: Param[] } {
  const where = [SEARCH_VIEW_WHERE[c.view], ...c.threadWhere];
  const params = [...c.threadParams];
  if (cursor) {
    where.push("(t.last_date, t.id) < (?, ?)");
    params.push(cursor.lastDate, cursor.id);
  }
  return { where: where.join(" AND "), params };
}

/**
 * Picks a strategy by selectivity, not syntax:
 *  - free text            → materialize FTS hits (deduped thread ids), then order threads
 *  - exact sender address → materialize hits through the sender index
 *  - only "before:" dates → materialize through the message date index
 *  - otherwise            → walk the view's chronological index with an EXISTS probe
 * Message predicates are applied before deduplication (same-message semantics),
 * and hits are never LIMITed before thread filtering.
 */
export function searchThreads(db: Db, params: SearchParams): SearchResult {
  const { rows, strategy } = runSearch<SummaryRow>(db, resolveQuery(db, params), params.cursor, SUMMARY_COLUMNS, params.limit + 1);
  return { ...pageFrom(rows, params.limit), strategy };
}

/**
 * Thread ids matching a query, newest first, with extra thread predicates
 * (alias t). No page cap unless `limit` is given: bulk operations enumerate
 * every match once, up front.
 */
export function searchThreadIds(
  db: Db,
  params: { query: string; now?: number; limit?: number; where?: string[]; whereParams?: Param[] },
): { ids: number[]; strategy: SearchStrategy } {
  const { rows, strategy } = runSearch<{ id: number }>(db, resolveQuery(db, params), undefined, "t.id", params.limit ?? -1, {
    where: params.where ?? [],
    params: params.whereParams ?? [],
  });
  return { ids: rows.map((r) => r.id), strategy };
}

/** The planner over a resolved query; `columns` selects from threads t, ordered (last_date DESC, id DESC). */
export function runSearch<R>(
  db: Db,
  resolved: ResolvedSearch,
  cursor: Cursor | undefined,
  columns: string,
  /** -1: no limit */
  limit: number,
  extra: { where: string[]; params: Param[] } = { where: [], params: [] },
): { rows: R[]; strategy: SearchStrategy } {
  const q = resolved.query;
  const terms = searchTerms(q);
  // only free text can be in a captured body: headers are all in FTS5, whatever the mailbox holds
  const segmented = terms.some((t) => t.field === "text") && !!db.get("SELECT 1 FROM body_heads LIMIT 1");
  const c = segmented ? compileSegmentedSearch(resolved) : compileSearch(resolved);
  if (c.impossible) return { rows: [], strategy: "empty" };
  if (c.match && limit > 0 && terms.some((t) => t.field === "address") && db.get<{ c: number }>("SELECT count(*) AS c FROM (SELECT 1 FROM messages_fts WHERE messages_fts MATCH ? LIMIT ?)", c.match, DENSE_ADDRESS_HITS)!.c === DENSE_ADDRESS_HITS) {
    c.messageWhere.unshift("m.id IN (SELECT rowid FROM messages_fts WHERE messages_fts MATCH ?)");
    c.messageParams.unshift(c.match);
    c.match = null;
  }
  c.threadWhere.push(...extra.where);
  c.threadParams.push(...extra.params);
  const { where, params: tParams } = threadClause(c, cursor);
  const mWhere = c.messageWhere.length ? ` AND ${c.messageWhere.join(" AND ")}` : "";
  const SUMMARY_COLUMNS = columns;

  let strategy: SearchStrategy;
  let rows: R[];
  if (c.match) {
    strategy = "fts";
    rows = db.all<R>(
      `WITH hits AS MATERIALIZED (
         SELECT DISTINCT m.thread_id AS tid FROM messages_fts JOIN messages m ON m.id = messages_fts.rowid
         WHERE messages_fts MATCH ?${mWhere}
       )
       SELECT ${SUMMARY_COLUMNS} FROM hits JOIN threads t ON t.id = hits.tid
       WHERE ${where} ORDER BY t.last_date DESC, t.id DESC LIMIT ?`,
      c.match,
      ...c.messageParams,
      ...tParams,
      limit,
    );
  } else if (c.senderEquals !== null) {
    strategy = "sender-index";
    rows = db.all<R>(
      `WITH hits AS MATERIALIZED (
         SELECT DISTINCT m.thread_id AS tid FROM messages m INDEXED BY messages_from_norm WHERE 1${mWhere}
       )
       SELECT ${SUMMARY_COLUMNS} FROM hits JOIN threads t ON t.id = hits.tid
       WHERE ${where}${c.excludeMatch ? " AND " + excludeClause() : ""}
       ORDER BY t.last_date DESC, t.id DESC LIMIT ?`,
      ...c.messageParams,
      ...tParams,
      ...(c.excludeMatch ? [c.excludeMatch] : []),
      limit,
    );
  } else if (q.before !== undefined && q.after === undefined) {
    strategy = "date-index";
    rows = db.all<R>(
      `WITH hits AS MATERIALIZED (
         SELECT DISTINCT m.thread_id AS tid FROM messages m INDEXED BY messages_date WHERE 1${mWhere}
       )
       SELECT ${SUMMARY_COLUMNS} FROM hits JOIN threads t ON t.id = hits.tid
       WHERE ${where}${c.excludeMatch ? " AND " + excludeClause() : ""}
       ORDER BY t.last_date DESC, t.id DESC LIMIT ?`,
      ...c.messageParams,
      ...tParams,
      ...(c.excludeMatch ? [c.excludeMatch] : []),
      limit,
    );
  } else {
    strategy = c.excludeMatch ? "fts-exclude" : "walk";
    const extra: string[] = [];
    const extraParams: Param[] = [];
    if (c.messageWhere.length) {
      // has:attachment alone is exactly the thread aggregate; avoid the probe
      if (c.messageWhere.length === 1 && c.messageWhere[0] === "m.has_attachments = 1") {
        extra.push("t.has_attachments = 1");
      } else {
        extra.push(`EXISTS (SELECT 1 FROM messages m WHERE m.thread_id = t.id${mWhere})`);
        extraParams.push(...c.messageParams);
      }
    }
    if (c.excludeMatch) {
      extra.push(excludeClause());
      extraParams.push(c.excludeMatch);
    }
    rows = db.all<R>(
      `SELECT ${SUMMARY_COLUMNS} FROM threads t WHERE ${where}${extra.length ? " AND " + extra.join(" AND ") : ""}
       ORDER BY t.last_date DESC, t.id DESC LIMIT ?`,
      ...tParams,
      ...extraParams,
      limit,
    );
  }
  return { rows, strategy };
}

/** Threads with no message matching the negated terms (FTS5 NOT needs a positive left side). */
function excludeClause(): string {
  return `t.id NOT IN (SELECT m2.thread_id FROM messages_fts JOIN messages m2 ON m2.id = messages_fts.rowid
                       WHERE messages_fts MATCH ?)`;
}

/**
 * Ids of the messages one term matches, exactly (FTS5's doclist: phrases stay
 * inside one column, the last token may be a prefix). The instant engine asks
 * it for frequent words that are rarely adjacent, inside the store's unit of work.
 */
export function ftsIndexedTermMessages(db: Db, term: MessageTerm): number[] {
  const expr = ftsTerm(term);
  return expr ? db.all<{ id: number }>("SELECT rowid AS id FROM messages_fts WHERE messages_fts MATCH ?", expr).map((r) => r.id) : [];
}

export function ftsTermMessages(db: Db, term: MessageTerm): number[] {
  if (!ftsTerm(term)) return [];
  const ids = ftsIndexedTermMessages(db, term);
  if (term.field === "text") for (const row of db.all<{ id: number }>("SELECT message_id AS id FROM body_heads WHERE terno_part_match(capture_id,'contains',?,?)", term.value, term.prefix ? 1 : 0)) ids.push(row.id);
  return [...new Set(ids)];
}

const RARE_HITS = 2000;

/**
 * Plan 141 revision 5: the messages in these threads that the query's whole predicate holds for, on one message, newest
 * first, never Spam or Trash, nor drafts. `captured`: by body test, the messages whose captured body holds that word
 * (the caller read what it could: FTS5 knows the rest).
 */
export function searchMessagesIn(db: Db, resolved: ResolvedSearch, threadsJson: string, captured: ReadonlyMap<string, readonly number[]>, limit: number): { ids: { id: number; threadId: number }[]; cut: boolean } {
  const q = resolved.query;
  const inCapture = (t: MessageTerm) => captured.get(bodyTestKey("contains", t.value, t.prefix)) ?? [];
  const reads = (t: MessageTerm) => t.field === "text" && inCapture(t).length > 0;
  const terms = q.terms.filter(reads);
  const groups = q.anyOf.filter((g) => g.some(reads));
  const c = compileSearch(terms.length || groups.length ? { ...resolved, query: { ...q, terms: q.terms.filter((t) => !reads(t)), anyOf: q.anyOf.filter((g) => !groups.includes(g)) } } : resolved);
  if (c.impossible) return { ids: [], cut: false };
  const predicate = (t: MessageTerm): { sql: string; params: Param[] } => {
    if (!reads(t)) return exactPredicate(t, false);
    return { sql: "(m.id IN (SELECT rowid FROM messages_fts WHERE messages_fts MATCH ?) OR m.id IN (SELECT value FROM json_each(?)))", params: [ftsTerm(t)!, JSON.stringify(inCapture(t))] };
  };
  for (const t of terms) {
    const p = predicate(t);
    c.messageWhere.push(p.sql);
    c.messageParams.push(...p.params);
  }
  for (const g of groups) {
    const ps = g.map(predicate);
    c.messageWhere.push(`(${ps.map((p) => p.sql).join(" OR ")})`);
    c.messageParams.push(...ps.flatMap((p) => p.params));
  }
  const where = ["m.thread_id IN (SELECT value FROM json_each(?))", "m.is_spam = 0", "m.is_trash = 0", "m.is_draft = 0", ...c.messageWhere].join(" AND ");
  // from the threads' own rows: a common word's whole doclist would cost what the found threads' messages don't
  const rows = db.all<{ id: number; thread_id: number }>(`SELECT m.id, m.thread_id FROM messages m INDEXED BY messages_thread WHERE ${where} ORDER BY m.date DESC, m.id DESC LIMIT ?`, threadsJson, ...c.messageParams, limit);
  // plan 369 (Codex review): the limit falls before the words are checked: reached, what's past it may match too
  const cut = rows.length >= limit;
  if (!c.match) return { ids: rows.map((r) => ({ id: r.id, threadId: r.thread_id })), cut };
  // a rare word's hits are few, a long thread's rows many: whichever is the short list decides what's walked
  const hits = db.all<{ id: number }>("SELECT rowid AS id FROM messages_fts WHERE messages_fts MATCH ? LIMIT ?", c.match, RARE_HITS + 1);
  const held = new Set((hits.length <= RARE_HITS ? hits : db.all<{ id: number }>("SELECT rowid AS id FROM messages_fts WHERE messages_fts MATCH ? AND rowid IN (SELECT value FROM json_each(?))", c.match, JSON.stringify(rows.map((r) => r.id)))).map((r) => r.id));
  return { ids: rows.flatMap((r) => (held.has(r.id) ? [{ id: r.id, threadId: r.thread_id }] : [])), cut };
}

/** True while some messages still lack a full body (search may be incomplete). */
export function searchIsComplete(db: Db): boolean {
  return db.get("SELECT 1 FROM messages WHERE body_state != 'full' LIMIT 1") === undefined;
}

/** One term as a predicate on alias m; `segmented`: a body may also be in captured parts. */
function exactPredicate(term: MessageTerm, segmented: boolean): { sql: string; params: Param[] } {
  if (isSenderEmail(term)) return { sql: `${FOLDED_FROM} = ?`, params: [normalizeText(term.value)] };
  const sql = "m.id IN (SELECT rowid FROM messages_fts WHERE messages_fts MATCH ?)";
  // the MATCH that narrows it is the statement's own unless this is the segmented form, which has none. CASE, because
  // SQLite evaluates the side without a subquery first: an AND would build the words of every message a walk checks
  if (term.field === "address") return segmented ? { sql: `CASE WHEN ${sql} THEN ${ADDRESS_SQL} ELSE 0 END`, params: [ftsTerm(term)!, addressNeedle(term)] } : { sql: ADDRESS_SQL, params: [addressNeedle(term)] };
  const params: Param[] = [ftsTerm(term)!];
  if (!segmented || term.field !== "text") return { sql, params };
  // one set for the statement, not a lookup per message: a walk may check every message, once per alternative
  return { sql: "m.id IN (SELECT rowid FROM messages_fts WHERE messages_fts MATCH ? UNION ALL SELECT message_id FROM body_heads WHERE terno_part_match(capture_id,'contains',?,?))", params: [...params, term.value, term.prefix ? 1 : 0] };
}

function compileSegmentedSearch(resolved: ResolvedSearch): Compiled {
  // headers are all in FTS5, so what asks only for them leads, as it does on any mailbox: a rare address never walks the threads
  const leads = (term: MessageTerm) => isSenderEmail(term) || (!term.negate && term.field !== "text");
  const q = resolved.query;
  const terms = q.terms.filter((term) => !leads(term));
  const anyOf = q.anyOf.filter((group) => group.some((term) => term.field === "text"));
  const c = compileSearch({ ...resolved, query: { ...q, terms: q.terms.filter(leads), anyOf: q.anyOf.filter((group) => !anyOf.includes(group)) } });
  const positives = terms.filter((term) => !term.negate && ftsTerm(term) !== null);
  const sameMessage = positives.length > 0 || anyOf.length > 0 || c.match !== null || c.messageWhere.length > 0;
  const negatives: string[] = [], negativeParams: Param[] = [];
  for (const group of anyOf) {
    const exact = group.map((t) => exactPredicate(t, true));
    c.messageWhere.push(`(${exact.map((e) => e.sql).join(" OR ")})`);
    c.messageParams.push(...exact.flatMap((e) => e.params));
  }
  for (const term of terms) {
    if (!ftsTerm(term)) continue;
    const { sql, params } = exactPredicate(term, true);
    if (term.negate && !sameMessage) { negatives.push(sql); negativeParams.push(...params); }
    else { c.messageWhere.push(term.negate ? `NOT (${sql})` : `(${sql})`); c.messageParams.push(...params); }
  }
  if (negatives.length) {
    c.threadWhere.push(`NOT EXISTS (SELECT 1 FROM messages m WHERE m.thread_id=t.id AND (${negatives.join(" OR ")}))`);
    c.threadParams.push(...negativeParams);
  }
  return c;
}
