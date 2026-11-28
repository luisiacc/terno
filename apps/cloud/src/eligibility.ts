import type { EntitlementPayload } from "@terno/cloud-protocol";

const DAY = 24 * 60 * 60_000;
/** Pro holds offline this long past an active period's end (plan 50 §3.4) */
export const GRACE_MS = 14 * DAY;
/** a failed renewal keeps Pro this long past the period's end (revision 2) */
export const PAST_DUE_MS = 7 * DAY;

export interface SubscriptionFacts {
  /** Creem's status */
  status: string;
  periodEnd: number | null;
  /** a refund or dispute ended it */
  revoked: boolean;
}

export interface Eligibility {
  status: EntitlementPayload["status"];
  /** Pro until then (ms): redemption, minting and the relay all ask `now < until`; a token's graceUntil */
  until: number;
  renews: boolean;
}

/**
 * Revision 2's one rule, for redemption, minting and the relay: active; scheduled_cancel until the period ends;
 * past_due for at most 7 days past the period's end. Never trialing (no trial, plan 85 decision 12), never anything
 * refunded or disputed, never a subscription without a known period.
 */
export function eligibility(sub: SubscriptionFacts): Eligibility | null {
  if (sub.revoked || sub.periodEnd === null) return null;
  switch (sub.status) {
    case "active":
      return { status: "active", until: sub.periodEnd + GRACE_MS, renews: true };
    case "scheduled_cancel":
      return { status: "scheduled_cancel", until: sub.periodEnd, renews: false };
    case "past_due":
      return { status: "past_due", until: sub.periodEnd + PAST_DUE_MS, renews: true };
    default:
      return null;
  }
}
