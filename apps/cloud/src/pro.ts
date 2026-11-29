import { signEntitlement } from "@terno/cloud-protocol";
import { needsResync, resyncStale, type SubscriptionRow } from "./billing";
import type { Ctx } from "./context";
import { choosePro, type Eligibility } from "./eligibility";
import { reportError } from "./report";

/** a linked subscription is re-read from Creem when older than this before Pro is decided for an account */
export const RESYNC_MS = 10 * 60_000;

export interface ProNow {
  sub: SubscriptionRow;
  elig: Eligibility;
}

/** how long a Pro decision waits for Creem before deciding on the stored rows (review 2026-11-28, Fable #3) */
export const RESYNC_WAIT_MS = 3_000;

/**
 * The account's best eligible subscription now (revision 2's rule, on fresh state), or null: not Pro. Stale rows are
 * read again from Creem first, but waited for at most `RESYNC_WAIT_MS`: a healthy Creem gives the exact answer, a slow
 * or hung one never holds the app up (the decision is then the stored rows', and the re-read finishes after the answer).
 */
export async function proFor(c: Ctx, accountId: string): Promise<ProNow | null> {
  const read = async () => (await c.env.DB.prepare("SELECT * FROM subscriptions WHERE account_id = ?").bind(accountId).all<SubscriptionRow>()).results;
  let rows = await read();
  if (rows.some((row) => needsResync(row, c.now, RESYNC_MS))) {
    const resync = resyncStale(c, rows, RESYNC_MS).then(
      () => true,
      (error: unknown) => reportError(c, error, "resync").then(() => true),
    );
    c.exec.waitUntil(resync);
    const done = await Promise.race([resync, new Promise<false>((r) => setTimeout(() => r(false), RESYNC_WAIT_MS))]);
    if (done) rows = await read();
    else c.notes.push("creem_failed");
  }
  const best = choosePro(rows, c.now);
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
