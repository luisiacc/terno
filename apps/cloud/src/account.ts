import { AI_CREDENTIAL_TTL_MS, type AiCredential, type EntitlementResponse } from "@terno/cloud-protocol";
import { requireSession } from "./auth";
import { reconcileClaim, type ClaimRow } from "./billing";
import type { Ctx } from "./context";
import { homePage, returnPage, languageOf } from "./copy";
import { CreemError, isCreemPage } from "./creem";
import { randomToken, sha256 } from "./crypto";
import { json, readCapped, Refusal } from "./http";
import { mint, proFor } from "./pro";

/** `POST /v1/entitlement` (session): the signed token while the account is Pro, or `{ token: null }`. */
export async function entitlement(c: Ctx): Promise<Response> {
  const { accountId } = await requireSession(c);
  await readCapped(c.req, 16_384);
  const pro = await proFor(c, accountId);
  return json({ token: pro ? await mint(c, accountId, pro) : null } satisfies EntitlementResponse);
}

/** `POST /v1/portal` (session): Creem's billing portal for the account's customer, opened in the browser. */
export async function portal(c: Ctx): Promise<Response> {
  const { accountId } = await requireSession(c);
  await readCapped(c.req, 16_384);
  const row = await c.env.DB.prepare("SELECT customer_id FROM subscriptions WHERE account_id = ? AND customer_id IS NOT NULL ORDER BY creem_updated_at DESC LIMIT 1")
    .bind(accountId)
    .first<{ customer_id: string }>();
  if (!row) throw new Refusal("not_found", 404);
  // Creem's portal is the customer's, all of its subscriptions: only when every one we know of is this account's
  const shared = await c.env.DB.prepare("SELECT 1 FROM subscriptions WHERE customer_id = ? AND (account_id IS NULL OR account_id != ?) LIMIT 1").bind(row.customer_id, accountId).first();
  if (shared) throw new Refusal("portal_shared", 403);
  let url: string;
  try {
    url = await c.creem.portalLink(row.customer_id);
  } catch (error) {
    if (!(error instanceof CreemError)) throw error;
    c.notes.push("creem_failed");
    throw new Refusal("upstream", 502);
  }
  if (!isCreemPage(url)) {
    c.notes.push("creem_mismatch");
    throw new Refusal("upstream", 502);
  }
  return json({ url });
}

/** `POST /v1/ai/credential` (session, revision 4): an hour's token good only for the relay, while the account is Pro. */
export async function aiCredential(c: Ctx): Promise<Response> {
  const session = await requireSession(c);
  await readCapped(c.req, 16_384);
  if (!(await proFor(c, session.accountId))) throw new Refusal("not_pro", 403);
  const token = randomToken();
  const expiresAt = c.now + AI_CREDENTIAL_TTL_MS;
  const db = c.env.DB;
  const [, made] = await db.batch([
    db.prepare("DELETE FROM ai_credentials WHERE expires_at <= ?").bind(c.now),
    // only while the session is still live: a sign-out racing this request leaves no credential behind
    db
      .prepare(
        `INSERT INTO ai_credentials (token_hash, account_id, session_hash, created_at, expires_at)
         SELECT ?1, ?2, ?3, ?4, ?5 WHERE EXISTS (SELECT 1 FROM sessions WHERE token_hash = ?3 AND account_id = ?2 AND revoked_at IS NULL AND expires_at > ?4)`,
      )
      .bind(await sha256(token), session.accountId, session.tokenHash, c.now, expiresAt),
  ]);
  if (made?.meta.changes !== 1) throw new Refusal("unauthorized", 401);
  return json({ token, expiresAt } satisfies AiCredential);
}

/** `GET /` (plan 302): the address in a browser says what it is; deployed (staging, production: plan 340), which version is serving. */
export async function home(c: Ctx): Promise<Response> {
  const deployed = c.env.ENVIRONMENT === "staging" || c.env.ENVIRONMENT === "production";
  const version = deployed && c.env.CF_VERSION_METADATA ? c.env.CF_VERSION_METADATA : null;
  return new Response(homePage(languageOf(c.req), version, c.env.ENVIRONMENT === "staging"), { headers: PAGE_HEADERS });
}

const PAGE_HEADERS = {
  "content-type": "text/html; charset=utf-8",
  "cache-control": "no-store",
  "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
};

/**
 * `GET /v1/return`: Creem's success URL, in the user's browser. Its parameters only say which checkout to reconcile
 * (revision 1: payment is confirmed from Creem); the page says what to do next and echoes nothing.
 */
export async function checkoutReturn(c: Ctx): Promise<Response> {
  const checkoutId = c.url.searchParams.get("checkout_id");
  let paid = false;
  if (checkoutId && checkoutId.length <= 128) {
    const claim = await c.env.DB.prepare("SELECT * FROM claims WHERE checkout_id = ?").bind(checkoutId).first<ClaimRow>();
    if (claim) {
      const state = claim.status === "pending" ? (await reconcileClaim(c, claim)).status : claim.status;
      paid = state === "paid" || state === "redeemed";
    }
  }
  return new Response(returnPage(languageOf(c.req), paid), { headers: PAGE_HEADERS });
}
