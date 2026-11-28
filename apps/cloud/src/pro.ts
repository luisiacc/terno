import { signEntitlement } from "@terno/cloud-protocol";
import { resyncStale, type SubscriptionRow } from "./billing";
import type { Ctx } from "./context";
import { choosePro, type Eligibility } from "./eligibility";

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
  if (before.some((row) => row.source === "creem" && c.now - row.synced_at >= RESYNC_MS)) await resyncStale(c, before, RESYNC_MS);
  const best = choosePro((await read()).results, c.now);
  return best && { sub: best.row, elig: best.elig };
}

/** The AI guard's billing period for the row that makes the account Pro: its id, and when it ends. */
export interface Budget {
  period: string;
  end: number;
}

/**
 * Revision 10 of plan 298: a paid subscription's period is Creem's (its own dates). Plan 301 revision 3: a grant's is the
 * calendar month in UTC, ending at the month's end or the grant's, whichever is first, so a long grant gets $50 a month.
 */
export function budgetOf(pro: ProNow, now: number): Budget {
  const end = pro.sub.period_end ?? pro.elig.until;
  if (pro.sub.source !== "grant") return { period: `${pro.sub.id}:${pro.sub.period_start ?? 0}-${end}`, end };
  const d = new Date(now);
  const month = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  return { period: `${pro.sub.id}:${month}`, end: Math.min(end, Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)) };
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
