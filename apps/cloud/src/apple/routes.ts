import { APPLE_BUNDLE_ID, APPLE_PRO_PRODUCTS, appleClaimRequest, appleNotificationRequest, appleTransactionRequest, CLAIM_REDEEM_MS, CLAIM_REUSE_MS, type AppleClaimResponse, type AppleTransactionResponse, type ProInterval } from "@terno/cloud-protocol";
import { heldSession, requireInstall } from "../auth";
import type { ClaimRow, SubscriptionRow } from "../billing";
import type { Ctx } from "../context";
import { randomId, randomToken, sha256 } from "../crypto";
import { json, readJson, Refusal } from "../http";
import { paysThrough } from "../pro";
import { throttle } from "../throttle";
import { AppleJwsError, rootDer, verifyAppleJws } from "./jws";
import { APPLE_ROOT_CA_G3 } from "./root";
import { appleExtraOf, appleExtraText, appleGivesPro, appleNotice, appleRenewal, appleTransaction, nextApple, noticeEnv, ours, storeEnvOf, type AppleFacts, type AppleRenewal, type AppleTransaction, type AppleWord, type StoreEnv } from "./state";

/**
 * Plan 372 §2–3: Pro bought through Apple. A purchase is a claim, as a checkout is (`/v1/apple/claim`); the App Store's
 * signed transaction comes from the phone (`/v1/apple/transactions`) and its notifications from Apple
 * (`/v1/apple/notifications`), each verified offline and applied to one subscription row per App Store subscription.
 * From the paid claim on, it's the desktop's flow: started with no code (plan 344) or redeemed by a sign-in.
 */

const HOUR = 60 * 60_000;
/** revision 7: claims per install an hour (each Get Pro tap reuses a pending one, so this is a misbehaving client) */
const CLAIMS_PER_HOUR = 10;
/** a phone sends its unfinished transactions at each wake; renewals are a few a month */
const TRANSACTIONS_PER_HOUR = 60;
/** a write over a row that changed since it was read is tried again this many times */
const ATTEMPTS = 4;

const subId = (otx: string) => `apl_${otx}`;

async function verified<T>(c: Ctx, jws: string, schema: { safeParse(v: unknown): { success: true; data: T } | { success: false } }): Promise<T> {
  let payload: Record<string, unknown>;
  try {
    payload = await verifyAppleJws(jws, rootDer(APPLE_ROOT_CA_G3, c.env.APPLE_TEST_ROOT, c.env.ENVIRONMENT));
  } catch (error) {
    if (!(error instanceof AppleJwsError)) throw error;
    c.notes.push("apple_refused");
    throw new Refusal("bad_request", 400);
  }
  const parsed = schema.safeParse(payload);
  if (!parsed.success) {
    c.notes.push("apple_refused");
    throw new Refusal("bad_request", 400);
  }
  return parsed.data;
}

/** Terno Pro, from an App Store this environment takes: where it was sold; otherwise refused as unreadable */
function acceptedEnv(c: Ctx, tx: AppleTransaction): StoreEnv {
  const env = ours(tx) ? storeEnvOf(c.env, tx.environment) : null;
  if (!env) {
    c.notes.push("apple_refused");
    throw new Refusal("bad_request", 400);
  }
  return env;
}

// ───────────────────────────── the claim ─────────────────────────────

/**
 * `POST /v1/apple/claim` (install): a claim for a purchase through Apple, and the appAccountToken StoreKit buys with.
 * Revision 7: throttled per install, and a pending one under a day old is offered again (the same token, a new proof);
 * plan 461: only one for the same product, monthly or yearly, as a checkout's (plan 308).
 * Astra's review, 5: refused (`already_subscribed`) when the session this install holds is for an account that already
 * pays for Pro, on terno.app or here: one person is never billed twice.
 */
export async function appleClaim(c: Ctx): Promise<Response> {
  const { installId } = await requireInstall(c);
  const { session, interval = "month" } = await readJson(c.req, appleClaimRequest, 16_384);
  // plan 461: the product the interval chosen sells (none said: monthly)
  const product = APPLE_PRO_PRODUCTS[interval];
  const db = c.env.DB;
  await throttle(db, `apple-claim:${installId}`, CLAIMS_PER_HOUR, HOUR, c.now);
  const holder = await heldSession(c, installId, session);
  if (holder && (await paysThrough(c, holder, ["creem", "apple"]))) throw new Refusal("already_subscribed", 409);
  const claimSecret = randomToken();
  const recent = await db
    .prepare(
      `SELECT k.id, a.app_account_token FROM claims k JOIN apple_claims a ON a.claim_id = k.id
       WHERE k.install_id = ? AND k.status = 'pending' AND k.created_at > ? AND a.product_id = ? ORDER BY k.created_at DESC LIMIT 1`,
    )
    .bind(installId, c.now - CLAIM_REUSE_MS, product)
    .first<{ id: string; app_account_token: string }>();
  if (recent) {
    await db.prepare("UPDATE claims SET secret_hash = ? WHERE id = ? AND status = 'pending'").bind(await sha256(claimSecret), recent.id).run();
    return json({ claimId: recent.id, claimSecret, appAccountToken: recent.app_account_token, productId: product } satisfies AppleClaimResponse);
  }
  const claimId = randomId("clm");
  const token = crypto.randomUUID();
  await db.batch([
    db
      .prepare("INSERT INTO claims (id, install_id, secret_hash, status, created_at, expires_at, interval, tier, product) VALUES (?, ?, ?, 'pending', ?, ?, ?, 'pro', ?)")
      .bind(claimId, installId, await sha256(claimSecret), c.now, c.now + CLAIM_REDEEM_MS, interval, product),
    db.prepare("INSERT INTO apple_claims (app_account_token, claim_id, product_id, created_at) VALUES (?, ?, ?, ?)").bind(token, claimId, product, c.now),
  ]);
  return json({ claimId, claimSecret, appAccountToken: token, productId: product } satisfies AppleClaimResponse);
}

// ───────────────────────────── the row ─────────────────────────────

const STATUSES = new Set<AppleFacts["status"]>(["active", "scheduled_cancel", "past_due", "expired"]);

function factsOf(row: SubscriptionRow): AppleFacts {
  return {
    status: STATUSES.has(row.status as AppleFacts["status"]) ? (row.status as AppleFacts["status"]) : "expired",
    periodStart: row.period_start ?? 0,
    periodEnd: row.period_end ?? 0,
    // a row from before plan 461 is monthly: only that was sold
    interval: row.interval === "year" ? "year" : "month",
    revoked: row.revoked,
    revokedTx: row.revoked_tx ?? null,
    signedAt: row.creem_updated_at,
    ...appleExtraOf(row.apple_facts),
    until: row.eligible_until,
  };
}

interface Write {
  next: AppleFacts;
  accountId: string | null;
  claimId: string | null;
}

type Guard = { sql: string; args: unknown[] };

/** `EXISTS` over the row holding exactly `w`: what every other statement of the batch waits on */
function holding(id: string, w: Write): Guard {
  return {
    sql: "EXISTS (SELECT 1 FROM subscriptions WHERE id = ? AND status = ? AND period_start IS ? AND period_end IS ? AND interval IS ? AND creem_updated_at = ? AND revoked IS ? AND revoked_tx IS ? AND account_id IS ? AND claim_id IS ? AND apple_facts IS ?)",
    args: [id, w.next.status, w.next.periodStart, w.next.periodEnd, w.next.interval, w.next.signedAt, w.next.revoked, w.next.revokedTx, w.accountId, w.claimId, appleExtraText(w.next)],
  };
}

/** the same row, its window aside (recomputed from the same facts, or zero under an admin's suspension) */
const same = (a: Write, b: Write) =>
  a.accountId === b.accountId &&
  a.claimId === b.claimId &&
  a.next.interval === b.next.interval &&
  a.next.status === b.next.status &&
  a.next.periodStart === b.next.periodStart &&
  a.next.periodEnd === b.next.periodEnd &&
  a.next.revoked === b.next.revoked &&
  a.next.revokedTx === b.next.revokedTx &&
  a.next.signedAt === b.next.signedAt &&
  appleExtraText(a.next) === appleExtraText(b.next);

/**
 * Writes `to` over the row exactly as it was read (`from`; null: none yet), with `more` (statements over the guard, in
 * the same batch), or nothing when the row changed meanwhile: `held` false, and the caller reads it again. A word that
 * changes nothing still runs `more` (marking a notification), on the row as read. `results`: what `more`'s statements did.
 *
 * The purchase's claim follows the row in the same batch: a refund voids it (the purchase goes with the money, as
 * Creem's refund webhook does); a row that no longer gives Pro puts a paid claim nobody redeemed back to pending, so it
 * never blocks buying or restoring again (Astra's review, 10).
 */
async function commit(c: Ctx, otx: string, env: StoreEnv, from: SubscriptionRow | null, to: Write, more: (guard: Guard) => D1PreparedStatement[]): Promise<{ held: boolean; results: D1Result[] }> {
  const db = c.env.DB;
  const id = subId(otx);
  const guard = holding(id, to);
  const before: Write | null = from && { next: factsOf(from), accountId: from.account_id, claimId: from.claim_id ?? null };
  const f = to.next;
  const extra = more(guard);
  const claim = f.revoked
    ? db.prepare(`UPDATE claims SET status = 'void' WHERE subscription_id = ? AND status IN ('pending', 'paid') AND ${guard.sql}`).bind(id, ...guard.args)
    : appleGivesPro(f, c.now)
      ? null
      : db.prepare(`UPDATE claims SET status = 'pending' WHERE subscription_id = ? AND status = 'paid' AND ${guard.sql}`).bind(id, ...guard.args);
  const after = [...extra, ...(claim ? [claim] : [])];
  // (a row from before `apple_facts` holds NULL there: written once, so the guard below finds what it compares)
  if (before && same(before, to) && from!.apple_facts === appleExtraText(f) && (f.until === from!.eligible_until || from!.suspended_at !== null)) {
    if (!after.length) return { held: true, results: [] };
    // plan 461 (Codex review #5): the row still as read, in the same batch: one that changed meanwhile held nothing, and
    // the caller reads it again (a proof given again over a row that moved never answers as given)
    const [probe, ...results] = await db.batch([db.prepare(`SELECT 1 AS held WHERE ${guard.sql}`).bind(...guard.args), ...after]);
    return { held: (probe?.results.length ?? 0) === 1, results: results.slice(0, extra.length) };
  }
  const extraText = appleExtraText(f);
  const write = !from
    ? db
        .prepare(
          `INSERT INTO subscriptions (id, claim_id, account_id, customer_id, status, period_start, period_end, creem_updated_at, eligible_until, revoked, revoked_tx, synced_at, source, interval, tier, apple_original_tx, store_env, apple_facts)
           VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, 'apple', ?, 'pro', ?, ?, ?) ON CONFLICT DO NOTHING`,
        )
        .bind(id, to.claimId, to.accountId, f.status, f.periodStart, f.periodEnd, f.signedAt, f.until, f.revoked, f.revokedTx, c.now, f.interval, otx, env, extraText)
    : db
        .prepare(
          `UPDATE subscriptions SET status = ?, period_start = ?, period_end = ?, creem_updated_at = ?, revoked = ?, revoked_tx = ?, account_id = ?, claim_id = ?, synced_at = ?, apple_facts = ?, interval = ?,
             eligible_until = CASE WHEN suspended_at IS NULL THEN ? ELSE 0 END
           WHERE id = ? AND source = 'apple' AND status = ? AND period_start IS ? AND period_end IS ? AND interval IS ? AND creem_updated_at = ? AND revoked IS ? AND revoked_tx IS ? AND account_id IS ? AND claim_id IS ? AND apple_facts IS ?`,
        )
        .bind(f.status, f.periodStart, f.periodEnd, f.signedAt, f.revoked, f.revokedTx, to.accountId, to.claimId, c.now, extraText, f.interval, f.until, id, from.status, from.period_start, from.period_end, from.interval ?? null, from.creem_updated_at, from.revoked, from.revoked_tx ?? null, from.account_id, from.claim_id ?? null, from.apple_facts ?? null);
  const [done, ...results] = await db.batch([write, ...after]);
  return { held: (done?.meta.changes ?? 0) === 1, results: results.slice(0, extra.length) };
}

/** a pending claim marked paid by this row (void with a refund already applied), over the guard */
function paidStatement(c: Ctx, claimId: string, otx: string, revoked: boolean, guard: Guard, interval: ProInterval): D1PreparedStatement {
  // plan 461: the claim says what the row holds (the period accepted), whichever product it was made for
  return c.env.DB.prepare(`UPDATE claims SET status = ?, subscription_id = ?, paid_at = ?, expires_at = ?, interval = ?, product = ? WHERE id = ? AND status = 'pending' AND ${guard.sql}`).bind(revoked ? "void" : "paid", subId(otx), c.now, c.now + CLAIM_REDEEM_MS, interval, APPLE_PRO_PRODUCTS[interval], claimId, ...guard.args);
}

const readRow = (c: Ctx, otx: string) => c.env.DB.prepare("SELECT * FROM subscriptions WHERE apple_original_tx = ?").bind(otx).first<SubscriptionRow>();
const claimRow = (c: Ctx, id: string) => c.env.DB.prepare("SELECT * FROM claims WHERE id = ?").bind(id).first<ClaimRow>();
/** the claim the purchase was made for, by the appAccountToken Apple signed into it */
async function tokenClaim(c: Ctx, token: string | undefined): Promise<ClaimRow | null> {
  if (!token) return null;
  return c.env.DB.prepare("SELECT k.* FROM apple_claims a JOIN claims k ON k.id = a.claim_id WHERE a.app_account_token = ?").bind(token.toLowerCase()).first<ClaimRow>();
}

// ───────────────────────────── the phone's transaction ─────────────────────────────

/**
 * `POST /v1/apple/transactions` (install, and the session it holds when signed in): a transaction StoreKit gave,
 * verified, applied to its subscription's row, and the purchase put where it belongs (revision 3, one App Store
 * subscription for one Terno account; Astra's review, 1 and 4):
 * - linked to an account: only under a session for that account that this install holds; else `409 already_linked`
 *   (the row still takes a renewal);
 * - not yet linked, with its own claim (the one its signed appAccountToken names): that claim stays the buyer's. The
 *   install that bought it proves it (paid now, started or redeemed as the desktop's is); any other gets
 *   `409 already_linked`, signed in or not, and the claim is never voided or moved for it;
 * - with no claim of its own (no token, an unknown one, or this install's own void one): this install's pending Apple
 *   claim, else the account of the session it holds, else `404 not_found` (the phone makes a claim and sends it again).
 * A claim is paid only by a transaction that gives Pro now (Astra's review, 10). A transaction that gives Pro on the
 * install that bought it, while the purchase is on no account yet, gives the claim's proof again with a fresh 30-day
 * window (Astra's review, 11), so a subscription that outlives its first window can still start.
 */
export async function appleTransactions(c: Ctx): Promise<Response> {
  const { installId } = await requireInstall(c);
  const db = c.env.DB;
  await throttle(db, `apple-tx:${installId}`, TRANSACTIONS_PER_HOUR, HOUR, c.now);
  const { jws, session } = await readJson(c.req, appleTransactionRequest, 40_000);
  const tx = await verified(c, jws, appleTransaction);
  const env = acceptedEnv(c, tx);
  const otx = tx.originalTransactionId;
  const caller = await heldSession(c, installId, session);
  const proof = randomToken();
  const proofHash = await sha256(proof);
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const row = await readRow(c, otx);
    const next = nextApple(row && factsOf(row), { tx, signedAt: tx.signedDate }, c.now);
    const pro = appleGivesPro(next, c.now);
    let accountId = row?.account_id ?? null;
    let claimId = row?.claim_id ?? null;
    /** the claim this transaction pays or renews, when it's this install's */
    let own: ClaimRow | null = null;
    let other: ClaimRow | null = null;
    let outcome: "ok" | "linked" | "orphan" = "ok";
    if (accountId) {
      if (accountId !== caller) outcome = "linked";
    } else {
      const k = claimId ? await claimRow(c, claimId) : await tokenClaim(c, tx.appAccountToken);
      if (k && k.install_id === installId && k.status !== "void") own = k;
      else if (k && k.install_id !== installId) {
        // another install's purchase: its claim stays as it is (paid, if this gives Pro), and it's not this one's
        other = k;
        outcome = "linked";
      } else {
        const mine = await db
          // plan 461 (Codex critique #6, review #4): the one for the product of the period held first (a yearly restore
          // pays a yearly claim; a late monthly word about a row already yearly doesn't pay a monthly one)
          .prepare("SELECT k.* FROM claims k JOIN apple_claims a ON a.claim_id = k.id WHERE k.install_id = ? AND k.status = 'pending' ORDER BY a.product_id IS ? DESC, k.created_at DESC LIMIT 1")
          .bind(installId, APPLE_PRO_PRODUCTS[next.interval])
          .first<ClaimRow>();
        if (mine) own = mine;
        else if (caller) accountId = caller;
        else outcome = "orphan";
      }
      claimId = own?.id ?? other?.id ?? claimId;
    }
    const pays = own ?? other;
    const to: Write = { next, accountId, claimId };
    const { held, results } = await commit(c, otx, env, row, to, (guard) => [
      ...(pays?.status === "pending" && pro ? [paidStatement(c, pays.id, otx, false, guard, next.interval)] : []),
      // the buyer's own install, the purchase on no account yet: its proof and 30 days again (Astra's review, 11)
      ...(own && pro ? [db.prepare(`UPDATE claims SET secret_hash = ?, expires_at = ? WHERE id = ? AND install_id = ? AND status = 'paid' AND ${guard.sql}`).bind(proofHash, c.now + CLAIM_REDEEM_MS, own.id, installId, ...guard.args)] : []),
    ]);
    if (!held) continue;
    if (outcome === "linked") throw new Refusal("already_linked", 409);
    if (outcome === "orphan") throw new Refusal("not_found", 404);
    const after = await readRow(c, otx);
    const active = !!after && after.suspended_at === null && appleGivesPro(factsOf(after), c.now);
    const reissued = own && pro && (results.at(-1)?.meta.changes ?? 0) === 1;
    return json({ state: active ? "active" : "ended", ...(reissued ? { claim: { claimId: own!.id, claimSecret: proof } } : {}) } satisfies AppleTransactionResponse);
  }
  // the row kept changing under it: Apple's word arriving at the same moment; the phone sends it again
  throw new Refusal("unavailable", 503);
}

// ───────────────────────────── Apple's notifications ─────────────────────────────

/**
 * `POST /v1/apple/notifications`: App Store Server Notifications V2 (revision 5). The payload and the transaction and
 * renewal info inside it are verified; `notificationUUID` is marked in `webhook_events` in the same batch as the change
 * it made (a failure leaves it unmarked, so Apple's retry redoes it), a duplicate is a quiet 200, `TEST` too. A
 * notification never links an account: only a new purchase's own claim (by its appAccountToken) is paid by it.
 */
export async function appleNotifications(c: Ctx): Promise<Response> {
  const { signedPayload } = await readJson(c.req, appleNotificationRequest, 80_000);
  const notice = await verified(c, signedPayload, appleNotice);
  const db = c.env.DB;
  const eventId = `apple:${notice.notificationUUID}`;
  const eventType = `apple.${notice.notificationType}${notice.subtype ? `.${notice.subtype}` : ""}`.slice(0, 64);
  const mark = (guard?: { sql: string; args: unknown[] }) =>
    guard
      ? db.prepare(`INSERT OR IGNORE INTO webhook_events (id, event_type, received_at) SELECT ?, ?, ? WHERE ${guard.sql}`).bind(eventId, eventType, c.now, ...guard.args)
      : db.prepare("INSERT OR IGNORE INTO webhook_events (id, event_type, received_at) VALUES (?, ?, ?)").bind(eventId, eventType, c.now);
  if (await db.prepare("SELECT 1 FROM webhook_events WHERE id = ?").bind(eventId).first()) {
    c.notes.push("webhook_duplicate");
    return json({ ok: true });
  }
  const data = notice.data;
  const signedTx = data?.signedTransactionInfo;
  // nothing to apply: a TEST, a notice about something else (a consumption request), or another app's or environment's.
  // Astra's review, 9: a word that ends a subscription still closes a Sandbox row once Sandbox isn't taken here
  const where = data?.environment ? noticeEnv(c.env, data.environment, notice.notificationType) : null;
  const env = where?.env ?? null;
  if (notice.notificationType === "TEST" || !signedTx || !env || data?.bundleId !== APPLE_BUNDLE_ID) {
    if (notice.notificationType !== "TEST" && signedTx) c.notes.push("apple_refused");
    await mark().run();
    return json({ ok: true });
  }
  const tx = await verified(c, signedTx, appleTransaction);
  const renewal: AppleRenewal | undefined = data.signedRenewalInfo ? await verified(c, data.signedRenewalInfo, appleRenewal) : undefined;
  // the transaction's own word must be this environment's Terno Pro, and the renewal info the same subscription's
  if (!ours(tx) || noticeEnv(c.env, tx.environment, notice.notificationType)?.env !== env || (renewal && renewal.originalTransactionId !== tx.originalTransactionId)) {
    c.notes.push("apple_refused");
    await mark().run();
    return json({ ok: true });
  }
  const word: AppleWord = { tx, ...(renewal ? { renewal } : {}), type: notice.notificationType, ...(notice.subtype ? { subtype: notice.subtype } : {}), signedAt: notice.signedDate };
  const otx = tx.originalTransactionId;
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const row = await readRow(c, otx);
    // only closing an existing Sandbox row, where Sandbox isn't taken: nothing new is kept
    if (where?.closeOnly && row?.store_env !== env) {
      c.notes.push("apple_refused");
      await mark().run();
      return json({ ok: true });
    }
    const next = nextApple(row && factsOf(row), word, c.now);
    let claimId = row?.claim_id ?? null;
    let link: string | null = null;
    if (!row?.account_id && !claimId) {
      const t = await tokenClaim(c, tx.appAccountToken);
      // paid only by a word that gives Pro now (Astra's review, 10)
      if (t?.status === "pending") {
        claimId = t.id;
        if (appleGivesPro(next, c.now)) link = t.id;
      }
    }
    const { held } = await commit(c, otx, env, row, { next, accountId: row?.account_id ?? null, claimId }, (guard) => [...(link ? [paidStatement(c, link, otx, false, guard, next.interval)] : []), mark(guard)]);
    if (held) return json({ ok: true });
  }
  throw new Refusal("unavailable", 503);
}
