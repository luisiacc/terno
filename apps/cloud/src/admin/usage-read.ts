/**
 * Plan 305: what the usage pages show, read from the totals (migration 0004), never from the ledger, which keeps a day.
 * Every query reads by a key or an index: one month's rows, one account's, or the small all-users table.
 */
import { AI_GUARD_MICROS } from "@terno/cloud-protocol";
import type { SubscriptionRow } from "../billing";
import { choosePro, type ProPolicy } from "../eligibility";
import { budgetOf } from "../pro";
import { monthOf } from "../relay/ledger";
import { ACCOUNT_LABEL_SQL } from "./read";

/** The counters every totals row has. */
export interface Counters {
  requests: number;
  refused: number;
  metered: number;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  cost_micros: number;
  duration_ms: number;
  first_byte_ms: number;
  timed: number;
}

const COUNTERS = ["requests", "refused", "metered", "input_tokens", "output_tokens", "cache_read_tokens", "cache_write_tokens", "cost_micros", "duration_ms", "first_byte_ms", "timed"] as const;
/** each counter summed, under its own name */
const SUMS = COUNTERS.map((k) => `COALESCE(SUM(${k}), 0) AS ${k}`).join(", ");
/** with the calls that failed, on the provider's side or ours (tables keyed by outcome) */
const SUMS_ERRORS = `${SUMS}, COALESCE(SUM(CASE WHEN outcome IN ('provider_error', 'failed') THEN requests ELSE 0 END), 0) AS errors`;

export const ZERO: Counters = Object.fromEntries(COUNTERS.map((k) => [k, 0])) as unknown as Counters;

/** Pro's list price a month, before fees and tax: what each user's cost is set against (plan 85). */
export const PRO_PRICE_MICROS = 11_990_000;
/** Plan 307: billed yearly, what a month of it is (plan 459: $94.99 / 12) */
export const PRO_YEARLY_MONTH_MICROS = Math.round(94_990_000 / 12);

/** What a paying user's month brings, by how their latest Creem subscription is billed (plan 459: about $7.92 a month yearly). */
export const monthPrice = (interval: string | null | undefined): number => (interval === "year" ? PRO_YEARLY_MONTH_MICROS : PRO_PRICE_MICROS);
/** D1's limit on one database's size */
export const D1_MAX_BYTES = 10 * 1024 ** 3;
/** an account is near the guard from this share of its period's ceiling */
export const NEAR_GUARD = 0.8;
/** the grouped table's length */
export const TOP = 200;

export type Grouping = "user" | "feature" | "model";
export const GROUPINGS: readonly Grouping[] = ["user", "feature", "model"];

/** `YYYY-MM`, a real month, else null */
export function parseMonth(raw: string | null): string | null {
  return raw && /^\d{4}-(0[1-9]|1[0-2])$/.test(raw) ? raw : null;
}

/** the month `n` months after (or before) `month` */
export function addMonths(month: string, n: number): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return monthOf(Date.UTC(y, m - 1 + n, 1));
}

/** the twelve months ending at `month`, oldest first */
export const twelveMonths = (month: string): string[] => Array.from({ length: 12 }, (_, i) => addMonths(month, i - 11));

const counters = (row: unknown): Counters => ({ ...ZERO, ...(row as Partial<Counters> | undefined) });

export interface UserRow extends Counters {
  account_id: string;
  email: string | null;
  /** all months' cost and calls */
  all_cost: number;
  all_requests: number;
  /** whether any of its Pro came from a purchase (else it was given: no revenue) */
  paid: number;
  /** plan 307: how its latest purchase is billed ('month', 'year', or null when unknown) */
  interval: string | null;
}

export interface GroupRow extends Counters {
  errors: number;
  feature?: string;
  upstream?: string;
  model?: string;
}

export interface NearGuard {
  account_id: string;
  email: string;
  spent: number;
  ceiling: number;
  end: number;
}

export interface UsageOverview {
  month: string;
  now: string;
  totals: Counters & { errors: number };
  allTime: Counters;
  /** the twelve months to `month`: their totals and how many users had AI */
  trend: (Counters & { month: string; users: number })[];
  users: number;
  byModel: GroupRow[];
  rows: UserRow[] | GroupRow[];
  /** more users than the table shows */
  more: boolean;
  near: NearGuard[];
  dbBytes: number | null;
}

export async function usageOverview(db: D1Database, month: string, by: Grouping, now: number, policy: ProPolicy): Promise<UsageOverview> {
  const months = twelveMonths(month);
  const first = months[0]!;
  const grouped =
    by === "user"
      ? db
          .prepare(
            `SELECT u.*, ${ACCOUNT_LABEL_SQL} AS email,
                    (SELECT SUM(cost_micros) FROM ai_usage_users x WHERE x.account_id = u.account_id) AS all_cost,
                    (SELECT SUM(requests) FROM ai_usage_users x WHERE x.account_id = u.account_id) AS all_requests,
                    EXISTS (SELECT 1 FROM subscriptions s WHERE s.account_id = u.account_id AND s.source != 'grant') AS paid,
                    (SELECT s.interval FROM subscriptions s WHERE s.account_id = u.account_id AND s.source != 'grant' ORDER BY s.revoked IS NULL DESC, s.period_end DESC LIMIT 1) AS interval
             FROM ai_usage_users u LEFT JOIN accounts a ON a.id = u.account_id
             WHERE u.month = ?1 ORDER BY u.cost_micros DESC LIMIT ${TOP + 1}`,
          )
          .bind(month)
      : by === "feature"
        ? db.prepare(`SELECT feature, ${SUMS_ERRORS} FROM ai_usage_totals WHERE month = ?1 GROUP BY feature ORDER BY cost_micros DESC`).bind(month)
        : db.prepare(`SELECT upstream, model, ${SUMS_ERRORS} FROM ai_usage_totals WHERE month = ?1 GROUP BY upstream, model ORDER BY cost_micros DESC`).bind(month);
  const [totals, allTime, trend, users, byModel, rows, near] = await db.batch([
    db.prepare(`SELECT ${SUMS_ERRORS} FROM ai_usage_totals WHERE month = ?`).bind(month),
    db.prepare(`SELECT ${SUMS} FROM ai_usage_totals`),
    db.prepare(`SELECT month, ${SUMS} FROM ai_usage_totals WHERE month BETWEEN ?1 AND ?2 GROUP BY month`).bind(first, month),
    // counted as each user's month first appears (migration 0004), so twelve rows, never every user's
    db.prepare("SELECT month, users FROM ai_usage_months WHERE month BETWEEN ?1 AND ?2").bind(first, month),
    db.prepare(`SELECT upstream, model, ${SUMS} FROM ai_usage_totals WHERE month = ?1 GROUP BY upstream, model ORDER BY cost_micros DESC`).bind(month),
    grouped,
    // candidates near the guard in any period; which period is current is decided below, by the one rule
    db
      .prepare(
        `SELECT s.account_id, s.period, s.settled_micros + s.in_flight_micros AS spent, ${ACCOUNT_LABEL_SQL} AS email,
                (SELECT COALESCE(SUM(micros), 0) FROM ai_guard_lifts l WHERE l.account_id = s.account_id AND l.period = s.period) AS lifted
         FROM ai_spend s JOIN accounts a ON a.id = s.account_id
         WHERE s.settled_micros + s.in_flight_micros >= ?1`,
      )
      // plan 308: from the lowest tier's limit, so a tier with a smaller one is never missed
      .bind(Math.floor(Math.min(AI_GUARD_MICROS, ...((await db.prepare("SELECT guard_micros FROM plan_tiers").all<{ guard_micros: number }>()).results.map((t) => t.guard_micros))) * NEAR_GUARD)),
  ]);
  const perMonth = new Map((trend!.results as (Counters & { month: string })[]).map((r) => [r.month, r]));
  const usersPerMonth = new Map((users!.results as { month: string; users: number }[]).map((r) => [r.month, r.users]));
  const list = rows!.results as (UserRow & GroupRow)[];
  return {
    month,
    now: monthOf(now),
    totals: { errors: 0, ...counters(totals!.results[0]) },
    allTime: counters(allTime!.results[0]),
    trend: months.map((m) => ({ ...counters(perMonth.get(m)), month: m, users: usersPerMonth.get(m) ?? 0 })),
    users: usersPerMonth.get(month) ?? 0,
    byModel: byModel!.results as GroupRow[],
    rows: by === "user" ? list.slice(0, TOP) : list,
    more: by === "user" && list.length > TOP,
    near: await currentNear(db, near!.results as { account_id: string; period: string; spent: number; email: string; lifted: number }[], now, policy),
    dbBytes: typeof totals!.meta.size_after === "number" ? totals!.meta.size_after : null,
  };
}

/** Of the candidates, those whose row is their current period's, near its ceiling (the tier's limit plus what was lifted). */
async function currentNear(db: D1Database, rows: { account_id: string; period: string; spent: number; email: string; lifted: number }[], now: number, policy: ProPolicy): Promise<NearGuard[]> {
  if (!rows.length) return [];
  const ids = [...new Set(rows.map((r) => r.account_id))];
  const subs: SubscriptionRow[] = [];
  // D1 binds at most 100 values a statement
  for (let i = 0; i < ids.length; i += 90) {
    const part = ids.slice(i, i + 90);
    subs.push(...(await db.prepare(`SELECT * FROM subscriptions WHERE account_id IN (${part.map(() => "?").join(",")})`).bind(...part).all<SubscriptionRow>()).results);
  }
  // plan 308: each tier's own limit
  const guards = new Map((await db.prepare("SELECT id, guard_micros FROM plan_tiers").all<{ id: string; guard_micros: number }>()).results.map((t) => [t.id, t.guard_micros]));
  const out: NearGuard[] = [];
  for (const r of rows) {
    const pro = choosePro(
      subs.filter((s) => s.account_id === r.account_id),
      now,
      policy,
    );
    if (!pro) continue;
    const budget = budgetOf({ sub: pro.row, elig: pro.elig }, now);
    const ceiling = (guards.get(pro.row.tier ?? "pro") ?? AI_GUARD_MICROS) + r.lifted;
    if (budget.period === r.period && r.spent >= ceiling * NEAR_GUARD) out.push({ account_id: r.account_id, email: r.email, spent: r.spent, ceiling, end: budget.end });
  }
  return out.sort((a, b) => b.spent / b.ceiling - a.spent / a.ceiling);
}

export interface AccountUsage {
  allTime: Counters;
  /** every month it has, oldest first */
  months: (Counters & { month: string })[];
  month: string;
  totals: Counters;
  byFeature: GroupRow[];
  byModel: GroupRow[];
  byOutcome: (Counters & { outcome: string })[];
}

/** One account's totals: all by its key. */
export async function accountUsage(db: D1Database, accountId: string, month: string): Promise<AccountUsage> {
  const [months, byFeature, byModel, byOutcome] = await db.batch([
    db.prepare("SELECT * FROM ai_usage_users WHERE account_id = ? ORDER BY month").bind(accountId),
    db.prepare(`SELECT feature, ${SUMS_ERRORS} FROM ai_usage WHERE account_id = ?1 AND month = ?2 GROUP BY feature ORDER BY cost_micros DESC`).bind(accountId, month),
    db.prepare(`SELECT upstream, model, ${SUMS_ERRORS} FROM ai_usage WHERE account_id = ?1 AND month = ?2 GROUP BY upstream, model ORDER BY cost_micros DESC`).bind(accountId, month),
    db.prepare(`SELECT outcome, ${SUMS} FROM ai_usage WHERE account_id = ?1 AND month = ?2 GROUP BY outcome ORDER BY SUM(requests) + SUM(refused) DESC`).bind(accountId, month),
  ]);
  const all = (months!.results as (Counters & { month: string })[]).map((r) => ({ ...counters(r), month: r.month }));
  const allTime = all.reduce<Counters>((sum, r) => Object.fromEntries(COUNTERS.map((k) => [k, sum[k] + r[k]])) as unknown as Counters, { ...ZERO });
  return {
    allTime,
    months: all,
    month,
    totals: all.find((r) => r.month === month) ?? { ...ZERO },
    byFeature: byFeature!.results as GroupRow[],
    byModel: byModel!.results as GroupRow[],
    byOutcome: byOutcome!.results as (Counters & { outcome: string })[],
  };
}

// The figures the pages derive, each with its own denominator (refusals never count as calls)

/** cache reads as a share of all input, over the calls whose usage was reported */
export const cacheRate = (c: Counters): number | null => {
  const input = c.input_tokens + c.cache_read_tokens + c.cache_write_tokens;
  return input > 0 ? c.cache_read_tokens / input : null;
};
export const perCall = (c: Counters): number | null => (c.requests > 0 ? c.cost_micros / c.requests : null);
export const avgDuration = (c: Counters): number | null => (c.timed > 0 ? c.duration_ms / c.timed : null);
export const avgFirstByte = (c: Counters): number | null => (c.timed > 0 ? c.first_byte_ms / c.timed : null);
