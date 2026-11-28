import { RELAY_DEADLINE_MS } from "@terno/cloud-protocol";
import { Refusal } from "../http";

/**
 * Revisions 10 and 11: the $50 guard's ledger. A request reserves its maximum in one conditional statement that
 * checks the account is Pro (its subscription's stored eligibility) and the guard together, so any number of requests
 * run in parallel and none slips past; it settles once, by attempt, at its verified usage or its maximum.
 */

export interface Slot {
  accountId: string;
  period: string;
  requestId: string;
  attempt: number;
}

export interface Reservation {
  accountId: string;
  period: string;
  requestId: string;
  upstream: string;
  model: string;
  micros: number;
  subscriptionId: string;
  periodEnd: number;
  guardMicros: number;
  now: number;
}

/** what the account has spent or holds in flight this period */
const SPENT = `(SELECT COALESCE(SUM(settled_micros + CASE WHEN state IN ('reserved', 'dispatched') THEN reserved_micros ELSE 0 END), 0)
  FROM ai_ledger WHERE account_id = ?1 AND period = ?2)`;
const ELIGIBLE = "EXISTS (SELECT 1 FROM subscriptions WHERE id = ?9 AND account_id = ?1 AND eligible_until > ?7)";
/** plan 301: what the admin added to this period's guard */
const LIFTED = "(SELECT COALESCE(SUM(micros), 0) FROM ai_guard_lifts WHERE account_id = ?1 AND period = ?2)";

/**
 * Reserves the request's maximum, written already as `dispatched`: the relay calls the provider straight after with
 * nothing in between that could fail without settling it, so a separate "dispatched" write would only add a round trip
 * (the owner, 2026-11-28: a person waiting on a draft mustn't wait on the relay). Refused, it sweeps the account's stale
 * reservations once and tries again, so what a lost Worker left never blocks a request (revision 11).
 */
export async function reserve(db: D1Database, r: Reservation, swept = false): Promise<Slot> {
  const args = [r.accountId, r.period, r.requestId, r.upstream, r.model, r.micros, r.now, r.guardMicros, r.subscriptionId] as const;
  const fresh = await db
    .prepare(
      `INSERT INTO ai_ledger (account_id, period, request_id, upstream, model, attempt, reserved_micros, settled_micros, state, created_at)
       SELECT ?1, ?2, ?3, ?4, ?5, 1, ?6, 0, 'dispatched', ?7
       WHERE ${ELIGIBLE} AND ${SPENT} + ?6 <= ?8 + ${LIFTED}
       ON CONFLICT DO NOTHING`,
    )
    .bind(...args)
    .run();
  const slot = { accountId: r.accountId, period: r.period, requestId: r.requestId };
  if (fresh.meta.changes === 1) return { ...slot, attempt: 1 };
  const existing = await db.prepare("SELECT state, created_at FROM ai_ledger WHERE account_id = ? AND period = ? AND request_id = ?").bind(r.accountId, r.period, r.requestId).first<{ state: string; created_at: number }>();
  // its own earlier attempt, left by a lost Worker: settled first, then judged (Codex review #5: else busy forever)
  if (existing && !swept && (existing.state === "reserved" || existing.state === "dispatched") && existing.created_at < r.now - RELAY_DEADLINE_MS) {
    await sweep(db, r.accountId, r.now);
    return reserve(db, r, true);
  }
  if (existing) {
    // the same request id again: answered and charged once already is final; still in flight, ask again shortly;
    // only a reservation released before anything was dispatched may go out again
    if (existing.state === "settled") throw new Refusal("already_processed", 409);
    if (existing.state !== "released") throw new Refusal("ai_busy", 429, r.now + BUSY_RETRY_MS);
    const again = await db
      .prepare(
        `UPDATE ai_ledger SET attempt = attempt + 1, reserved_micros = ?6, state = 'dispatched', created_at = ?7, upstream = ?4, model = ?5, settled_at = NULL
         WHERE account_id = ?1 AND period = ?2 AND request_id = ?3 AND state = 'released' AND ${ELIGIBLE} AND ${SPENT} + ?6 <= ?8 + ${LIFTED}
         RETURNING attempt`,
      )
      .bind(...args)
      .first<{ attempt: number }>();
    if (again) return { ...slot, attempt: again.attempt };
  }
  const eligible = await db.prepare("SELECT 1 FROM subscriptions WHERE id = ? AND account_id = ? AND eligible_until > ?").bind(r.subscriptionId, r.accountId, r.now).first();
  if (!eligible) throw new Refusal("not_pro", 403);
  // the room may be held by reservations a lost Worker never settled: cleared, then once more
  if (!swept && (await sweep(db, r.accountId, r.now)) > 0) return reserve(db, r, true);
  throw await guardRefusal(db, r);
}

/** a request refused only for what's in flight asks again after this */
export const BUSY_RETRY_MS = 5_000;

/**
 * Why a request didn't fit (revision 10, after review): the month's settled spend reached the guard (`ai_guard`, until
 * the period ends); this request alone can't fit in what's left (`too_large`); or it would fit once the account's
 * requests in flight settle (`ai_busy`, shortly).
 */
async function guardRefusal(db: D1Database, r: Reservation): Promise<Refusal> {
  const row = await db
    .prepare(`SELECT COALESCE(SUM(settled_micros), 0) AS settled, ${LIFTED} AS lifted FROM ai_ledger WHERE account_id = ?1 AND period = ?2`)
    .bind(r.accountId, r.period)
    .first<{ settled: number; lifted: number }>();
  const settled = row?.settled ?? 0;
  const ceiling = r.guardMicros + (row?.lifted ?? 0);
  if (settled >= ceiling) return new Refusal("ai_guard", 429, r.periodEnd);
  if (settled + r.micros > ceiling) return new Refusal("too_large", 400);
  return new Refusal("ai_busy", 429, r.now + BUSY_RETRY_MS);
}

const KEY = "account_id = ?1 AND period = ?2 AND request_id = ?3 AND attempt = ?4";
const keyArgs = (s: Slot) => [s.accountId, s.period, s.requestId, s.attempt] as const;

/** Settles an attempt once: `micros` is its verified cost, or null for its reserved maximum. */
export async function settle(db: D1Database, slot: Slot, micros: number | null, now: number): Promise<void> {
  await db
    .prepare(
      `UPDATE ai_ledger SET settled_micros = settled_micros + COALESCE(?5, reserved_micros), reserved_micros = 0, state = 'settled', settled_at = ?6
       WHERE ${KEY} AND state IN ('reserved', 'dispatched')`,
    )
    .bind(...keyArgs(slot), micros, now)
    .run();
}

/**
 * Revision 11: reservations older than the request deadline, left by a Worker that never settled them, settle at their
 * maximum (`reserved` ones, from before reservations were written as dispatched, are released). It runs after each
 * request's answer has started (waitUntil) and, before refusing one, inline (`reserve`): never on the way to the
 * provider, and never relied on waitUntil alone. Returns how many rows it settled.
 */
export async function sweep(db: D1Database, accountId: string, now: number): Promise<number> {
  const cut = now - RELAY_DEADLINE_MS;
  const results = await db.batch([
    db
      .prepare("UPDATE ai_ledger SET settled_micros = settled_micros + reserved_micros, reserved_micros = 0, state = 'settled', settled_at = ?3 WHERE account_id = ?1 AND state = 'dispatched' AND created_at < ?2")
      .bind(accountId, cut, now),
    db
      .prepare("UPDATE ai_ledger SET reserved_micros = 0, state = CASE WHEN settled_micros > 0 THEN 'settled' ELSE 'released' END, settled_at = ?3 WHERE account_id = ?1 AND state = 'reserved' AND created_at < ?2")
      .bind(accountId, cut, now),
  ]);
  return results.reduce((n, r) => n + (r.meta.changes ?? 0), 0);
}
