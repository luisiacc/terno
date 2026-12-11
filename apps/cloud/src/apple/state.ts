import { APPLE_BUNDLE_ID, APPLE_PRO_PRODUCT } from "@terno/cloud-protocol";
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

/** Terno Pro, for this app: the bundle and the product, as the server sells them */
export const ours = (tx: Pick<AppleTransaction, "bundleId" | "productId">): boolean => tx.bundleId === APPLE_BUNDLE_ID && tx.productId === APPLE_PRO_PRODUCT;

/** What a row holds of Apple's word (the columns this plan writes). */
export interface AppleFacts {
  status: "active" | "scheduled_cancel" | "past_due" | "expired";
  periodStart: number;
  periodEnd: number;
  /** a refund ('refund') or Family Sharing's revoke ('revoke') took it back */
  revoked: string | null;
  /** …and which transaction: replaying it never brings Pro back, a newer one (a resubscription) does */
  revokedTx: string | null;
  /** the newest App Store word applied (its signedDate): an older one changes nothing */
  signedAt: number;
  /** Pro until then (before an admin's suspension): the row's eligible_until */
  until: number;
}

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

/** revision 5: Pro's window for a status, Creem's grace on an active one, Apple's own on a failed renewal */
export function untilOf(status: AppleFacts["status"], periodEnd: number, grace: number | null): number {
  switch (status) {
    case "active":
      return periodEnd + GRACE_MS;
    case "scheduled_cancel":
      return periodEnd;
    case "past_due":
      return Math.max(grace ?? periodEnd, periodEnd);
    case "expired":
      return 0;
  }
}

const renewing = (w: AppleWord, otherwise: AppleFacts["status"]): AppleFacts["status"] => (w.renewal?.autoRenewStatus === 0 ? "scheduled_cancel" : w.renewal?.autoRenewStatus === 1 ? "active" : otherwise);

/**
 * The row after `w`, from the row as read (null: none yet), at `now`. Revision 4 and 5:
 * - a refund or revoke ends Pro whatever the order it arrives in, unless it's for a period older than the row's;
 * - a refunded transaction stays refunded when it's sent again; a newer one (a resubscription) clears it;
 * - anything else moves forward only, by signedDate;
 * - a transaction never shortens the period, and one for a newer period means it renewed.
 */
export function nextApple(row: AppleFacts | null, w: AppleWord, now: number): AppleFacts {
  const { tx } = w;
  const revoking = tx.revocationDate !== undefined || w.type === "REFUND" || w.type === "REVOKE";
  const newer = !row || tx.purchaseDate > row.periodStart;
  if (revoking) {
    // a refund of an earlier period leaves the period paid for now as it is
    if (row && tx.purchaseDate < row.periodStart) return row;
    const periodStart = Math.max(tx.purchaseDate, row?.periodStart ?? 0);
    const periodEnd = Math.max(tx.expiresDate, row?.periodEnd ?? 0);
    return { status: row?.status ?? "expired", periodStart, periodEnd, revoked: w.type === "REVOKE" ? "revoke" : "refund", revokedTx: tx.transactionId, signedAt: Math.max(row?.signedAt ?? 0, w.signedAt), until: 0 };
  }
  // Apple took the refund back: the transaction it named gives Pro again
  const reversed = w.type === "REFUND_REVERSED" && row?.revokedTx === tx.transactionId;
  if (row?.revoked && !reversed) {
    // revision 12: a replay after a refund (the same transaction, or an older one) changes nothing
    if (tx.transactionId === row.revokedTx || !newer) return row;
  }
  // older than what's applied: nothing (out of order). A revoked row a newer transaction clears goes on whatever its date
  if (row && !row.revoked && w.signedAt < row.signedAt) return row;
  const renewed = !row || tx.expiresDate > row.periodEnd;
  const periodStart = renewed ? tx.purchaseDate : row.periodStart;
  const periodEnd = renewed ? tx.expiresDate : row.periodEnd;
  let status: AppleFacts["status"];
  let grace: number | null = null;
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
  if ((status === "active" || status === "scheduled_cancel") && periodEnd + (status === "active" ? GRACE_MS : 0) <= now) status = "expired";
  return { status, periodStart, periodEnd, revoked: null, revokedTx: null, signedAt: Math.max(row?.signedAt ?? 0, w.signedAt), until: untilOf(status, periodEnd, grace) };
}

/** Pro from this row now (an admin's suspension aside) */
export const appleGivesPro = (f: AppleFacts, now: number): boolean => !f.revoked && f.status !== "expired" && f.until > now;

/** a stored row's window again, Apple's billing grace aside (the admin's Undo End Pro) */
export const appleUntil = (status: string, periodEnd: number): number =>
  status === "active" || status === "scheduled_cancel" || status === "past_due" ? untilOf(status, periodEnd, null) : 0;

/** the entitlement's `store` (revision 8): where the row's purchase is managed */
export const storeOf = (sub: { source: string }): "apple" | "web" => (sub.source === "apple" ? "apple" : "web");

/** revision 1: an App Store Sandbox purchase (TestFlight, App Review) runs Terno AI under a $1 guard */
export const SANDBOX_GUARD_MICROS = 1_000_000;

/** the month's AI guard for the row that makes the account Pro: its tier's (plan 308), a Sandbox purchase's $1 */
export const guardFor = (sub: { store_env?: string | null }, tierGuard: number): number => (sub.store_env === "sandbox" ? Math.min(SANDBOX_GUARD_MICROS, tierGuard) : tierGuard);
