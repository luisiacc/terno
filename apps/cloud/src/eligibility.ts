import type { EntitlementPayload } from "@terno/cloud-protocol";

const DAY = 24 * 60 * 60_000;
/** Pro holds offline this long past an active period's end (plan 50 §3.4) */
export const GRACE_MS = 14 * DAY;
/** a failed renewal keeps Pro this long past the period's end (revision 2) */
export const PAST_DUE_MS = 7 * DAY;

export interface SubscriptionFacts {
  /** Creem's status ('granted' for a grant) */
  status: string;
  periodEnd: number | null;
  /** a refund or dispute ended it */
  revoked: boolean;
  /** plan 301: 'creem', or 'grant' when the admin gave it (absent: Creem's); plan 372: 'apple' */
  source?: string;
  /** plan 301: the admin ended it ("End Pro now"), apart from any refund */
  suspended?: boolean;
  /**
   * Plan 372: an App Store row's window, decided when Apple's signed word was verified (`apple/state.ts`: Apple's own
   * billing grace on a failed renewal, which the row's period doesn't say)
   */
  eligibleUntil?: number;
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
  if (sub.revoked || sub.suspended || sub.periodEnd === null) return null;
  // plan 301: Pro the admin gave, until its date: no grace, no renewal (the app says "Pro until …")
  if (sub.source === "grant") return { status: "active", until: sub.periodEnd, renews: false };
  // plan 372: bought through Apple, by the window stored with Apple's word (its statuses are the same three)
  if (sub.source === "apple") {
    if (sub.status !== "active" && sub.status !== "scheduled_cancel" && sub.status !== "past_due") return null;
    return { status: sub.status, until: sub.eligibleUntil ?? 0, renews: sub.status !== "scheduled_cancel" };
  }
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

/** Same kind: the one lasting longest; then the later period end, then the id (review #3: whatever the rows' order). */
function later<R extends ProRow>(a: { row: R; elig: Eligibility }, b: { row: R; elig: Eligibility }): boolean {
  if (a.elig.until !== b.elig.until) return a.elig.until > b.elig.until;
  if ((a.row.period_end ?? 0) !== (b.row.period_end ?? 0)) return (a.row.period_end ?? 0) > (b.row.period_end ?? 0);
  return a.row.id > b.row.id;
}

/** What the selector needs of a stored subscription row. */
export interface ProRow {
  id: string;
  status: string;
  period_end: number | null;
  revoked: string | null;
  source: string;
  suspended_at: number | null;
  /** plan 372: an Apple row's window (the others' is decided from their status and period) */
  eligible_until?: number;
  /** plan 372: where Apple sold it ('sandbox': TestFlight, App Review) */
  store_env?: string | null;
}

/** Astra's review, 9: what the environment takes now; `sandbox` is `apple/state.ts`'s `sandboxTaken(env)` */
export interface ProPolicy {
  sandbox: boolean;
}

export const factsOf = (row: ProRow): SubscriptionFacts => ({
  status: row.status,
  periodEnd: row.period_end,
  revoked: row.revoked !== null,
  source: row.source,
  suspended: row.suspended_at !== null,
  ...(row.source === "apple" ? { eligibleUntil: row.eligible_until ?? 0 } : {}),
});

/**
 * Plan 301 revisions 2 and 3: which of an account's rows makes it Pro now, for the entitlement, the relay's budget and
 * the admin page alike. A paid (Creem or Apple) subscription wins over a grant while it applies, so its period and $50 bucket
 * hold; among rows of one kind, the one that lasts longest. Plan 372 (Astra's review, 9): App Store Sandbox rows count only
 * under a policy that takes Sandbox.
 */
export function choosePro<R extends ProRow>(rows: readonly R[], now: number, policy: ProPolicy): { row: R; elig: Eligibility } | null {
  let best: { row: R; elig: Eligibility } | null = null;
  for (const row of rows) {
    // Astra's review, 9: a Sandbox purchase gives Pro only while this environment takes Sandbox
    if (row.source === "apple" && row.store_env === "sandbox" && !policy.sandbox) continue;
    const elig = eligibility(factsOf(row));
    if (!elig || now >= elig.until) continue;
    const paid = row.source !== "grant";
    const bestPaid = best !== null && best.row.source !== "grant";
    if (!best || (paid && !bestPaid) || (paid === bestPaid && later({ row, elig }, best))) best = { row, elig };
  }
  return best;
}
