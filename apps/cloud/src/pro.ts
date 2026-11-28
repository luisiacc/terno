import { signEntitlement } from "@terno/cloud-protocol";
import { resyncStale, type SubscriptionRow } from "./billing";
import type { Ctx } from "./context";
import { eligibility, type Eligibility } from "./eligibility";

/** a linked subscription is re-read from Creem when older than this before Pro is decided for an account */
export const RESYNC_MS = 10 * 60_000;

export interface ProNow {
  sub: SubscriptionRow;
  elig: Eligibility;
}

/** The account's best eligible subscription now (revision 2's rule, on fresh state), or null: not Pro. */
export async function proFor(c: Ctx, accountId: string): Promise<ProNow | null> {
  const read = () => c.env.DB.prepare("SELECT * FROM subscriptions WHERE account_id = ?").bind(accountId).all<SubscriptionRow>();
  const before = (await read()).results;
  if (before.some((row) => c.now - row.synced_at >= RESYNC_MS)) await resyncStale(c, before, RESYNC_MS);
  let best: ProNow | null = null;
  for (const sub of (await read()).results) {
    const elig = eligibility({ status: sub.status, periodEnd: sub.period_end, revoked: sub.revoked !== null });
    if (elig && c.now < elig.until && (!best || elig.until > best.elig.until)) best = { sub, elig };
  }
  return best;
}

/** The signed entitlement for an account that's Pro now (plan 298 §2): grace capped by eligibility. */
export async function mint(c: Ctx, accountId: string, pro: ProNow): Promise<string> {
  return signEntitlement(
    {
      v: 1,
      keyId: c.env.SIGNING_KEY_ID,
      accountId,
      plan: "pro",
      status: pro.elig.status,
      periodEnd: pro.sub.period_end ?? pro.elig.until,
      graceUntil: pro.elig.until,
      renews: pro.elig.renews,
      issuedAt: c.now,
    },
    c.env.SIGNING_KEY,
  );
}
