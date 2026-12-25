import { AI_CREDENTIAL_TTL_MS, PRO_TIER, type AiCredential, type EntitlementResponse } from "@terno/cloud-protocol";
import { LIVE_SESSION, requireSession, sessionHash, slide, unauthorized } from "./auth";
import { ENDED_SQL, reconcileClaim, resyncStale, type ClaimRow, type SubscriptionRow } from "./billing";
import type { Ctx } from "./context";
import { catalogOf, tierById, tierWords, type Catalog } from "./catalog";
import { PAID_RESYNC_MS, reserveCheck, stateOf } from "./claims";
import { homePage, languageOf, returnPage, type ReturnState, type TierWords } from "./copy";
import { CreemError, isCreemPage } from "./creem";
import { randomToken, sha256 } from "./crypto";
import { json, readCapped, Refusal } from "./http";
import { joinHints } from "./codes";
import { mint, proFor, proNow } from "./pro";

/** `POST /v1/entitlement` (session): the signed token while the account is Pro, or `{ token: null }`. */
export async function entitlement(c: Ctx): Promise<Response> {
  const { accountId, installId } = await requireSession(c);
  await readCapped(c.req, 16_384);
  const pro = await proFor(c, accountId);
  // plan 320 §4.7 item 2 (the design review, A12): an updated device learns here whether it's alone, with no code mailed
  return json({ token: pro ? await mint(c, accountId, pro) : null, ...(await joinHints(c, accountId, installId)) } satisfies EntitlementResponse);
}

/** `POST /v1/portal` (session): Creem's billing portal for the account's customer, opened in the browser. */
export async function portal(c: Ctx): Promise<Response> {
  const { accountId } = await requireSession(c);
  await readCapped(c.req, 16_384);
  // plan 349 (Codex code review #6): a customer still billing before one whose subscriptions have all ended
  const row = await c.env.DB.prepare(`SELECT customer_id FROM subscriptions WHERE account_id = ? AND customer_id IS NOT NULL ORDER BY status IN ${ENDED_SQL}, creem_updated_at DESC LIMIT 1`)
    .bind(accountId)
    .first<{ customer_id: string }>();
  if (!row) throw new Refusal("not_found", 404);
  // Creem's portal is the customer's, all of its subscriptions: only when every one we know of is this account's. Plan 349
  // (Gemini's review): one that has ended for good (cancelled, expired) doesn't count, so a duplicate purchase cancelled
  // on another account no longer locks Manage subscription out for ever
  const shared = await c.env.DB.prepare(`SELECT 1 FROM subscriptions WHERE customer_id = ? AND (account_id IS NULL OR account_id != ?) AND status NOT IN ${ENDED_SQL} LIMIT 1`).bind(row.customer_id, accountId).first();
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

/**
 * `POST /v1/ai/credential` (session, revision 4): an hour's token good only for the relay, while the account is Pro.
 * Plan 550: a person's AI request waits on this, so it's two trips to D1, and Pro is decided on the rows as stored. The
 * relay decides again on every request, and reads a stale row from Creem after its answer, so nothing here does.
 */
export async function aiCredential(c: Ctx): Promise<Response> {
  const tokenHash = await sessionHash(c);
  const db = c.env.DB;
  const [who, subs] = await db.batch([
    db.prepare("SELECT account_id, used_at FROM sessions WHERE token_hash = ?1 AND revoked_at IS NULL AND expires_at > ?2").bind(tokenHash, c.now),
    db.prepare(`SELECT * FROM subscriptions WHERE account_id = (${LIVE_SESSION})`).bind(tokenHash, c.now),
  ]);
  const session = who!.results[0] as { account_id: string; used_at: number } | undefined;
  if (!session) throw unauthorized();
  await slide(c, tokenHash, session.used_at);
  await readCapped(c.req, 16_384);
  if (!(await proNow(c, session.account_id, subs!.results as SubscriptionRow[]))) throw new Refusal("not_pro", 403);
  const token = randomToken();
  const expiresAt = c.now + AI_CREDENTIAL_TTL_MS;
  const [, made] = await db.batch([
    db.prepare("DELETE FROM ai_credentials WHERE expires_at <= ?").bind(c.now),
    // only while the session is still live: a sign-out racing this request leaves no credential behind
    db
      .prepare(
        `INSERT INTO ai_credentials (token_hash, account_id, session_hash, created_at, expires_at)
         SELECT ?1, ?2, ?3, ?4, ?5 WHERE EXISTS (SELECT 1 FROM sessions WHERE token_hash = ?3 AND account_id = ?2 AND revoked_at IS NULL AND expires_at > ?4)`,
      )
      .bind(await sha256(token), session.account_id, tokenHash, c.now, expiresAt),
  ]);
  if (made?.meta.changes !== 1) throw unauthorized();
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
 * `GET /v1/return`: Creem's success URL, in the user's browser. Its parameters only say which checkout to look at
 * (revision 1: payment is confirmed from Creem); the page says what to do next and echoes nothing. Plan 343: it's
 * "done" only by the rule the app's redemption keeps (paid and not expired, or already confirmed, and its subscription
 * still giving Pro), "waiting" only for a checkout still being paid, and says nothing about anything else. Creem is asked
 * at most every few seconds per checkout, however often the page is reloaded (Codex critique #4).
 */
export async function checkoutReturn(c: Ctx): Promise<Response> {
  const lang = languageOf(c.req);
  const checkoutId = c.url.searchParams.get("checkout_id");
  let state: ReturnState = "unknown";
  let words: TierWords | null = null;
  let claim = checkoutId && checkoutId.length <= 128 ? await c.env.DB.prepare("SELECT * FROM claims WHERE checkout_id = ?").bind(checkoutId).first<ClaimRow>() : null;
  if (claim && (await reserveCheck(c, claim))) claim = await reconcileClaim(c, claim);
  const stands = claim ? stateOf(claim, c.now) : "none";
  if (stands === "pending") state = "waiting";
  else if (claim && (stands === "paid" || stands === "redeemed") && claim.subscription_id) {
    // Codex review #3: the subscription as Creem has it now, when it wasn't read in the last minute (a refund or a
    // renewal whose webhook never came), so the page and the app give the same answer
    const read = () => c.env.DB.prepare("SELECT * FROM subscriptions WHERE id = ?").bind(claim!.subscription_id).first<SubscriptionRow>();
    let sub = await read();
    if (sub) {
      await resyncStale(c, [sub], PAID_RESYNC_MS);
      sub = await read();
    }
    if (sub && sub.eligible_until > c.now) {
      state = "done";
      words = wordsOf(await catalogOf(c), claim.tier, lang);
    }
  }
  return new Response(returnPage(lang, state, words), { headers: PAGE_HEADERS });
}

/**
 * The tier bought, in words for the page: the catalog's (the language it found them in kept for the list), retired
 * or not. The default Pro with no words of its own is worded by the page (null); another tier with none keeps its name
 * and lists nothing (Codex review #7).
 */
function wordsOf(cat: Catalog, tierId: string | null | undefined, lang: string): TierWords | null {
  const tier = tierById(cat, tierId);
  if (!tier) return tierId && tierId !== PRO_TIER ? { name: tierId, benefits: [], lang: "" } : null;
  const own = tierWords(tier, lang);
  if (own.lang) return { name: own.copy.name, benefits: own.copy.benefits, lang: own.lang };
  return tier.id === PRO_TIER ? null : { name: own.copy.name, benefits: [], lang: "" };
}
