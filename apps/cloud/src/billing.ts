import { CLAIM_REDEEM_MS, type ProInterval } from "@terno/cloud-protocol";
import { catalogOf, catalogRead, productOf } from "./catalog";
import { z } from "zod";
import { creemModeOk, webhookSecretOf } from "./config";
import type { Ctx } from "./context";
import { CreemError, revocationOf, type CreemSubscription } from "./creem";
import { hmacHex, sameText } from "./crypto";
import { eligibility } from "./eligibility";
import { json, readCapped, Refusal } from "./http";

/**
 * Revisions 1 and 2: payment and subscription state come from Creem's API, never from the browser or a webhook's own
 * body. Everything here returns statements, so a webhook can mark its event in the same batch as what it changed.
 */

export interface ClaimRow {
  id: string;
  install_id: string;
  secret_hash: string;
  checkout_id: string | null;
  checkout_url: string | null;
  status: "pending" | "paid" | "redeemed" | "void";
  subscription_id: string | null;
  account_id: string | null;
  created_at: number;
  expires_at: number;
  checked_at: number | null;
  /** plan 307: what its checkout sells; null before plan 307 (monthly) */
  interval: string | null;
  /** plan 308: its tier and the exact product its checkout sells (null before plan 308: Pro, the environment's product) */
  tier?: string | null;
  product?: string | null;
}

export interface SubscriptionRow {
  id: string;
  /** the claim whose purchase made it (null: a grant, or one reconciled before its claim was known) */
  claim_id?: string | null;
  account_id: string | null;
  customer_id: string | null;
  status: string;
  period_start: number | null;
  period_end: number | null;
  eligible_until: number;
  revoked: string | null;
  synced_at: number;
  /** Creem's updated_at as last stored (0 for a grant) */
  creem_updated_at: number;
  /** plan 301: 'creem' or 'grant'; plan 372: 'apple' */
  source: string;
  /** plan 301: the admin's "End Pro now" */
  suspended_at: number | null;
  /** plan 349: Creem's last payment when a refund or dispute ended it (null before plan 349) */
  revoked_tx?: string | null;
  /** plan 307: 'month' or 'year' by its Creem product; null for a grant or a row from before plan 307 */
  interval?: string | null;
  /** plan 308: its tier, by its product (null: a grant, or a row from before plan 308: Pro) */
  tier?: string | null;
  /** plan 372: the App Store subscription it keeps (its originalTransactionId), for `source = 'apple'` */
  apple_original_tx?: string | null;
  /** plan 372: 'production' or 'sandbox', where Apple sold it (null: not Apple's) */
  store_env?: string | null;
  /** plan 372, Astra's review: an App Store row's other facts, as JSON (apple/state.ts `appleFactsOf`) */
  apple_facts?: string | null;
}

/**
 * A claim's product: the one it stored (plan 308), else (a claim from before plan 308) the environment's Pro product for
 * its interval, which is what it was sold as.
 */
export function claimProduct(env: Ctx["env"], claim: Pick<ClaimRow, "interval" | "product">): string | null {
  if (claim.product) return claim.product;
  return claimInterval(claim) === "year" ? env.CREEM_PRODUCT_ID_YEARLY || null : env.CREEM_PRODUCT_ID;
}

/** a claim's interval as stored: one from before plan 307 sold monthly */
export const claimInterval = (claim: Pick<ClaimRow, "interval">): ProInterval => (claim.interval === "year" ? "year" : "month");

/** Creem's state for a subscription, never over a newer one already stored (Creem's updated_at), and never undoing a refund. */
export function writeSubscription(c: Ctx, sub: CreemSubscription, claimId: string | null): D1PreparedStatement[] {
  const periodEnd = sub.current_period_end_date ?? null;
  const until = eligibility({ status: sub.status, periodEnd, revoked: false })?.until ?? 0;
  const revoked = revocationOf(sub);
  const db = c.env.DB;
  return [
    db
      .prepare(
        `INSERT INTO subscriptions (id, claim_id, account_id, customer_id, status, period_start, period_end, creem_updated_at, eligible_until, revoked, synced_at)
         VALUES (?1, ?2, NULL, ?3, ?4, ?5, ?6, ?7, ?8, NULL, ?9)
         ON CONFLICT(id) DO UPDATE SET
           customer_id = excluded.customer_id, status = excluded.status, period_start = excluded.period_start,
           period_end = excluded.period_end, creem_updated_at = excluded.creem_updated_at,
           eligible_until = CASE WHEN subscriptions.revoked IS NULL AND subscriptions.suspended_at IS NULL THEN excluded.eligible_until ELSE 0 END
         WHERE excluded.creem_updated_at > subscriptions.creem_updated_at AND subscriptions.source = 'creem'`,
      )
      .bind(sub.id, claimId, sub.customer, sub.status, sub.current_period_start_date ?? null, periodEnd, sub.updated_at, until, c.now),
    // plan 307: the billing interval its product says, filled in on any read (a product never changes; a row from before
    // plan 307 gets it whatever Creem's updated_at, Codex #7)
    // plan 308: and its tier, by its product (an upgrade moves both)
    // (Codex code review #6: only from a read as new as what's stored, or to fill in one never set: a resync fetched before an
    // upgrade and finished after it never puts the old tier back)
    db
      .prepare(
        `UPDATE subscriptions SET synced_at = ?1, claim_id = COALESCE(claim_id, ?2),
           interval = CASE WHEN interval IS NULL OR ?6 >= creem_updated_at THEN COALESCE(?4, interval) ELSE interval END,
           tier = CASE WHEN tier IS NULL OR ?6 >= creem_updated_at THEN COALESCE(?5, tier) ELSE tier END
         WHERE id = ?3 AND source = 'creem'`,
      )
      .bind(c.now, claimId, sub.id, productOf(catalogRead(c), sub.product)?.interval ?? null, productOf(catalogRead(c), sub.product)?.tierId ?? null, sub.updated_at),
    // a refunded or charged-back payment ends Pro for good, even while Creem still says active (its dispute sample does),
    // and whatever its updated_at: the stale-write guard above doesn't apply to taking the money back
    ...(revoked
      ? [
          // plan 349: and which payment was last then, so Restore asks for a later one
          db.prepare("UPDATE subscriptions SET revoked = COALESCE(revoked, ?1), revoked_tx = ?3, eligible_until = 0 WHERE id = ?2 AND source = 'creem'").bind(revoked, sub.id, sub.last_transaction?.id ?? null),
          // plan 301 review #6: before redemption the purchase is gone with the money, as the refund webhook does
          db.prepare("UPDATE claims SET status = 'void' WHERE subscription_id = ? AND status IN ('pending', 'paid')").bind(sub.id),
        ]
      : []),
  ];
}

/** Ours: a product of Terno's catalog (any tier, either interval, retired ones too: plan 308), in this environment's mode (plan 340: live only in production). */
function ours(c: Ctx, obj: { product: string; mode: string }): boolean {
  return productOf(catalogRead(c), obj.product) !== null && creemModeOk(c.env, obj.mode);
}

/** Creem's current state of a subscription of ours, or null when it isn't one (another product, the other mode). */
export async function fetchSubscription(c: Ctx, id: string): Promise<CreemSubscription | null> {
  await catalogOf(c);
  const sub = await c.creem.getSubscription(id);
  if (sub.id !== id || !ours(c, sub)) {
    c.notes.push("creem_mismatch");
    return null;
  }
  return sub;
}

/**
 * Revision 1: a claim is paid when Creem's checkout (the one this Worker created, by its stored id) is completed for
 * Terno Pro, carries this claim's id as request_id and metadata, and is in this environment's mode; then its subscription is stored.
 */
export async function claimPayment(c: Ctx, claim: ClaimRow): Promise<D1PreparedStatement[]> {
  const db = c.env.DB;
  if (claim.status !== "pending" || !claim.checkout_id) return [];
  // Codex code review #10: never older than a check reserved since (a slow answer doesn't rewind the gate)
  const checked = db.prepare("UPDATE claims SET checked_at = max(coalesce(checked_at, 0), ?1) WHERE id = ?2").bind(c.now, claim.id);
  await catalogOf(c);
  const checkout = await c.creem.getCheckout(claim.checkout_id);
  if (checkout.status === "expired") return [checked, db.prepare("UPDATE claims SET status = 'void' WHERE id = ? AND status = 'pending'").bind(claim.id)];
  // plan 340 (Codex's code review, 4): completed is paid only with the money taken: its order says `paid` (as Creem's
  // completed checkouts do); anything else waits
  if (checkout.status !== "completed" || checkout.order?.status !== "paid") return [checked];
  // plan 307 (Codex #7): for the product this claim sells, so a monthly claim is never settled by a yearly payment
  const proven = checkout.id === claim.checkout_id && ours(c, checkout) && checkout.product === claimProduct(c.env, claim) && checkout.request_id === claim.id && checkout.metadata?.claimId === claim.id;
  if (!proven || !checkout.subscription || !checkout.customer) {
    c.notes.push("creem_mismatch");
    return [checked];
  }
  const sub = await fetchSubscription(c, checkout.subscription);
  if (!sub || sub.customer !== checkout.customer || sub.product !== checkout.product) {
    if (sub) c.notes.push("creem_mismatch");
    return [checked];
  }
  // when Creem took the payment (its order's creation), so the 30-day window runs from the payment; never later than now
  const paidAt = Math.min(checkout.order.created_at, c.now);
  return [
    checked,
    ...writeSubscription(c, sub, claim.id),
    // in the same batch as the subscription it read: money already taken back (a refund or dispute stored earlier, or
    // in this read) voids the claim instead of leaving it paid and unredeemable
    db
      .prepare(
        `UPDATE claims SET
           status = CASE WHEN EXISTS (SELECT 1 FROM subscriptions WHERE id = ?1 AND revoked IS NOT NULL) THEN 'void' ELSE 'paid' END,
           subscription_id = ?1, customer_id = ?2, paid_at = ?3, expires_at = ?4
         WHERE id = ?5 AND status = 'pending'`,
      )
      .bind(sub.id, checkout.customer, paidAt, paidAt + CLAIM_REDEEM_MS, claim.id),
  ];
}

/**
 * Reconciles a claim with Creem now and answers the claim as stored after it. Creem unreachable leaves it as it was; with
 * `strict` (what the app acts on: its status, its redemption) that's a 502 `upstream` rather than the stored "pending"
 * presented as Creem's answer (review 2026-11-28 #2: the app would otherwise open a second checkout for a paid one).
 */
export async function reconcileClaim(c: Ctx, claim: ClaimRow, o: { strict?: boolean } = {}): Promise<ClaimRow> {
  try {
    const statements = await claimPayment(c, claim);
    if (statements.length) await c.env.DB.batch(statements);
    return (await c.env.DB.prepare("SELECT * FROM claims WHERE id = ?").bind(claim.id).first<ClaimRow>()) ?? claim;
  } catch (error) {
    if (!(error instanceof CreemError)) throw error;
    c.notes.push("creem_failed");
    if (o.strict) throw new Refusal("upstream", 502);
    return claim;
  }
}

/** Creem's statuses a subscription doesn't come back from: never asked about again (review 2026-11-28, Fable #3) */
export const FINAL: ReadonlySet<string> = new Set(["canceled", "expired"]);
/** plan 349: the same, as a SQL list */
export const ENDED_SQL = `(${[...FINAL].map((s) => `'${s}'`).join(", ")})`;
/** plan 349: Creem's statuses that charge again: a subscription in one of them is still billing */
export const BILLING_SQL = "('active', 'past_due')";
/** a subscription Creem just failed on is asked again after this, not on every request (per isolate, best effort) */
const RETRY_AFTER_FAILURE_MS = 60_000;
const failedUntil = new Map<string, number>();

/** Whether a row should be read again from Creem: Creem's own, older than `maxAgeMs`, able to change, not just failed. */
export function needsResync(row: SubscriptionRow, now: number, maxAgeMs: number): boolean {
  if (row.source !== "creem" || row.revoked !== null || FINAL.has(row.status)) return false;
  return now - row.synced_at >= maxAgeMs && (failedUntil.get(row.id) ?? 0) <= now;
}

/**
 * Re-reads from Creem the subscriptions that need it (renewals arrive this way without webhooks), in parallel: a slow
 * Creem costs one wait, not one per row. A failure is noted and retried a minute later.
 */
export async function resyncStale(c: Ctx, rows: readonly SubscriptionRow[], maxAgeMs: number): Promise<void> {
  if (failedUntil.size > 1_000) failedUntil.clear();
  await Promise.all(
    rows
      .filter((row) => needsResync(row, c.now, maxAgeMs))
      .map(async (row) => {
        try {
          const sub = await fetchSubscription(c, row.id);
          if (sub) await c.env.DB.batch(writeSubscription(c, sub, null));
          failedUntil.delete(row.id);
        } catch (error) {
          if (!(error instanceof CreemError)) throw error;
          c.notes.push("creem_failed");
          failedUntil.set(row.id, Date.now() + RETRY_AFTER_FAILURE_MS);
        }
      }),
  );
}

const envelope = z.object({ id: z.string().min(1).max(128), eventType: z.string().min(1).max(64), object: z.record(z.string(), z.unknown()) });
const refOf = (v: unknown): string | null => (typeof v === "string" ? v : v && typeof v === "object" && typeof (v as { id?: unknown }).id === "string" ? (v as { id: string }).id : null);

async function claimBy(c: Ctx, where: string, value: string): Promise<ClaimRow | null> {
  return c.env.DB.prepare(`SELECT * FROM claims WHERE ${where} = ?`).bind(value).first<ClaimRow>();
}

/** What an event changes, reconciled from Creem (plan 50 revision 6): its order and its own body don't matter. */
async function eventStatements(c: Ctx, type: string, object: Record<string, unknown>): Promise<D1PreparedStatement[]> {
  const db = c.env.DB;
  if (type === "checkout.completed") {
    const id = refOf(object.id);
    const claim = id ? await claimBy(c, "checkout_id", id) : null;
    return claim ? claimPayment(c, claim) : [];
  }
  if (type.startsWith("subscription.")) {
    const id = refOf(object.id);
    if (!id) return [];
    const sub = await fetchSubscription(c, id);
    if (!sub) return [];
    const linked = await claimBy(c, "subscription_id", id);
    const named = typeof sub.metadata?.claimId === "string" ? await claimBy(c, "id", sub.metadata.claimId) : null;
    // a subscription event before checkout.completed: the claim's own checkout decides whether it's paid
    const pending = named?.status === "pending" ? await claimPayment(c, named) : [];
    return [...writeSubscription(c, sub, linked?.id ?? null), ...pending];
  }
  if (type === "refund.created" || type === "dispute.created") {
    const checkoutId = refOf(object.checkout);
    const claim = checkoutId ? await claimBy(c, "checkout_id", checkoutId) : null;
    const subId = refOf(object.subscription) ?? claim?.subscription_id ?? null;
    const statements: D1PreparedStatement[] = [];
    const sub = subId ? await fetchSubscription(c, subId) : null;
    if (sub) statements.push(...writeSubscription(c, sub, claim?.id ?? null));
    // review 2026-11-28 #3: a refund ends Pro only when Creem says the payment was refunded in full (a partial refund
    // leaves its last transaction "partiallyRefunded", and Pro stays); writeSubscription has applied that already. A
    // dispute (a chargeback) ends it outright, whatever the subscription says yet.
    const ends = type === "dispute.created" || (sub !== null && revocationOf(sub) !== null);
    if (!ends) return statements;
    if (subId && type === "dispute.created")
      statements.push(db.prepare("UPDATE subscriptions SET revoked = COALESCE(revoked, 'dispute'), revoked_tx = ?2, eligible_until = 0 WHERE id = ?1 AND source = 'creem'").bind(subId, sub?.last_transaction?.id ?? null));
    // before redemption the purchase is gone with the money
    statements.push(
      db
        .prepare("UPDATE claims SET status = 'void' WHERE status IN ('pending', 'paid') AND ((?1 IS NOT NULL AND checkout_id = ?1) OR (?2 IS NOT NULL AND subscription_id = ?2))")
        .bind(checkoutId, subId),
    );
    return statements;
  }
  return [];
}

/**
 * `POST /v1/billing/webhook` (revision 2): the signature over the raw body, the event id marked processed in the same
 * batch as the state it led to (a failure leaves it unmarked, so Creem's retry redoes it), duplicates a quiet 200.
 */
export async function webhook(c: Ctx): Promise<Response> {
  const raw = new TextDecoder().decode(await readCapped(c.req, 256 * 1024));
  const signature = (c.req.headers.get("creem-signature") ?? "").trim().toLowerCase();
  // plan 302: staging runs before Creem's webhook is registered; until its secret is set, no delivery is taken
  const secret = webhookSecretOf(c.env);
  if (!secret) throw new Refusal("unavailable", 503);
  if (!signature || !sameText(await hmacHex(secret, raw), signature)) {
    c.notes.push("webhook_forged");
    throw new Refusal("unauthorized", 401);
  }
  let event: z.infer<typeof envelope>;
  try {
    const parsed = envelope.safeParse(JSON.parse(raw));
    if (!parsed.success) throw new Refusal("bad_request", 400);
    event = parsed.data;
  } catch (error) {
    throw error instanceof Refusal ? error : new Refusal("bad_request", 400);
  }
  const db = c.env.DB;
  if (await db.prepare("SELECT 1 FROM webhook_events WHERE id = ?").bind(event.id).first()) {
    c.notes.push("webhook_duplicate");
    return json({ ok: true });
  }
  let statements: D1PreparedStatement[];
  try {
    statements = await eventStatements(c, event.eventType, event.object);
  } catch (error) {
    if (!(error instanceof CreemError)) throw error;
    c.notes.push("creem_failed");
    throw new Refusal("unavailable", 503);
  }
  await db.batch([...statements, db.prepare("INSERT OR IGNORE INTO webhook_events (id, event_type, received_at) VALUES (?, ?, ?)").bind(event.id, event.eventType, c.now)]);
  return json({ ok: true });
}
