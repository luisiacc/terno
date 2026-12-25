import type { D1Database } from "@cloudflare/workers-types";
import { RELAY_DEADLINE_MS } from "@terno/cloud-protocol";
import { SANDBOX_GUARD_MICROS } from "../apple/state";
import { Refusal } from "../http";
import type { TokenUsage } from "./usage";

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
  /** plan 305: the app's job (already checked against the list) */
  feature: string;
  micros: number;
  subscriptionId: string;
  periodEnd: number;
  guardMicros: number;
  /** Astra's review, 9: whether this environment takes App Store Sandbox purchases now (`sandboxTaken`) */
  sandbox: boolean;
  now: number;
}

/** what the account has spent or holds in flight this period: one row the ledger's triggers keep (migration 0003) */
const SPENT = "(SELECT COALESCE((SELECT settled_micros + in_flight_micros FROM ai_spend WHERE account_id = ?1 AND period = ?2), 0))";
/** plan 372 (Astra's review, 9): an App Store Sandbox row only while the environment takes Sandbox (`?11`) */
const ELIGIBLE = "EXISTS (SELECT 1 FROM subscriptions WHERE id = ?9 AND account_id = ?1 AND eligible_until > ?7 AND (store_env IS NOT 'sandbox' OR ?11 = 1))";
/** plan 301: what the admin added to this period's guard */
const LIFTED = "(SELECT COALESCE(SUM(micros), 0) FROM ai_guard_lifts WHERE account_id = ?1 AND period = ?2)";
/**
 * Plan 308 (Codex code review #8): the subscription's tier's limit as it is when the row is written, so an admin's edit
 * can't race a request that read the catalog before it; `?8` (the tier's default) where the tier has no row.
 */
const TIER_GUARD = "COALESCE((SELECT guard_micros FROM plan_tiers WHERE id = (SELECT COALESCE(tier, 'pro') FROM subscriptions WHERE id = ?9)), ?8)";
/** plan 372 (Astra's review, 2): an App Store Sandbox purchase's $1, inside the same statement, whatever the tier's row says */
const GUARD = `(CASE WHEN (SELECT store_env FROM subscriptions WHERE id = ?9) = 'sandbox' THEN MIN(${TIER_GUARD}, ${SANDBOX_GUARD_MICROS}) ELSE ${TIER_GUARD} END)`;

/**
 * Reserves the request's maximum, written already as `dispatched`: the relay calls the provider straight after with
 * nothing in between that could fail without settling it, so a separate "dispatched" write would only add a round trip
 * (the owner, 2026-11-28: a person waiting on a draft mustn't wait on the relay). Refused, it sweeps the account's stale
 * reservations once and tries again, so what a lost Worker left never blocks a request (revision 11).
 */
export async function reserve(db: D1Database, r: Reservation, swept = false): Promise<Slot> {
  const args = [r.accountId, r.period, r.requestId, r.upstream, r.model, r.micros, r.now, r.guardMicros, r.subscriptionId, r.feature, r.sandbox ? 1 : 0] as const;
  const fresh = await db
    .prepare(
      `INSERT INTO ai_ledger (account_id, period, request_id, upstream, model, attempt, reserved_micros, settled_micros, state, created_at, feature)
       SELECT ?1, ?2, ?3, ?4, ?5, 1, ?6, 0, 'dispatched', ?7, ?10
       WHERE ${ELIGIBLE} AND ${SPENT} + ?6 <= ${GUARD} + ${LIFTED}
       ON CONFLICT DO NOTHING
       RETURNING attempt`,
    )
    .bind(...args)
    .first<{ attempt: number }>();
  const slot = { accountId: r.accountId, period: r.period, requestId: r.requestId };
  // the row it wrote, read back (D1's change count includes what the ledger's triggers write: migration 0003)
  if (fresh) return { ...slot, attempt: 1 };
  const existing = await db.prepare("SELECT state, created_at FROM ai_ledger WHERE account_id = ? AND period = ? AND request_id = ?").bind(r.accountId, r.period, r.requestId).first<{ state: string; created_at: number }>();
  // its own earlier attempt, left by a lost Worker: settled first, then judged (Codex review #5: else busy forever)
  if (existing && !swept && (existing.state === "reserved" || existing.state === "dispatched") && existing.created_at < r.now - LOST_AFTER_MS) {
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
        `UPDATE ai_ledger SET attempt = attempt + 1, reserved_micros = ?6, state = 'dispatched', created_at = ?7, upstream = ?4, model = ?5, settled_at = NULL, feature = ?10
         WHERE account_id = ?1 AND period = ?2 AND request_id = ?3 AND state = 'released' AND ${ELIGIBLE} AND ${SPENT} + ?6 <= ${GUARD} + ${LIFTED}
         RETURNING attempt`,
      )
      .bind(...args)
      .first<{ attempt: number }>();
    if (again) return { ...slot, attempt: again.attempt };
  }
  const eligible = await db.prepare("SELECT 1 FROM subscriptions WHERE id = ?9 AND account_id = ?1 AND eligible_until > ?7 AND (store_env IS NOT 'sandbox' OR ?11 = 1)").bind(...args).first();
  if (!eligible) throw new Refusal("not_pro", 403);
  // the room may be held by reservations a lost Worker never settled: cleared, then once more
  if (!swept && (await sweep(db, r.accountId, r.now)) > 0) return reserve(db, r, true);
  throw await guardRefusal(db, r);
}

/**
 * Finished ledger rows are kept this long, for a retry of the same request to be told it was already answered; nothing
 * else reads them. Plan 305: the ledger is the guard's working table, not a history. What each request cost goes into
 * the totals as it settles (migration 0004), and the period's spend stays in `ai_spend` when its rows go.
 */
export const LEDGER_KEEP_MS = 24 * 60 * 60_000;

/**
 * A reservation is taken for lost this long after it was made: the provider's own timeout (from the moment it's called,
 * a little after the reservation) plus a margin, so a live stream is never settled as lost (plan 305, Codex #5).
 */
export const LOST_AFTER_MS = RELAY_DEADLINE_MS + 60_000;

/** a request refused only for what's in flight asks again after this */
export const BUSY_RETRY_MS = 5_000;

/**
 * Why a request didn't fit (revision 10, after review): it couldn't fit even an empty period (`too_large`: the app says
 * the text is too long, and it is); the period's settled spend leaves no room for it (`ai_guard`, until the period ends:
 * review 2026-11-28, Fable #6, near the guard a normal request was told it was too long); or it would fit once the
 * account's requests in flight settle (`ai_busy`, shortly).
 */
async function guardRefusal(db: D1Database, r: Reservation): Promise<Refusal> {
  const row = await db
    .prepare(`SELECT COALESCE((SELECT settled_micros FROM ai_spend WHERE account_id = ?1 AND period = ?2), 0) AS settled, ${LIFTED} AS lifted`)
    .bind(r.accountId, r.period)
    .first<{ settled: number; lifted: number }>();
  const settled = row?.settled ?? 0;
  const ceiling = r.guardMicros + (row?.lifted ?? 0);
  if (r.micros > ceiling) return new Refusal("too_large", 400);
  if (settled >= ceiling || settled + r.micros > ceiling) return new Refusal("ai_guard", 429, r.periodEnd);
  return new Refusal("ai_busy", 429, r.now + BUSY_RETRY_MS);
}

const KEY = "account_id = ?1 AND period = ?2 AND request_id = ?3 AND attempt = ?4";
const keyArgs = (s: Slot) => [s.accountId, s.period, s.requestId, s.attempt] as const;

/**
 * Plan 305: how a request ended, for the totals. `ok` usage verified; `no_usage` answered without it (charged its maximum);
 * `provider_error` the provider's own error (not billed); `failed` unreachable or its answer dropped (its maximum);
 * `stopped` the app went away mid-answer; `lost` settled by the sweep; `refused` the guard said no (never a call).
 */
export type Outcome = "ok" | "no_usage" | "provider_error" | "failed" | "stopped" | "lost" | "refused";

export interface Settlement {
  /** what it's charged: its verified cost, or null for its reserved maximum */
  micros: number | null;
  /** the tokens the provider reported, only as reported: never an estimate */
  usage: TokenUsage | null;
  outcome: Outcome;
  /** from dispatch to the provider's response headers; null when it never answered */
  firstByteMs: number | null;
}

/** Settles an attempt once; its numbers go into the totals by the ledger's trigger (migration 0004), in this statement. */
export async function settle(db: D1Database, slot: Slot, s: Settlement, now: number): Promise<void> {
  const u = s.usage;
  await db
    .prepare(
      `UPDATE ai_ledger SET settled_micros = settled_micros + COALESCE(?5, reserved_micros), reserved_micros = 0, state = 'settled', settled_at = ?6,
         outcome = ?7, input_tokens = ?8, output_tokens = ?9, cache_read_tokens = ?10, cache_write_tokens = ?11, first_byte_ms = ?12
       WHERE ${KEY} AND state IN ('reserved', 'dispatched')`,
    )
    .bind(...keyArgs(slot), s.micros, now, s.outcome, u ? whole(u.input) : null, u ? whole(u.output) : null, u ? whole(u.cacheRead) : null, u ? whole(u.cacheWrite) : null, s.firstByteMs === null ? null : whole(s.firstByteMs))
    .run();
}

/**
 * Gives a reservation back without a call having been made (the app went away before it was sent, Codex review #5):
 * nothing charged, nothing counted, and a retry of the same request may go.
 */
export async function release(db: D1Database, slot: Slot, now: number): Promise<void> {
  await db
    .prepare(`UPDATE ai_ledger SET reserved_micros = 0, state = 'released', settled_at = ?5 WHERE ${KEY} AND state IN ('reserved', 'dispatched')`)
    .bind(...keyArgs(slot), now)
    .run();
}

/** a count as stored: a whole, non-negative number below 2^53 */
const whole = (n: number) => (Number.isFinite(n) && n > 0 ? Math.min(Math.round(n), Number.MAX_SAFE_INTEGER) : 0);

/** The UTC month a moment falls in, as the totals key it. */
export const monthOf = (ms: number) => new Date(ms).toISOString().slice(0, 7);

/**
 * Plan 305: the guard's final refusal, counted in the totals (not a call, so never in cost per call). Runs after the
 * refusal has been answered (waitUntil); a failure only loses the count.
 */
export async function countRefusal(db: D1Database, r: { accountId: string; feature: string; upstream: string; model: string; now: number }): Promise<void> {
  await db
    .prepare("INSERT INTO ai_usage_add VALUES (?1, ?2, ?3, ?4, ?5, 'refused', 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0)")
    .bind(r.accountId, monthOf(r.now), r.feature, r.upstream, r.model)
    .run();
}

/**
 * Revision 11: reservations older than the request deadline, left by a Worker that never settled them, settle at their
 * maximum (`reserved` ones, from before reservations were written as dispatched, are released). It runs after each
 * request's answer has started (waitUntil) and, before refusing one, inline (`reserve`): never on the way to the
 * provider, and never relied on waitUntil alone. Returns how many rows it settled.
 */
export async function sweep(db: D1Database, accountId: string, now: number): Promise<number> {
  const cut = now - LOST_AFTER_MS;
  const results = await db.batch([
    db
      .prepare("UPDATE ai_ledger SET settled_micros = settled_micros + reserved_micros, reserved_micros = 0, state = 'settled', settled_at = ?3, outcome = 'lost' WHERE account_id = ?1 AND state = 'dispatched' AND created_at < ?2 RETURNING 1")
      .bind(accountId, cut, now),
    db
      .prepare("UPDATE ai_ledger SET reserved_micros = 0, state = CASE WHEN settled_micros > 0 THEN 'settled' ELSE 'released' END, settled_at = ?3 WHERE account_id = ?1 AND state = 'reserved' AND created_at < ?2 RETURNING 1")
      .bind(accountId, cut, now),
    // plan 305: finished rows go a day after they finished (Codex review #3: not after they began, or a lost attempt
    // settled just above would go at once and its retry be sent again); their cost stays in ai_spend and the totals.
    // plan 554: bound `created_at < ?2` so SQLite seeks `ai_ledger_open(account_id, state, created_at)` instead of
    // scanning the last day's finished rows (rows normally settle at or after `created_at`; under backward clock skew
    // deletion eligibility shifts by the skew to `created_at + LEDGER_KEEP_MS`, never deleting early)
    db
      .prepare("DELETE FROM ai_ledger WHERE account_id = ?1 AND state IN ('settled', 'released') AND created_at < ?2 AND COALESCE(settled_at, created_at) < ?2")
      .bind(accountId, now - LEDGER_KEEP_MS),
  ]);
  // the ledger's own rows (D1's change count would include the spend counter's, written by triggers)
  return results.reduce((n, r) => n + r.results.length, 0);
}
