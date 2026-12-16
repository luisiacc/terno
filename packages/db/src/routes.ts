import { addressKey } from "@terno/core";
import { DATED_SCAN_MARK_MS, recipientList, ROUTE_DOMAINS, ROUTE_EVIDENCE_MAX, ROUTE_WINDOW_MS, routeEvidence, ROUTES_MAX, storedRecipients, type Route, type RouteMessage } from "@terno/store";
import { messageKeySql, RECEIVED_SQL } from "./ai-summaries";
import { ownAddresses } from "./facts";
import type { Db } from "./sqlite";

/** Plan 484 on SQLite (v103): see packages/store/src/routes.ts. */

/** The account's live routes (`addressKey`s). */
export function routesOf(db: Db, accountId: number): Set<string> {
  return new Set(db.all<{ address: string }>("SELECT address FROM routes WHERE account_id = ? AND removed_at IS NULL", accountId).map((r) => r.address));
}

/** What one learning pass knows: your addresses and each account's routes (live and removed: a removed one is never learned again). */
export interface RouteContext {
  own: Set<string>;
  known: Map<number, Set<string>>;
}

export function routeContext(db: Db): RouteContext {
  return { own: ownAddresses(db), known: new Map() };
}

function knownOf(db: Db, ctx: RouteContext, accountId: number): Set<string> {
  let k = ctx.known.get(accountId);
  if (!k) ctx.known.set(accountId, (k = new Set(db.all<{ address: string }>("SELECT address FROM routes WHERE account_id = ?", accountId).map((r) => r.address))));
  return k;
}

/**
 * One received message's evidence, in the caller's transaction (ingest, the backfill); a route learned at its third outside
 * domain, its evidence gone and its repair queued. Returns whether a route was learned.
 */
export function noteRouteEvidence(db: Db, ctx: RouteContext, accountId: number, m: RouteMessage & { date: number }, now: number): boolean {
  if (m.date < now - ROUTE_WINDOW_MS) return false;
  const known = knownOf(db, ctx, accountId);
  const ev = routeEvidence(m, (key) => ctx.own.has(key) || known.has(key), (key) => ctx.own.has(key));
  if (!ev) return false;
  // the newest mail's date per key, whatever order mail arrives in (the Codex review, point 11)
  db.run("INSERT INTO route_evidence (account_id, address, domain, at) VALUES (?, ?, ?, ?) ON CONFLICT (account_id, address, domain) DO UPDATE SET at = max(at, excluded.at)", accountId, ev.address, ev.domain, m.date);
  db.run("DELETE FROM route_evidence WHERE at < ?", now - ROUTE_WINDOW_MS);
  const over = db.get<{ n: number }>("SELECT count(*) AS n FROM route_evidence")!.n - ROUTE_EVIDENCE_MAX;
  if (over > 0) db.run("DELETE FROM route_evidence WHERE (account_id, address, domain) IN (SELECT account_id, address, domain FROM route_evidence INDEXED BY route_evidence_at ORDER BY at LIMIT ?)", over);
  const domains = db.get<{ n: number }>("SELECT count(*) AS n FROM route_evidence WHERE account_id = ? AND address = ?", accountId, ev.address)!.n;
  if (domains < ROUTE_DOMAINS) return false;
  db.run("DELETE FROM route_evidence WHERE account_id = ? AND address = ?", accountId, ev.address);
  // a live route that became yours since is dropped here with its repair, before the bound (`own` is read first anyway:
  // harmless until then); a removed one stays removed (the Codex code review, 9)
  for (const r of known) {
    if (!ctx.own.has(r) || Number(db.run("DELETE FROM routes WHERE account_id = ? AND address = ? AND removed_at IS NULL", accountId, r).changes) === 0) continue;
    db.run("DELETE FROM route_repairs WHERE account_id = ? AND address = ?", accountId, r);
    known.delete(r);
  }
  if (known.size >= ROUTES_MAX) return false;
  db.run("INSERT OR IGNORE INTO routes (account_id, address, learned_at) VALUES (?, ?, ?)", accountId, ev.address, now);
  db.run("INSERT OR IGNORE INTO route_repairs (account_id, address) VALUES (?, ?)", accountId, ev.address);
  known.add(ev.address);
  return true;
}

/** a stored message as the evidence rule reads it */
interface RouteRow {
  id: number;
  account_id: number;
  from_email: string;
  to_json: string;
  cc_json: string;
  list_id: string | null;
  is_sent: number;
  is_draft: number;
  is_spam: number;
  is_trash: number;
  date: number;
}

const routeMessage = (r: RouteRow): (RouteMessage & { date: number }) | null => {
  const recipients = storedRecipients(r.to_json, r.cc_json, recipientList);
  return recipients && {
  fromEmail: r.from_email,
  ...recipients,
  listId: r.list_id,
  sent: r.is_sent === 1,
  draft: r.is_draft === 1,
  spam: r.is_spam === 1,
  trash: r.is_trash === 1,
  date: r.date,
  };
};

/**
 * The mail stored before v103, a window of `limit` message ids at a time from the newest down (`route_backfill`). Only mail
 * of the window's days is evidence (`noteRouteEvidence`); the walk ends at the first id.
 */
export function backfillRoutes(db: Db, limit: number, now: number): { processed: number; more: boolean } {
  return db.tx(() => {
    const job = db.get<{ before_id: number }>("SELECT before_id FROM route_backfill LIMIT 1");
    if (!job) return { processed: 0, more: false };
    const from = Math.max(0, job.before_id - limit);
    const rows = db.all<RouteRow>(
      `SELECT id, account_id, from_email, to_json, cc_json, list_id, is_sent, is_draft, is_spam, is_trash, date FROM messages
       WHERE id >= ? AND id < ? AND is_sent = 0 AND is_draft = 0 AND is_spam = 0 AND is_trash = 0 AND list_id IS NULL AND date >= ? ORDER BY id DESC`,
      from,
      job.before_id,
      now - ROUTE_WINDOW_MS,
    );
    const ctx = routeContext(db);
    for (const r of rows) {
      const m = routeMessage(r);
      if (m) noteRouteEvidence(db, ctx, r.account_id, m, now);
    }
    if (from === 0) db.run("DELETE FROM route_backfill");
    else db.run("UPDATE route_backfill SET before_id = ?", from);
    return { processed: job.before_id - from, more: from > 0 };
  });
}

export const routesIdle = (db: Db): boolean => db.get("SELECT 1 FROM route_backfill") === undefined;

export function listRoutes(db: Db): Route[] {
  return db
    .all<{ account_id: number; address: string; learned_at: number; removed_at: number | null }>("SELECT account_id, address, learned_at, removed_at FROM routes ORDER BY learned_at DESC, account_id, address")
    .map((r) => ({ accountId: r.account_id, address: r.address, learnedAt: r.learned_at, removedAt: r.removed_at }));
}

export function removeRoute(db: Db, accountId: number, address: string, now: number): boolean {
  return db.tx(() => {
    const key = addressKey(address);
    db.run("DELETE FROM route_repairs WHERE account_id = ? AND address = ?", accountId, key);
    return Number(db.run("UPDATE routes SET removed_at = ? WHERE account_id = ? AND address = ? AND removed_at IS NULL", now, accountId, key).changes) === 1;
  });
}

export function restoreRoute(db: Db, accountId: number, address: string): boolean {
  return db.tx(() => {
    const key = addressKey(address);
    if (Number(db.run("UPDATE routes SET removed_at = NULL WHERE account_id = ? AND address = ? AND removed_at IS NOT NULL", accountId, key).changes) !== 1) return false;
    db.run("INSERT OR IGNORE INTO route_repairs (account_id, address) VALUES (?, ?)", accountId, key);
    return true;
  });
}

export const pendingRouteRepairs = (db: Db): { accountId: number; address: string }[] =>
  db.all<{ account_id: number; address: string }>("SELECT account_id, address FROM route_repairs ORDER BY account_id, address").map((r) => ({ accountId: r.account_id, address: r.address }));

export const routeRepaired = (db: Db, accountId: number, address: string): void => void db.run("DELETE FROM route_repairs WHERE account_id = ? AND address = ?", accountId, address);

/**
 * A repair's candidates (the Codex review, points 6, 8, 9): the account's received mail since then, newest first, at most
 * `walk` looked at (as the dated check walks), to the route alone. `reread`: read "nothing asked", no dated item, nothing your
 * words made from it, not marked now. `early`: open dated requests from it not shown early.
 */
export function routeRepairCandidates(db: Db, o: { accountId: number; addresses: readonly string[]; since: number; walk: number; limit: number }): { reread: number[]; early: number[] } {
  const to = new Set(o.addresses);
  const rows = db.all<{ id: number; to_json: string; asked: number; item: number; wanted: number; marked: number }>(
    `SELECT m.id, m.to_json,
       EXISTS (SELECT 1 FROM dated_nothing_asked n WHERE n.message_id = m.id) AS asked,
       EXISTS (SELECT 1 FROM dated_items i WHERE i.message_id = m.id) AS item,
       EXISTS (SELECT 1 FROM wanted_items w INDEXED BY wanted_message WHERE w.message_id = m.id) AS wanted,
       EXISTS (SELECT 1 FROM ai_dated_mail d WHERE d.message_id = m.id) AS marked
     FROM threads t INDEXED BY threads_acct_all JOIN messages m INDEXED BY messages_thread ON m.thread_id = t.id AND m.date >= ?
     WHERE t.account_id = ? AND t.in_trash = 0 AND t.in_spam = 0 AND t.last_date >= ? AND ${RECEIVED_SQL}
     ORDER BY m.date DESC, ${messageKeySql("m")} DESC, m.id DESC LIMIT ?`,
    o.since,
    o.accountId,
    o.since,
    o.walk,
  );
  const toRoute = rows.filter((r) => recipientList(r.to_json).addresses.some((a) => to.has(addressKey(a))));
  const reread = toRoute.filter((r) => r.asked && !r.item && !r.wanted && !r.marked).slice(0, o.limit).map((r) => r.id);
  const withItems = toRoute.filter((r) => r.item).map((r) => r.id);
  const early = withItems.length
    ? db.all<{ id: number }>("SELECT id FROM dated_items WHERE message_id IN (SELECT value FROM json_each(?)) AND state = 'open' AND kind = 'respond' AND dated = 1 AND early = 0", JSON.stringify(withItems)).map((r) => r.id)
    : [];
  return { reread, early };
}

/** A repair's marks: scan marks (the message's verdict stays until a reading replaces it), each noted as a repair's. */
export function queueRouteRereads(db: Db, messageIds: readonly number[], now: number): number {
  return db.tx(() => {
    // a repair's note outlives no scan mark (`DATED_SCAN_MARK_MS`)
    db.run("DELETE FROM route_rereads WHERE queued_at < ?", now - DATED_SCAN_MARK_MS);
    let n = 0;
    for (const id of messageIds) {
      const marked = Number(db.run(
        `INSERT OR IGNORE INTO ai_dated_mail (message_id, thread_id, arrived_at, queued_at, source)
         SELECT m.id, m.thread_id, m.date, ?, 'scan' FROM messages m WHERE m.id = ? AND ${RECEIVED_SQL} AND NOT EXISTS (SELECT 1 FROM dated_items i WHERE i.message_id = m.id)`,
        now,
        id,
      ).changes);
      if (marked) db.run("INSERT OR REPLACE INTO route_rereads (message_id, queued_at) VALUES (?, ?)", id, now);
      n += marked;
    }
    return n;
  });
}

export const routeRereading = (db: Db, messageId: number): boolean =>
  db.get("SELECT 1 FROM route_rereads r JOIN ai_dated_mail d ON d.message_id = r.message_id AND d.source = 'scan' AND d.queued_at = r.queued_at WHERE r.message_id = ?", messageId) !== undefined;

export const routeRepairEligible = (db: Db, messageId: number): boolean =>
  db.get(
    `SELECT 1 FROM dated_nothing_asked n WHERE n.message_id = ?
       AND NOT EXISTS (SELECT 1 FROM dated_items i WHERE i.message_id = n.message_id)
       AND NOT EXISTS (SELECT 1 FROM wanted_items w INDEXED BY wanted_message WHERE w.message_id = n.message_id)`,
    messageId,
  ) !== undefined;
export const routeReread = (db: Db, messageId: number): void => void db.run("DELETE FROM route_rereads WHERE message_id = ?", messageId);

/** Plan 484 (the Codex review, point 8): `early` alone, on rows still open requests not shown early. */
export function markDatedEarly(db: Db, ids: readonly number[]): number {
  if (!ids.length) return 0;
  return Number(db.run("UPDATE dated_items SET early = 1 WHERE id IN (SELECT value FROM json_each(?)) AND state = 'open' AND kind = 'respond' AND early = 0", JSON.stringify(ids)).changes);
}
