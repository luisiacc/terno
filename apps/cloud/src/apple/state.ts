import { APPLE_BUNDLE_ID, appleIntervalOf, type ProInterval } from "@terno/cloud-protocol";
import { z } from "zod";
import { GRACE_MS } from "../eligibility";

/**
 * Plan 372 §3 and revision 5: what the App Store's verified word does to the subscription row it keeps. Pure: the routes
 * read the row, ask `nextApple`, and write the answer only over the row they read (routes.ts).
 */

const ms = z.number().int().nonnegative();

/** a signed transaction's payload (JWSTransactionDecodedPayload), the fields Terno reads */
export const appleTransaction = z
  .object({
    transactionId: z.string().min(1).max(64),
    originalTransactionId: z.string().min(1).max(64),
    bundleId: z.string().max(256),
    productId: z.string().max(256),
    purchaseDate: ms,
    expiresDate: ms,
    appAccountToken: z.string().uuid().optional(),
    signedDate: ms,
    environment: z.string().max(32),
    revocationDate: ms.optional(),
  })
  .loose();
export type AppleTransaction = z.infer<typeof appleTransaction>;

/** a renewal's info (JWSRenewalInfoDecodedPayload): whether it will renew, and Apple's billing grace */
export const appleRenewal = z
  .object({
    originalTransactionId: z.string().min(1).max(64),
    autoRenewStatus: z.number().int().optional(),
    gracePeriodExpiresDate: ms.optional(),
    signedDate: ms,
    environment: z.string().max(32),
  })
  .loose();
export type AppleRenewal = z.infer<typeof appleRenewal>;

/** a notification V2 (responseBodyV2DecodedPayload) */
export const appleNotice = z
  .object({
    notificationType: z.string().min(1).max(64),
    subtype: z.string().max(64).optional(),
    notificationUUID: z.string().min(1).max(64),
    signedDate: ms,
    data: z
      .object({
        bundleId: z.string().max(256).optional(),
        environment: z.string().max(32).optional(),
        signedTransactionInfo: z.string().max(32_768).optional(),
        signedRenewalInfo: z.string().max(32_768).optional(),
      })
      .loose()
      .optional(),
  })
  .loose();
export type AppleNotice = z.infer<typeof appleNotice>;

/** where Apple sold it, as a row keeps it */
export type StoreEnv = "production" | "sandbox";

/**
 * Revision 1: production takes the App Store's Production, and its Sandbox (TestFlight, App Review) only while
 * `APPLE_ALLOW_SANDBOX=1`; staging and dev take Sandbox alone (never real money, never Xcode's local signing). Null:
 * not taken here.
 */
export function storeEnvOf(env: { ENVIRONMENT?: string; APPLE_ALLOW_SANDBOX?: string }, environment: string): StoreEnv | null {
  if (environment === "Production") return env.ENVIRONMENT === "production" ? "production" : null;
  if (environment === "Sandbox") return env.ENVIRONMENT !== "production" || env.APPLE_ALLOW_SANDBOX === "1" ? "sandbox" : null;
  return null;
}

/**
 * Astra's review, 9: whether a Sandbox purchase gives Pro here now. Read whenever rows are chosen (entitlements, the
 * relay's reservation), so turning `APPLE_ALLOW_SANDBOX` off ends the Pro its rows gave, not only new purchases.
 */
export const sandboxTaken = (env: { ENVIRONMENT?: string; APPLE_ALLOW_SANDBOX?: string }): boolean => storeEnvOf(env, "Sandbox") !== null;

/** Terno Pro, for this app: the bundle and one of its products (plan 461: monthly or yearly), as the server sells them */
export const ours = (tx: Pick<AppleTransaction, "bundleId" | "productId">): boolean => tx.bundleId === APPLE_BUNDLE_ID && appleIntervalOf(tx.productId) !== null;

/** Astra's review, 8: the latest refund decision about a transaction (a refund, a revoke, or Apple taking one back) */
export interface RefundDecision {
  tx: string;
  /** its signedDate: an older decision about the same transaction changes nothing */
  at: number;
}

/** What a row holds of Apple's word (the columns this plan writes, and `apple_facts`). */
export interface AppleFacts {
  status: "active" | "scheduled_cancel" | "past_due" | "expired";
  periodStart: number;
  periodEnd: number;
  /**
   * Plan 461: how the period held is billed, the product of the transaction that set it (a crossgrade takes effect at
   * a renewal: until then the period, and so this, stays the one paid for)
   */
  interval: ProInterval;
  /** a refund ('refund') or Family Sharing's revoke ('revoke') took it back */
  revoked: string | null;
  /** …and which transaction: replaying it never brings Pro back, a newer one (a resubscription) does */
  revokedTx: string | null;
  /** the newest notification applied (its signedDate; the row's creem_updated_at): an older one changes no status */
  signedAt: number;
  /** Astra's review, 7: the newest phone transaction applied (its signedDate), the phone's own clock */
  txAt: number;
  /**
   * Astra's review, 6: Apple's billing grace deadline, kept until Apple says another, the period renews, or the
   * subscription expires or is revoked (null: none)
   */
  grace: number | null;
  /** Astra's review, 8: the latest refund decision, whichever order Apple's notifications arrive in */
  refund: RefundDecision | null;
  /** Pro until then (before an admin's suspension): the row's eligible_until */
  until: number;
}

/** `apple_facts` as stored: what the row's other columns don't hold */
const storedFacts = z
  .object({
    grace: ms.nullable().optional(),
    txAt: ms.optional(),
    refund: z.object({ tx: z.string().min(1).max(64), at: ms }).nullable().optional(),
  })
  .loose();

/** the stored JSON read (a row from before it, or one it can't read: none of them) */
export function appleExtraOf(text: string | null | undefined): Pick<AppleFacts, "grace" | "txAt" | "refund"> {
  let raw: unknown = null;
  try {
    raw = text ? JSON.parse(text) : null;
  } catch {
    raw = null;
  }
  const parsed = storedFacts.safeParse(raw ?? {});
  const f = parsed.success ? parsed.data : {};
  return { grace: f.grace ?? null, txAt: f.txAt ?? 0, refund: f.refund ?? null };
}

/** …and written, always in this order, so the row's guard compares it as text */
export const appleExtraText = (f: Pick<AppleFacts, "grace" | "txAt" | "refund">): string => JSON.stringify({ grace: f.grace, txAt: f.txAt, refund: f.refund && { tx: f.refund.tx, at: f.refund.at } });

/** What happened: a transaction the phone sent, or a notification with what it carried. */
export interface AppleWord {
  tx: AppleTransaction;
  renewal?: AppleRenewal;
  /** the notification's type and subtype (none: the phone's own transaction) */
  type?: string;
  subtype?: string;
  /** the word's own signedDate (the notification's, else the transaction's) */
  signedAt: number;
}

/**
 * Revision 5: Pro's window for a status (Creem's grace on an active one), and Apple's own billing grace while it holds
 * (Astra's review, 6: whatever the status, until Apple ends it).
 */
export function untilOf(status: AppleFacts["status"], periodEnd: number, grace: number | null): number {
  switch (status) {
    case "active":
      return Math.max(periodEnd + GRACE_MS, grace ?? 0);
    case "scheduled_cancel":
      return Math.max(periodEnd, grace ?? 0);
    case "past_due":
      return Math.max(grace ?? periodEnd, periodEnd);
    case "expired":
      return 0;
  }
}

const renewing = (w: AppleWord, otherwise: AppleFacts["status"]): AppleFacts["status"] => (w.renewal?.autoRenewStatus === 0 ? "scheduled_cancel" : w.renewal?.autoRenewStatus === 1 ? "active" : otherwise);

/** Astra's review, 9: the words that end a subscription, which close a Sandbox row even once Sandbox isn't taken */
const CLOSING = new Set(["EXPIRED", "GRACE_PERIOD_EXPIRED", "REFUND", "REVOKE"]);

/**
 * Where a notification of `type` from Apple's `environment` applies here: the store it's kept under, and whether it may
 * only close a row that's already there (a Sandbox word that ends a subscription, once Sandbox isn't taken: Astra's
 * review, 9). Null: not taken here.
 */
export function noticeEnv(env: { ENVIRONMENT?: string; APPLE_ALLOW_SANDBOX?: string }, environment: string, type: string): { env: StoreEnv; closeOnly: boolean } | null {
  const taken = storeEnvOf(env, environment);
  if (taken) return { env: taken, closeOnly: false };
  return environment === "Sandbox" && CLOSING.has(type) ? { env: "sandbox", closeOnly: true } : null;
}

/**
 * The row after `w`, from the row as read (null: none yet), at `now`. Revisions 4 and 5, and Astra's review:
 * - a refund or revoke ends Pro, unless it's for a period older than the row's, or older than the latest decision
 *   about the same transaction (a REFUND_REVERSED signed after it);
 * - a refunded transaction stays refunded when it's sent again; a newer one (a resubscription) clears it;
 * - a notification moves forward only by the notifications' signedDate, the phone's transaction by the phone's, and a
 *   notification about an older period than the row's changes no status (7);
 * - a transaction never shortens the period, and one for a newer period means it renewed;
 * - Apple's billing grace holds until Apple says another, the period renews, or it expires or is revoked (6).
 */
export function nextApple(row: AppleFacts | null, w: AppleWord, now: number): AppleFacts {
  const { tx } = w;
  const phone = w.type === undefined;
  // plan 461: the interval its product sells (a product `ours` took is one of them)
  const own = appleIntervalOf(tx.productId) ?? row?.interval ?? "month";
  // each source's clock moves with its own words only (7)
  const signedAt = phone ? (row?.signedAt ?? 0) : Math.max(row?.signedAt ?? 0, w.signedAt);
  const txAt = phone ? Math.max(row?.txAt ?? 0, w.signedAt) : (row?.txAt ?? 0);
  const revoking = tx.revocationDate !== undefined || w.type === "REFUND" || w.type === "REVOKE";
  const reversing = w.type === "REFUND_REVERSED";
  // an older decision about the same transaction than the one kept: nothing (8)
  const staleDecision = (revoking || reversing) && row?.refund?.tx === tx.transactionId && w.signedAt < row.refund.at;
  if (revoking) {
    // a refund of an earlier period leaves the period paid for now as it is
    if (row && (tx.purchaseDate < row.periodStart || staleDecision)) return row;
    const periodStart = Math.max(tx.purchaseDate, row?.periodStart ?? 0);
    const periodEnd = Math.max(tx.expiresDate, row?.periodEnd ?? 0);
    return {
      status: row?.status ?? "expired",
      periodStart,
      periodEnd,
      interval: !row || tx.expiresDate >= row.periodEnd ? own : row.interval,
      revoked: w.type === "REVOKE" ? "revoke" : "refund",
      revokedTx: tx.transactionId,
      signedAt,
      txAt,
      grace: null,
      refund: { tx: tx.transactionId, at: w.signedAt },
      until: 0,
    };
  }
  if (staleDecision) return row!;
  // Apple took the refund back: the transaction it named gives Pro again, and the decision is kept (8)
  const reversed = reversing && row?.revokedTx === tx.transactionId;
  const refund = reversing ? { tx: tx.transactionId, at: w.signedAt } : (row?.refund ?? null);
  const newer = !row || tx.purchaseDate > row.periodStart;
  if (row?.revoked && !reversed) {
    // revision 12: a replay after a refund (the same transaction, or an older one) changes nothing
    if (tx.transactionId === row.revokedTx || !newer) return row;
  }
  // older than what its own source said last (out of order): nothing but the decision it carries.
  // A revoked row a newer transaction clears goes on whatever its date
  if (row && !row.revoked && w.signedAt < (phone ? row.txAt : row.signedAt)) return refund === row.refund ? row : { ...row, refund };
  // plan 461 (Codex review #1, #2): periods are ordered by when they were bought, then by when they end: a later purchase
  // is the period paid for now even when it ends sooner (a monthly after a refunded yearly, whichever word comes first),
  // and an earlier one never comes back over it, however long it ran (the refunded year sent again); the same purchase
  // ending later is an extension
  const older = !!row && (tx.purchaseDate < row.periodStart || (tx.purchaseDate === row.periodStart && tx.expiresDate < row.periodEnd));
  // a notification about an older period than the row's (the phone already sent the renewal): its status is stale (7)
  if (row && !phone && !row.revoked && older) return { ...row, signedAt, refund };
  // plan 461 (Codex critique #4): a newer purchase after a refund is the period paid for now, whole
  const resubscribed = !!row?.revoked && !reversed;
  const renewed = !row || resubscribed || tx.purchaseDate > row.periodStart || (tx.purchaseDate === row.periodStart && tx.expiresDate > row.periodEnd);
  const periodStart = renewed ? tx.purchaseDate : row.periodStart;
  const periodEnd = renewed ? tx.expiresDate : row.periodEnd;
  const interval = renewed ? own : row.interval;
  let status: AppleFacts["status"];
  // a renewal ends the grace; otherwise Apple's last word on it stands, or the one this carries
  let grace = renewed ? null : (row?.grace ?? null);
  if (w.renewal?.gracePeriodExpiresDate !== undefined) grace = w.renewal.gracePeriodExpiresDate;
  switch (w.type) {
    case "SUBSCRIBED":
    case "DID_RENEW":
      status = renewing(w, "active");
      break;
    case "DID_CHANGE_RENEWAL_STATUS":
      status = w.subtype === "AUTO_RENEW_DISABLED" ? "scheduled_cancel" : w.subtype === "AUTO_RENEW_ENABLED" ? "active" : renewing(w, row?.status ?? "active");
      break;
    case "DID_FAIL_TO_RENEW":
      status = "past_due";
      // Apple's own word on the grace: its date, or none (a failure with no grace period)
      grace = w.renewal?.gracePeriodExpiresDate ?? null;
      break;
    case "GRACE_PERIOD_EXPIRED":
    case "EXPIRED":
      status = "expired";
      break;
    default:
      // the phone's own transaction, or a notification that doesn't change the status (a price increase, an
      // extension): a newer period renewed it; otherwise the status stands (what Apple said of auto-renew last)
      if (renewed && row) status = "active";
      else if (!row) status = tx.expiresDate > now ? "active" : "expired";
      else status = row.revoked ? "active" : renewing(w, row.status === "expired" && tx.expiresDate > now ? "active" : row.status);
  }
  // a period already over by its own date (a late word) is no longer active, whatever was said
  if ((status === "active" || status === "scheduled_cancel") && untilOf(status, periodEnd, grace) <= now) status = "expired";
  if (status === "expired") grace = null;
  return { status, periodStart, periodEnd, interval, revoked: null, revokedTx: null, signedAt, txAt, grace, refund, until: untilOf(status, periodEnd, grace) };
}

/** Pro from this row now (an admin's suspension aside) */
export const appleGivesPro = (f: AppleFacts, now: number): boolean => !f.revoked && f.status !== "expired" && f.until > now;

/** a stored row's window again from Apple's latest word, its billing grace included (the admin's Undo End Pro: Astra's review, 13) */
export const appleUntil = (status: string, periodEnd: number, grace: number | null): number =>
  status === "active" || status === "scheduled_cancel" || status === "past_due" ? untilOf(status, periodEnd, grace) : 0;

/** the entitlement's `store` (revision 8): where the row's purchase is managed */
export const storeOf = (sub: { source: string }): "apple" | "web" => (sub.source === "apple" ? "apple" : "web");

/** revision 1: an App Store Sandbox purchase (TestFlight, App Review) runs Terno AI under a $1 guard */
export const SANDBOX_GUARD_MICROS = 1_000_000;

/** the month's AI guard for the row that makes the account Pro: its tier's (plan 308), a Sandbox purchase's $1 */
export const guardFor = (sub: { store_env?: string | null }, tierGuard: number): number => (sub.store_env === "sandbox" ? Math.min(SANDBOX_GUARD_MICROS, tierGuard) : tierGuard);
