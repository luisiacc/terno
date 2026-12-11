/**
 * Plan 301: what the admin pages show, read from D1 only. A page never asks Creem: "Read again from Creem" does.
 */
import { AI_GUARD_MICROS } from "@terno/cloud-protocol";
import { BILLING_SQL, type ClaimRow, type SubscriptionRow } from "../billing";
import { choosePro, eligibility, factsOf, type Eligibility, type ProPolicy } from "../eligibility";
import { guardFor } from "../apple/state";
import { budgetOf } from "../pro";
import { monthOf } from "../relay/ledger";

export interface AccountRow {
  id: string;
  email: string;
  created_at: number;
  /** plan 344: made by a purchase's start (no code), its address claimed and not proven until a code adopts it */
  started_by?: string | null;
  claimed_email?: string | null;
  adopted_at?: number | null;
}

/** Plan 344: an account no code has proven yet (its `email` is only a stand-in) */
export const unproven = (a: Pick<AccountRow, "started_by" | "adopted_at">) => !!a.started_by && !a.adopted_at;
/** an account as text: its proven address, or "Not proven:" and the address its purchase claimed */
export const accountLabel = (a: AccountRow) => (unproven(a) ? `Not proven: ${a.claimed_email ?? a.id}` : a.email);
/** the same, in SQL over `accounts a`, for the usage pages' joins */
export const ACCOUNT_LABEL_SQL = "CASE WHEN a.started_by IS NOT NULL AND a.adopted_at IS NULL THEN 'Not proven: ' || coalesce(a.claimed_email, a.id) ELSE a.email END";

export interface LogEntry {
  id: number;
  at: number;
  action: string;
  account_id: string | null;
  subject: string | null;
  reason: string;
  detail: string | null;
}

export interface SessionRow {
  token_hash: string;
  install_id: string;
  created_at: number;
  used_at: number;
  expires_at: number;
  revoked_at: number | null;
}

export interface FullClaim extends ClaimRow {
  customer_id: string | null;
  paid_at: number | null;
  redeemed_at: number | null;
}

export interface Overview {
  accounts: number;
  proNow: number;
  waiting: number;
  spentThisMonth: number;
  unredeemed: (FullClaim & { install_created: number })[];
  recent: (AccountRow & { pro: Eligibility | null; periodEnd: number | null })[];
}

export async function overview(db: D1Database, now: number, policy: ProPolicy): Promise<Overview> {
  const [accounts, pro, waiting, spent, unredeemed, recent] = await db.batch([
    db.prepare("SELECT COUNT(*) AS n FROM accounts"),
    db.prepare("SELECT COUNT(DISTINCT account_id) AS n FROM subscriptions WHERE account_id IS NOT NULL AND eligible_until > ?").bind(now),
    db.prepare("SELECT COUNT(*) AS n FROM claims WHERE status = 'paid' AND expires_at > ?").bind(now),
    // plan 305: the month's totals, not the ledger (which keeps a day)
    db.prepare("SELECT COALESCE(SUM(cost_micros), 0) AS n FROM ai_usage_totals WHERE month = ?").bind(monthOf(now)),
    db.prepare("SELECT c.*, i.created_at AS install_created FROM claims c JOIN installs i ON i.id = c.install_id WHERE c.status = 'paid' ORDER BY c.paid_at DESC LIMIT 50"),
    db.prepare("SELECT * FROM accounts ORDER BY created_at DESC LIMIT 50"),
  ]);
  const people = (recent?.results ?? []) as AccountRow[];
  // each one's Pro by the one rule, from its stored rows
  const subs = people.length
    ? ((await db.prepare(`SELECT * FROM subscriptions WHERE account_id IN (${people.map(() => "?").join(",")})`).bind(...people.map((p) => p.id)).all<SubscriptionRow>()).results)
    : [];
  const n = (r: D1Result | undefined) => (r?.results[0] as { n: number } | undefined)?.n ?? 0;
  return {
    accounts: n(accounts),
    proNow: n(pro),
    waiting: n(waiting),
    spentThisMonth: n(spent),
    unredeemed: (unredeemed?.results ?? []) as Overview["unredeemed"],
    recent: people.map((p) => {
      const pro = choosePro(
        subs.filter((s) => s.account_id === p.id),
        now,
        policy,
      );
      return { ...p, pro: pro?.elig ?? null, periodEnd: pro?.row.period_end ?? null };
    }),
  };
}

/** What a search finds: an id goes straight to its page; an address or the start of one lists accounts. */
export type Found = { go: string } | { accounts: AccountRow[] };

export async function search(db: D1Database, raw: string): Promise<Found> {
  const q = raw.trim().slice(0, 320);
  if (!q) return { accounts: [] };
  const one = async (sql: string) => db.prepare(sql).bind(q).first<Record<string, string>>();
  const account = await one("SELECT id FROM accounts WHERE id = ?");
  if (account) return { go: `account:${account.id}` };
  const claim = await one("SELECT id FROM claims WHERE id = ? OR checkout_id = ?1");
  if (claim) return { go: `claim:${claim.id}` };
  // a customer with a purchase nobody redeemed: that purchase (Creem's dashboard finds customers by the payer's email)
  const unredeemed = await one("SELECT id FROM claims WHERE customer_id = ? AND account_id IS NULL ORDER BY paid_at DESC LIMIT 1");
  if (unredeemed) return { go: `claim:${unredeemed.id}` };
  // plan 372: an App Store subscription by its original transaction id (App Store Connect's and Apple's receipts show it)
  const sub = await one("SELECT account_id, claim_id FROM subscriptions WHERE id = ? OR customer_id = ?1 OR apple_original_tx = ?1 ORDER BY account_id IS NULL LIMIT 1");
  if (sub?.account_id) return { go: `account:${sub.account_id}` };
  if (sub?.claim_id) return { go: `claim:${sub.claim_id}` };
  // an address: exactly (its page), then by its start (LIKE's wildcards in it taken literally)
  // plan 344 (Codex critique #12): a proven address goes to its page only when no purchase claims it unproven too
  const exact = await db.prepare("SELECT id FROM accounts WHERE email = ?").bind(q.toLowerCase()).first<{ id: string }>();
  const claimed = await db.prepare("SELECT 1 FROM accounts WHERE claimed_email = ? AND started_by IS NOT NULL AND adopted_at IS NULL LIMIT 1").bind(q.toLowerCase()).first();
  if (exact && !claimed) return { go: `account:${exact.id}` };
  const like = `${q.toLowerCase().replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
  const found = await db
    .prepare("SELECT * FROM accounts WHERE email = ?1 OR email LIKE ?2 ESCAPE '\\' OR (claimed_email LIKE ?2 ESCAPE '\\' AND started_by IS NOT NULL AND adopted_at IS NULL) ORDER BY coalesce(claimed_email, email) LIMIT 50")
    .bind(q.toLowerCase(), like)
    .all<AccountRow>();
  return { accounts: found.results };
}

export interface SubscriptionView extends SubscriptionRow {
  elig: Eligibility | null;
}

export interface AccountView {
  account: AccountRow;
  subscriptions: SubscriptionView[];
  /** the row making it Pro now, by the one rule, from what's stored */
  pro: { row: SubscriptionRow; elig: Eligibility } | null;
  budget: { period: string; end: number; spent: number; inFlight: number; lifted: number; ceiling: number } | null;
  claims: FullClaim[];
  sessions: SessionRow[];
  log: LogEntry[];
}

export async function accountView(db: D1Database, id: string, now: number, policy: ProPolicy): Promise<AccountView | null> {
  const account = await db.prepare("SELECT * FROM accounts WHERE id = ?").bind(id).first<AccountRow>();
  if (!account) return null;
  const [subs, claims, sessions, log] = await db.batch([
    db.prepare("SELECT * FROM subscriptions WHERE account_id = ? ORDER BY period_end DESC").bind(id),
    db.prepare("SELECT * FROM claims WHERE account_id = ? ORDER BY created_at DESC").bind(id),
    db.prepare("SELECT token_hash, install_id, created_at, used_at, expires_at, revoked_at FROM sessions WHERE account_id = ? ORDER BY used_at DESC LIMIT 50").bind(id),
    db.prepare("SELECT * FROM admin_actions WHERE account_id = ? ORDER BY id DESC LIMIT 50").bind(id),
  ]);
  const rows = (subs?.results ?? []) as SubscriptionRow[];
  const pro = choosePro(rows, now, policy);
  let budget: AccountView["budget"] = null;
  if (pro) {
    const { period, end } = budgetOf({ sub: pro.row, elig: pro.elig }, now);
    // plan 305: the period's counter (it keeps what was spent when the ledger's rows go), not a sum of the ledger
    const row = await db
      .prepare(
        `SELECT COALESCE((SELECT settled_micros FROM ai_spend WHERE account_id = ?1 AND period = ?2), 0) AS spent,
                COALESCE((SELECT in_flight_micros FROM ai_spend WHERE account_id = ?1 AND period = ?2), 0) AS inFlight,
                (SELECT COALESCE(SUM(micros), 0) FROM ai_guard_lifts WHERE account_id = ?1 AND period = ?2) AS lifted,
                COALESCE((SELECT guard_micros FROM plan_tiers WHERE id = ?3), ?4) AS guard`,
      )
      // plan 308: the tier's own limit (a grant, or no row: the default)
      .bind(id, period, pro.row.tier ?? "pro", AI_GUARD_MICROS)
      .first<{ spent: number; inFlight: number; lifted: number; guard: number }>();
    const s = row ?? { spent: 0, inFlight: 0, lifted: 0, guard: AI_GUARD_MICROS };
    // plan 372: an App Store Sandbox purchase's $1
    budget = { period, end, spent: s.spent, inFlight: s.inFlight, lifted: s.lifted, ceiling: guardFor(pro.row, s.guard) + s.lifted };
  }
  return {
    account,
    subscriptions: rows.map((row) => ({ ...row, elig: eligibility(factsOf(row)) })),
    pro,
    budget,
    claims: (claims?.results ?? []) as FullClaim[],
    sessions: (sessions?.results ?? []) as SessionRow[],
    log: (log?.results ?? []) as LogEntry[],
  };
}

export interface ClaimView {
  claim: FullClaim;
  subscription: SubscriptionRow | null;
  account: AccountRow | null;
  log: LogEntry[];
}

export async function claimView(db: D1Database, id: string): Promise<ClaimView | null> {
  const claim = await db.prepare("SELECT * FROM claims WHERE id = ?").bind(id).first<FullClaim>();
  if (!claim) return null;
  const [sub, account, log] = await db.batch([
    db.prepare("SELECT * FROM subscriptions WHERE id = ?").bind(claim.subscription_id),
    db.prepare("SELECT * FROM accounts WHERE id = ?").bind(claim.account_id),
    db.prepare("SELECT * FROM admin_actions WHERE subject = ? ORDER BY id DESC LIMIT 50").bind(id),
  ]);
  return {
    claim,
    subscription: (sub?.results[0] as SubscriptionRow | undefined) ?? null,
    account: (account?.results[0] as AccountRow | undefined) ?? null,
    log: (log?.results ?? []) as LogEntry[],
  };
}

export const LOG_PAGE = 100;

export async function logPage(db: D1Database, before: number | null): Promise<(LogEntry & { email: string | null })[]> {
  const rows = await db
    .prepare(`SELECT l.*, ${ACCOUNT_LABEL_SQL} AS email FROM admin_actions l LEFT JOIN accounts a ON a.id = l.account_id WHERE ?1 IS NULL OR l.id < ?1 ORDER BY l.id DESC LIMIT ${LOG_PAGE}`)
    .bind(before)
    .all<LogEntry & { email: string | null }>();
  return rows.results;
}

export async function logEntry(db: D1Database, id: number): Promise<LogEntry | null> {
  return db.prepare("SELECT * FROM admin_actions WHERE id = ?").bind(id).first<LogEntry>();
}

/** Plan 349: a subscription the "Needs a look" lists show, with its account's label and its purchase's window */
export interface LookSubscription extends SubscriptionRow {
  label: string | null;
  claim_id: string | null;
  claim_status: string | null;
  claim_expires: number | null;
}

/** Plan 349: a group billed more than once (by Creem's status, refunded or not): by account, by Creem customer, or by one address across accounts */
export interface Twice {
  kind: "account" | "customer" | "address";
  key: string;
  /** an account's label (its address, or "Not proven: …") */
  label: string | null;
  n: number;
}

export interface NeedsLook {
  /** Creem was still billing it when last read, but it gives no Pro (refunded, disputed or ended here), whatever else the account has */
  chargedNoPro: LookSubscription[];
  /** giving Pro by Creem's status as last read (a renewal nobody asked about leaves its stored eligibility behind), held by nobody, with no purchase within its 30 days (the app won't start it) */
  nobodyHas: LookSubscription[];
  twice: Twice[];
  /** an unproven account with Pro that no code can adopt: no address claimed, the address taken, or another first */
  cantRestore: (AccountRow & { why: "none" | "taken" | "shadowed" })[];
  /** when Creem's last event was processed (failed deliveries are in Creem's dashboard) */
  lastEvent: number | null;
}

const LOOK_LIMIT = 50;
/** the columns a listed subscription carries */
const LOOK_SELECT = `s.*, ${ACCOUNT_LABEL_SQL} AS label, k.id AS claim_id, k.status AS claim_status, k.expires_at AS claim_expires
  FROM subscriptions s LEFT JOIN accounts a ON a.id = s.account_id LEFT JOIN claims k ON k.id = s.claim_id`;
/** an unproven account (over `x`) */
const UNPROVEN = (x: string) => `${x}.started_by IS NOT NULL AND ${x}.adopted_at IS NULL`;
/** what a code would prove for an account (over `x`): the claimed address of an unproven one, else its own */
const ADDRESS = (x: string) => `CASE WHEN ${UNPROVEN(x)} THEN ${x}.claimed_email ELSE ${x}.email END`;
/** a paid subscription still charging, as last read (over `x`): Creem's, or (plan 372) the App Store's */
const BILLS = (x: string) => `${x}.source IN ('creem', 'apple') AND ${x}.status IN ${BILLING_SQL}`;

/** Plan 349: the overview's "Needs a look": what the stored state shows going wrong, each list bounded. */
export async function needsLook(db: D1Database, now: number): Promise<NeedsLook> {
  const [charged, nobody, twice, cant, last] = await db.batch([
    db
      .prepare(
        `SELECT ${LOOK_SELECT}
         -- plan 372: an App Store refund leaves the subscription renewing (a renewal gives Pro back by itself): only Creem's counts
         WHERE ${BILLS("s")} AND (s.suspended_at IS NOT NULL OR (s.source = 'creem' AND s.revoked IS NOT NULL))
         ORDER BY s.synced_at DESC LIMIT ${LOOK_LIMIT}`,
      ),
    db
      .prepare(
        `SELECT ${LOOK_SELECT}
         WHERE s.source IN ('creem', 'apple') AND s.account_id IS NULL AND s.revoked IS NULL AND s.suspended_at IS NULL AND s.status IN ('active', 'past_due', 'scheduled_cancel')
           AND NOT COALESCE(k.status = 'paid' AND k.expires_at > ?1, 0)
         ORDER BY s.synced_at DESC LIMIT ${LOOK_LIMIT}`,
      )
      .bind(now),
    db.prepare(
      `SELECT * FROM (
         SELECT 'account' AS kind, s.account_id AS key, (SELECT ${ACCOUNT_LABEL_SQL} FROM accounts a WHERE a.id = s.account_id) AS label, COUNT(DISTINCT s.id) AS n FROM subscriptions s
           WHERE ${BILLS("s")} AND s.account_id IS NOT NULL GROUP BY s.account_id HAVING n > 1
         UNION ALL
         SELECT 'customer', s.customer_id, NULL, COUNT(DISTINCT s.id) FROM subscriptions s
           WHERE ${BILLS("s")} AND s.customer_id IS NOT NULL GROUP BY s.customer_id HAVING COUNT(DISTINCT s.id) > 1
         UNION ALL
         SELECT 'address', ${ADDRESS("a")}, NULL, COUNT(DISTINCT s.id) FROM subscriptions s JOIN accounts a ON a.id = s.account_id
           WHERE ${BILLS("s")} AND ${ADDRESS("a")} IS NOT NULL
           GROUP BY ${ADDRESS("a")} HAVING COUNT(DISTINCT s.id) > 1 AND COUNT(DISTINCT a.id) > 1
       ) LIMIT ${LOOK_LIMIT}`,
    ),
    db
      .prepare(
        `SELECT a.*, CASE WHEN a.claimed_email IS NULL THEN 'none' WHEN EXISTS (SELECT 1 FROM accounts p WHERE p.email = a.claimed_email) THEN 'taken' ELSE 'shadowed' END AS why
         FROM accounts a
         WHERE ${UNPROVEN("a")} AND EXISTS (SELECT 1 FROM subscriptions s WHERE s.account_id = a.id AND s.eligible_until > ?1)
           AND (a.claimed_email IS NULL
             OR EXISTS (SELECT 1 FROM accounts p WHERE p.email = a.claimed_email)
             -- a code adopts one with Pro first, then the oldest (codes.ts ADOPTION_ORDER): another with Pro, older, goes first
             OR EXISTS (SELECT 1 FROM accounts o WHERE o.claimed_email = a.claimed_email AND ${UNPROVEN("o")} AND o.id != a.id
                  AND EXISTS (SELECT 1 FROM subscriptions s WHERE s.account_id = o.id AND s.eligible_until > ?1)
                  AND (o.created_at < a.created_at OR (o.created_at = a.created_at AND o.id < a.id))))
         ORDER BY a.created_at DESC LIMIT ${LOOK_LIMIT}`,
      )
      .bind(now),
    db.prepare("SELECT MAX(received_at) AS at FROM webhook_events"),
  ]);
  return {
    chargedNoPro: (charged?.results ?? []) as LookSubscription[],
    nobodyHas: (nobody?.results ?? []) as LookSubscription[],
    twice: (twice?.results ?? []) as Twice[],
    cantRestore: (cant?.results ?? []) as NeedsLook["cantRestore"],
    lastEvent: ((last?.results[0] as { at: number | null } | undefined)?.at ?? null),
  };
}
