import { CLAIM_REUSE_MS, CLAIM_REDEEM_MS, checkoutRequest, claimRequest, type CheckoutResponse, type ClaimStatus, type EntitlementResponse, type InstallResponse } from "@terno/cloud-protocol";
import { requireInstall, requireSession } from "./auth";
import { reconcileClaim, resyncStale, type ClaimRow, type SubscriptionRow } from "./billing";
import { catalogOf, sellingProduct, tierById } from "./catalog";
import { creemModeOk } from "./config";
import type { Ctx } from "./context";
import { CreemError, isCreemPage } from "./creem";
import { randomId, randomToken, sameText, sha256 } from "./crypto";
import { json, readJson, Refusal } from "./http";
import { mint, proFor } from "./pro";
import { networkKey, throttle } from "./throttle";

const HOUR = 60 * 60_000;
/** a pending claim asks Creem at most this often (the app asks on focus) */
export const RECHECK_MS = 5_000;
/** a paid claim's subscription is re-read when older than a minute (plan 298 §3) */
export const PAID_RESYNC_MS = 60_000;

/** `POST /v1/installs`: an install and its secret (kept hashed). Throttled per network, by a keyed hash, never the address. */
export async function createInstall(c: Ctx): Promise<Response> {
  await throttle(c.env.DB, `installs:${await networkKey(c)}`, 100, HOUR, c.now);
  const installId = randomId("ins");
  const installSecret = randomToken();
  await c.env.DB.prepare("INSERT INTO installs (id, secret_hash, created_at) VALUES (?, ?, ?)").bind(installId, await sha256(installSecret), c.now).run();
  return json({ installId, installSecret } satisfies InstallResponse);
}

/**
 * `POST /v1/checkout` (install, revision 3): a claim and its Creem checkout. A pending claim under 24 hours old whose
 * checkout Creem still holds open is offered again (same URL) with a new secret, so the app keeps one proof. Plan 307:
 * monthly or yearly (`interval`, none: monthly); a pending claim is offered again only for the same interval. Plan 308: a
 * tier of the catalog (none: Pro), only while offered, on the catalog the app showed (`revision`, else `offer_changed`);
 * the claim keeps the exact product, and a pending one is offered again only for that same product.
 */
export async function checkout(c: Ctx): Promise<Response> {
  const { installId } = await requireInstall(c);
  const asked = await readJson(c.req, checkoutRequest);
  const interval = asked.interval ?? "month";
  const tierId = asked.tier ?? "pro";
  const cat = await catalogOf(c);
  if (asked.revision !== undefined && asked.revision !== cat.revision) throw new Refusal("offer_changed", 409);
  // a tier not offered, or an interval it isn't sold in (yearly without its product): refused, never sold as another
  const product = tierById(cat, tierId)?.offered ? sellingProduct(cat, tierId, interval) : null;
  if (!product) throw new Refusal("unavailable", 503);
  const productId = product.productId;
  const db = c.env.DB;
  // review 2026-11-28 #10: every checkout request counts, a reused one too (it asks Creem and rotates the proof)
  await throttle(db, `checkout:${installId}`, 10, HOUR, c.now);
  const recent = await db
    .prepare("SELECT * FROM claims WHERE install_id = ? AND status = 'pending' AND created_at > ? AND checkout_url IS NOT NULL AND COALESCE(interval, 'month') = ?3 AND COALESCE(product, ?4) = ?5 ORDER BY created_at DESC LIMIT 1")
    .bind(installId, c.now - CLAIM_REUSE_MS, interval, interval === "year" ? c.env.CREEM_PRODUCT_ID_YEARLY ?? "" : c.env.CREEM_PRODUCT_ID, productId)
    .first<ClaimRow>();
  if (recent) {
    const { status: state } = await reconcileClaim(c, recent);
    if (state === "pending" || state === "paid") {
      const claimSecret = randomToken();
      await db.prepare("UPDATE claims SET secret_hash = ? WHERE id = ?").bind(await sha256(claimSecret), recent.id).run();
      return json({ claimId: recent.id, claimSecret, checkoutUrl: recent.checkout_url!, interval, tier: tierId } satisfies CheckoutResponse);
    }
  }
  const claimId = randomId("clm");
  const claimSecret = randomToken();
  await db
    .prepare("INSERT INTO claims (id, install_id, secret_hash, status, created_at, expires_at, interval, tier, product) VALUES (?, ?, ?, 'pending', ?, ?, ?, ?, ?)")
    .bind(claimId, installId, await sha256(claimSecret), c.now, c.now + CLAIM_REDEEM_MS, interval, tierId, productId)
    .run();
  let made;
  try {
    made = await c.creem.createCheckout({ productId, requestId: claimId, claimId, successUrl: `${c.env.PUBLIC_ORIGIN}/v1/return` });
  } catch (error) {
    await db.prepare("DELETE FROM claims WHERE id = ?").bind(claimId).run();
    if (!(error instanceof CreemError)) throw error;
    c.notes.push("creem_failed");
    throw new Refusal("upstream", 502);
  }
  // the checkout Creem made is for the product asked (Codex #7), on Creem's own pages, in this environment's mode (plan 340)
  if (!made.checkout_url || !isCreemPage(made.checkout_url) || made.product !== productId || !creemModeOk(c.env, made.mode)) {
    await db.prepare("DELETE FROM claims WHERE id = ?").bind(claimId).run();
    c.notes.push("creem_mismatch");
    throw new Refusal("upstream", 502);
  }
  await db.prepare("UPDATE claims SET checkout_id = ?, checkout_url = ? WHERE id = ?").bind(made.id, made.checkout_url, claimId).run();
  return json({ claimId, claimSecret, checkoutUrl: made.checkout_url, interval, tier: tierId } satisfies CheckoutResponse);
}

/** The claim named by the body, proven by its secret; the wrong secret or an unknown id reads as not found. */
async function provenClaim(c: Ctx): Promise<ClaimRow> {
  const { claimId, claimSecret } = await readJson(c.req, claimRequest);
  const claim = await c.env.DB.prepare("SELECT * FROM claims WHERE id = ?").bind(claimId).first<ClaimRow>();
  if (!claim || !sameText(claim.secret_hash, await sha256(claimSecret))) throw new Refusal("not_found", 404);
  return claim;
}

export const stateOf = (claim: ClaimRow, now: number): ClaimStatus["state"] =>
  claim.status === "redeemed" ? "redeemed" : claim.status === "pending" ? "pending" : claim.status === "paid" && now < claim.expires_at ? "paid" : "none";

/**
 * Plan 343 (Codex review #4): a pending claim is asked about at Creem at most every `RECHECK_MS`, whoever asks (the
 * app's status, the return page) and however many at once: the check is reserved in D1 before Creem is called, so two
 * callers can't both pass, and a failed call still counts.
 */
export async function reserveCheck(c: Ctx, claim: ClaimRow): Promise<boolean> {
  if (claim.status !== "pending") return false;
  const reserved = await c.env.DB.prepare("UPDATE claims SET checked_at = ?1 WHERE id = ?2 AND status = 'pending' AND (checked_at IS NULL OR checked_at <= ?3)").bind(c.now, claim.id, c.now - RECHECK_MS).run();
  return reserved.meta.changes === 1;
}

/** `POST /v1/claims/status` (install + the claim's proof): reconciled from Creem if the browser never came back. */
export async function claimStatus(c: Ctx): Promise<Response> {
  const { installId } = await requireInstall(c);
  const claim = await provenClaim(c);
  if (claim.install_id !== installId) throw new Refusal("not_found", 404);
  let now = claim;
  if (await reserveCheck(c, claim)) now = await reconcileClaim(c, claim, { strict: true });
  else if (claim.status === "paid" && claim.subscription_id) {
    const sub = await c.env.DB.prepare("SELECT * FROM subscriptions WHERE id = ?").bind(claim.subscription_id).first<SubscriptionRow>();
    if (sub) await resyncStale(c, [sub], PAID_RESYNC_MS);
  }
  // the claim as stored after reconciling: its window runs from Creem's payment time, so the first answer applies it
  return json({ state: stateOf(now, c.now), claimId: claim.id } satisfies ClaimStatus);
}

/**
 * A paid claim moves to an account, in one batch (plan 301 revision 5: the app's redemption and the admin's alike). Every
 * condition is inside the statements: paid, not expired, its subscription still giving Pro and nobody else's. When any
 * fails, nothing changes; callers read the claim afterwards to see.
 */
export function redeemStatements(db: D1Database, claimId: string, accountId: string, now: number): D1PreparedStatement[] {
  return [
    db
      .prepare(
        `UPDATE claims SET status = 'redeemed', account_id = ?1, redeemed_at = ?2
         WHERE id = ?3 AND status = 'paid' AND expires_at > ?2
           AND EXISTS (SELECT 1 FROM subscriptions s WHERE s.id = claims.subscription_id AND s.eligible_until > ?2 AND (s.account_id IS NULL OR s.account_id = ?1))`,
      )
      .bind(accountId, now, claimId),
    db
      .prepare("UPDATE subscriptions SET account_id = ?1 WHERE id = (SELECT subscription_id FROM claims WHERE id = ?2 AND status = 'redeemed' AND account_id = ?1) AND (account_id IS NULL OR account_id = ?1)")
      .bind(accountId, claimId),
  ];
}

/**
 * `POST /v1/claims/redeem` (session + the claim's proof, revision 3): the install's paid claim moves to the session's
 * account in one batch. Idempotent for the same account; another account or install gets claim_used. Answers with
 * the entitlement, so Pro can start without another call.
 */
export async function redeem(c: Ctx): Promise<Response> {
  const session = await requireSession(c);
  const claim = await provenClaim(c);
  const db = c.env.DB;
  if (claim.install_id !== session.installId) throw new Refusal("claim_used", 409);
  if (claim.status === "redeemed" && claim.account_id !== session.accountId) throw new Refusal("claim_used", 409);
  const now = claim.status === "pending" ? await reconcileClaim(c, claim, { strict: true }) : claim;
  if (now.status === "pending") throw new Refusal("claim_not_paid", 409);
  if (now.status === "void" || (now.status === "paid" && c.now >= now.expires_at)) throw new Refusal("not_found", 404);
  if (now.status === "paid") {
    // the subscription must still give Pro (one rule); otherwise the claim stays as it is
    const sub = await db.prepare("SELECT eligible_until FROM subscriptions WHERE id = ?").bind(now.subscription_id).first<{ eligible_until: number }>();
    if (!sub || sub.eligible_until <= c.now) throw new Refusal("not_pro", 403);
    await db.batch(redeemStatements(db, claim.id, session.accountId, c.now));
  }
  const after = await db.prepare("SELECT status, account_id FROM claims WHERE id = ?").bind(claim.id).first<{ status: string; account_id: string | null }>();
  if (after?.status !== "redeemed" || after.account_id !== session.accountId) throw new Refusal("claim_used", 409);
  const pro = await proFor(c, session.accountId);
  return json({ token: pro ? await mint(c, session.accountId, pro) : null } satisfies EntitlementResponse);
}
