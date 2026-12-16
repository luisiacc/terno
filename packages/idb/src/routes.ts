import { addressKey } from "@terno/core";
import { DATED_SCAN_MARK_MS, recipientList, ROUTE_DOMAINS, ROUTE_EVIDENCE_MAX, ROUTE_WINDOW_MS, routeEvidence, ROUTES_MAX, storedRecipients, type Route, type RouteMessage } from "@terno/store";
import { newestFirst, received, receivedOwn } from "./ai-summaries";
import { ownAddresses } from "./facts";
import { T, type Ctx, type R } from "./mail";
import type { MemDb } from "./mem";

/** Plan 484 on IndexedDB, like SQL's (packages/db/src/routes.ts; the rules are the store's, packages/store/src/routes.ts). */

/** The account's live routes (`addressKey`s). */
export function routesOf(c: Ctx, accountId: number): Set<string> {
  return new Set(T(c, "routes").by("fk_account_id", accountId).filter((r) => r.removed_at == null).map((r) => r.address as string));
}

/** What one learning pass knows: your addresses and each account's routes (live and removed: a removed one is never learned again). */
export interface RouteContext {
  own: Set<string>;
  known: Map<number, Set<string>>;
  /** the window's prune done in this pass */
  pruned?: boolean;
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
/** SQLite's `route_evidence_at` order: by `at`, then the key */
const older = (a: R, b: R): boolean => (a.at - b.at || a.account_id - b.account_id || cmp(a.address, b.address) || cmp(a.domain, b.domain)) < 0;

export const routeContext = (c: Ctx): RouteContext => ({ own: ownAddresses(c.db), known: new Map() });

function knownOf(c: Ctx, ctx: RouteContext, accountId: number): Set<string> {
  let k = ctx.known.get(accountId);
  if (!k) ctx.known.set(accountId, (k = new Set(T(c, "routes").by("fk_account_id", accountId).map((r) => r.address as string))));
  return k;
}

/**
 * One received message's evidence, in the caller's command (ingest, the backfill); a route learned at its third outside
 * domain, its evidence gone and its repair queued. Returns whether a route was learned.
 */
export function noteRouteEvidence(c: Ctx, ctx: RouteContext, accountId: number, m: RouteMessage & { date: number }, now: number): boolean {
  if (m.date < now - ROUTE_WINDOW_MS) return false;
  const known = knownOf(c, ctx, accountId);
  const ev = routeEvidence(m, (key) => ctx.own.has(key) || known.has(key), (key) => ctx.own.has(key));
  if (!ev) return false;
  const evidence = T(c, "route_evidence");
  // the newest mail's date per key, whatever order mail arrives in (the Codex review, point 11)
  const had = evidence.get(accountId, ev.address, ev.domain);
  if (!had) evidence.insert({ account_id: accountId, address: ev.address, domain: ev.domain, at: m.date });
  else if (m.date > had.at) evidence.update(had, { at: m.date });
  // the window, once a pass (its `now` is one), then the bound oldest first: walks of the evidence (at most
  // `ROUTE_EVIDENCE_MAX` rows, the table keeps no order), one per row over it (one, past the first pass)
  if (!ctx.pruned) {
    ctx.pruned = true;
    for (const r of evidence.all()) if (r.at < now - ROUTE_WINDOW_MS) evidence.deleteRow(r);
  }
  for (let over = evidence.size - ROUTE_EVIDENCE_MAX; over > 0; over--) {
    let oldest: R | undefined;
    for (const r of evidence.all()) if (!oldest || older(r, oldest)) oldest = r;
    evidence.deleteRow(oldest!);
  }
  const rows = evidence.by("address", accountId, ev.address);
  if (rows.length < ROUTE_DOMAINS) return false;
  for (const r of rows) evidence.deleteRow(r);
  // a live route that became yours since is dropped here with its repair, before the bound (`own` is read first anyway:
  // harmless until then); a removed one stays removed (the Codex code review, 9)
  const routes = T(c, "routes");
  for (const r of known) {
    const row = ctx.own.has(r) ? routes.get(accountId, r) : undefined;
    if (!row || row.removed_at != null) continue;
    routes.deleteRow(row);
    T(c, "route_repairs").delete(accountId, r);
    known.delete(r);
  }
  if (known.size >= ROUTES_MAX) return false;
  routes.insert({ account_id: accountId, address: ev.address, learned_at: now, removed_at: null });
  T(c, "route_repairs").insert({ account_id: accountId, address: ev.address });
  known.add(ev.address);
  return true;
}

/** a stored message as the evidence rule reads it */
const routeMessage = (m: R): (RouteMessage & { date: number }) | null => {
  const recipients = storedRecipients(m.to_json, m.cc_json, recipientList);
  return recipients && {
  fromEmail: String(m.from_email ?? ""),
  ...recipients,
  listId: m.list_id ?? null,
  sent: !!m.is_sent,
  draft: !!m.is_draft,
  spam: !!m.is_spam,
  trash: !!m.is_trash,
  date: m.date,
  };
};

/**
 * SQL v103's `route_backfill`: a settings row (as the other upgrades' cursors). `before` is null until the first slice,
 * which reads the highest message id then: the messages aren't loaded when the mailbox opens, and mail ingested meanwhile
 * was read at ingest, which a second reading changes nothing of (evidence keeps the newest date per key, and a learned
 * route's mail is no evidence).
 */
const BACKFILL = "route_backfill";

/** Started when a mailbox from before opens (its logical schema below 103) and holds any thread. */
export function startRouteBackfill(db: MemDb): void {
  if (db.table("threads").size > 0) db.table("settings").put({ key: BACKFILL, value_json: JSON.stringify({ before: null }) });
}

export const routesIdle = (c: Ctx): boolean => T(c, "settings").get(BACKFILL) === undefined;

/**
 * The mail stored before v103, a window of `limit` message ids at a time from the newest down. Only mail of the window's
 * days is evidence (`noteRouteEvidence`); the walk ends at the first id.
 */
export function backfillRoutes(c: Ctx, limit: number, now: number): { processed: number; more: boolean } {
  const settings = T(c, "settings");
  const row = settings.get(BACKFILL);
  if (!row) return { processed: 0, more: false };
  const messages = T(c, "messages");
  const state = JSON.parse(row.value_json as string) as { before: number | null };
  const before = state.before ?? messages.highestKey() + 1;
  const from = Math.max(0, before - limit);
  const since = now - ROUTE_WINDOW_MS;
  const ctx = routeContext(c);
  for (let id = before - 1; id >= from; id--) {
    const m = messages.get(id);
    if (!m || m.is_sent || m.is_draft || m.is_spam || m.is_trash || m.list_id != null || m.date < since) continue;
    const read = routeMessage(m);
    if (read) noteRouteEvidence(c, ctx, m.account_id, read, now);
  }
  if (from === 0) settings.delete(BACKFILL);
  else settings.put({ key: BACKFILL, value_json: JSON.stringify({ before: from }) });
  return { processed: before - from, more: from > 0 };
}

const toRoute = (r: R): Route => ({ accountId: r.account_id, address: r.address, learnedAt: r.learned_at, removedAt: r.removed_at ?? null });

export function listRoutes(c: Ctx): Route[] {
  return [...T(c, "routes").all()]
    .sort((a, b) => b.learned_at - a.learned_at || a.account_id - b.account_id || cmp(a.address, b.address))
    .map(toRoute);
}

export function removeRoute(c: Ctx, accountId: number, address: string, now: number): boolean {
  const key = addressKey(address);
  T(c, "route_repairs").delete(accountId, key);
  const routes = T(c, "routes");
  const r = routes.get(accountId, key);
  if (!r || r.removed_at != null) return false;
  routes.update(r, { removed_at: now });
  return true;
}

/** Settings' Undo of a remove: the route counts again, and its repair is queued again */
export function restoreRoute(c: Ctx, accountId: number, address: string): boolean {
  const key = addressKey(address);
  const routes = T(c, "routes");
  const r = routes.get(accountId, key);
  if (!r || r.removed_at == null) return false;
  routes.update(r, { removed_at: null });
  T(c, "route_repairs").insert({ account_id: accountId, address: key });
  return true;
}

/** every route still to repair, by account then address */
export function pendingRouteRepairs(c: Ctx): { accountId: number; address: string }[] {
  return [...T(c, "route_repairs").all()]
    .sort((a, b) => a.account_id - b.account_id || cmp(a.address, b.address))
    .map((r) => ({ accountId: r.account_id, address: r.address }));
}

export const routeRepaired = (c: Ctx, accountId: number, address: string): void => void T(c, "route_repairs").delete(accountId, address);

/**
 * A repair's candidates (the Codex review, points 6, 8, 9): the account's received mail since then, newest first, at most
 * `walk` looked at (as the dated check walks), to the route alone. `reread`: read "nothing asked", no dated item, nothing your
 * words made from it, not marked now. `early`: open dated requests from it not shown early.
 */
export function routeRepairCandidates(c: Ctx, o: { accountId: number; addresses: readonly string[]; since: number; walk: number; limit: number }): { reread: number[]; early: number[] } {
  const to = new Set(o.addresses);
  const own = receivedOwn(c);
  const messages = T(c, "messages");
  const found: R[] = [];
  for (const t of T(c, "threads").by("fk_account_id", o.accountId)) {
    if (t.in_trash || t.in_spam || t.last_date < o.since) continue;
    for (const m of messages.by("fk_thread_id", t.id)) if (m.date >= o.since && received(m, own)) found.push(m);
  }
  const rows = found.sort(newestFirst).slice(0, o.walk).filter((m) => recipientList(m.to_json).addresses.some((a) => to.has(addressKey(a))));
  const asked = T(c, "dated_nothing_asked");
  const items = T(c, "dated_items");
  const wanted = T(c, "wanted_items");
  const marks = T(c, "ai_dated_mail");
  const reread = rows.filter((m) => asked.has(m.id) && items.count("message", m.id) === 0 && wanted.count("message", m.id) === 0 && !marks.has(m.id)).slice(0, o.limit).map((m) => m.id as number);
  const early = rows
    .flatMap((m) => items.by("message", m.id))
    .filter((r) => r.state === "open" && r.kind === "respond" && r.dated === 1 && r.early !== 1)
    .map((r) => r.id as number)
    .sort((a, b) => a - b);
  return { reread, early };
}

/** A repair's marks: scan marks (the message's verdict stays until a reading replaces it), each noted as a repair's. */
export function queueRouteRereads(c: Ctx, messageIds: readonly number[], now: number): number {
  const rereads = T(c, "route_rereads");
  // a repair's note outlives no scan mark (`DATED_SCAN_MARK_MS`)
  for (const r of rereads.all()) if (r.queued_at < now - DATED_SCAN_MARK_MS) rereads.deleteRow(r);
  const own = receivedOwn(c);
  const messages = T(c, "messages");
  const marks = T(c, "ai_dated_mail");
  const items = T(c, "dated_items");
  let n = 0;
  for (const id of messageIds) {
    const m = messages.get(id);
    if (!m || !received(m, own) || marks.has(id) || items.count("message", id) > 0) continue;
    marks.insert({ message_id: id, thread_id: m.thread_id, arrived_at: m.date, queued_at: now, source: "scan" });
    rereads.put({ message_id: id, queued_at: now });
    n++;
  }
  return n;
}

export function routeRereading(c: Ctx, messageId: number): boolean {
  const note = T(c, "route_rereads").get(messageId);
  const mark = note && T(c, "ai_dated_mail").get(messageId);
  return !!mark && mark.source === "scan" && mark.queued_at === note!.queued_at;
}

export function routeRepairEligible(c: Ctx, messageId: number): boolean {
  return T(c, "dated_nothing_asked").has(messageId) && T(c, "dated_items").count("message", messageId) === 0 && T(c, "wanted_items").count("message", messageId) === 0;
}
export const routeReread = (c: Ctx, messageId: number): void => void T(c, "route_rereads").delete(messageId);

/** Plan 484 (the Codex review, point 8): `early` alone, on rows still open requests not shown early. */
export function markDatedEarly(c: Ctx, ids: readonly number[]): number {
  const rows = T(c, "dated_items");
  let n = 0;
  for (const id of new Set(ids)) {
    const r = rows.get(id);
    if (!r || r.state !== "open" || r.kind !== "respond" || r.early === 1) continue;
    rows.update(r, { early: 1 });
    n++;
  }
  return n;
}
