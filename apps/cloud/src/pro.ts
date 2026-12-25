import { signEntitlement, type ProInterval } from "@terno/cloud-protocol";
import { needsResync, resyncStale, type SubscriptionRow } from "./billing";
import type { Ctx } from "./context";
import { sandboxTaken, storeOf } from "./apple/state";
import { choosePro, type Eligibility } from "./eligibility";
import { monthOf } from "./months";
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
  const best = choosePro(rows, c.now, { sandbox: sandboxTaken(c.env) });
  return best && { sub: best.row, elig: best.elig };
}

/**
 * Pro from the rows as stored, for the relay and its credential (plan 550). Creem is asked again only on the way to
 * refusing (a renewal the rows haven't heard of yet). `resync`: Pro, on a row due to be read again; the relay does that
 * after its answer has started, never before it. Never for the entitlement, whose token outlasts the rows (`proFor`).
 */
export async function proNow(c: Ctx, accountId: string, subs: SubscriptionRow[]): Promise<{ pro: ProNow; resync: boolean } | null> {
  const isStale = (row: SubscriptionRow) => needsResync(row, c.now, RESYNC_MS);
  const best = choosePro(subs, c.now, { sandbox: sandboxTaken(c.env) });
  if (best) return { pro: { sub: best.row, elig: best.elig }, resync: subs.some(isStale) };
  const fresh = subs.some(isStale) ? await proFor(c, accountId) : null;
  return fresh && { pro: fresh, resync: false };
}

/**
 * Plan 372 (Astra's review, 5): whether the account pays for Pro now through one of `sources` ('creem': terno.app,
 * 'apple': the App Store), on the rows as stored. A grant isn't paying: it never stops a purchase.
 */
export async function paysThrough(c: Ctx, accountId: string, sources: readonly string[]): Promise<boolean> {
  const rows = (await c.env.DB.prepare("SELECT * FROM subscriptions WHERE account_id = ?").bind(accountId).all<SubscriptionRow>()).results;
  return choosePro(rows.filter((r) => sources.includes(r.source)), c.now, { sandbox: sandboxTaken(c.env) }) !== null;
}

/** The AI guard's billing period for the row that makes the account Pro: its id, and when it ends. */
export interface Budget {
  period: string;
  end: number;
}

/**
 * Revision 10 of plan 298: a paid subscription's period is Creem's (its own dates). Plan 301 revision 3: a grant's is the
 * calendar month in UTC, ending at the month's end or the grant's, whichever is first, so a long grant gets $50 a month.
 * Plan 307: a yearly subscription's year is cut into months from its own start (its day and time each month, the month's
 * last day where it has no such day: a Jan 31 start runs to Feb 28 or 29, then Mar 31), so it gets $50 a month too.
 * Past the year's end, while a renewal isn't known yet (grace), the last month stays the one counting.
 */
export function budgetOf(pro: ProNow, now: number): Budget {
  const end = pro.sub.period_end ?? pro.elig.until;
  const start = pro.sub.period_start;
  if (pro.sub.source !== "grant" && !yearly(pro.sub)) return { period: `${pro.sub.id}:${start ?? 0}-${end}`, end };
  // a yearly subscription with no start Creem gave: by calendar month, as a grant
  if (pro.sub.source !== "grant" && start != null) {
    const [from, to] = monthOf(start, end, now);
    return { period: `${pro.sub.id}:${from}-${to}`, end: to };
  }
  // past the period's end (a renewal not heard of yet), its last month still counts (Codex review #6: never a fresh one)
  const d = new Date(Math.min(now, end - 1));
  const month = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  return { period: `${pro.sub.id}:${month}`, end: Math.min(end, Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)) };
}

/** a period longer than this is cut into months even when its interval wasn't stored (a row from before plan 307) */
const LONG_PERIOD_MS = 45 * 24 * 60 * 60_000;

/** Plan 307: billed yearly, by its product (stored), else by a period too long to be a month. */
function yearly(sub: SubscriptionRow): boolean {
  if (sub.interval === "year") return true;
  if (sub.interval === "month") return false;
  return sub.period_start != null && sub.period_end != null && sub.period_end - sub.period_start > LONG_PERIOD_MS;
}

/** plan 308: how a subscription is billed */
export const intervalOf = (sub: SubscriptionRow): ProInterval => (yearly(sub) ? "year" : "month");

/** plan 372: where a paid subscription was bought, as the entitlement says it */
/** The signed entitlement for an account that's Pro now (plan 298 §2): grace capped by eligibility. */
export async function mint(c: Ctx, accountId: string, pro: ProNow): Promise<string> {
  return signEntitlement(
    {
      v: 1,
      keyId: c.env.SIGNING_KEY_ID,
      accountId,
      plan: "pro",
      // plan 308: the tier (a grant, or a row from before plan 308: Pro); installed apps ignore it and keep Pro's access
      tierId: pro.sub.tier ?? "pro",
      // plan 308: how a paid subscription is billed, so the app offers an upgrade in that interval (a grant has none);
      // plan 372 revision 8: and where it was bought, so the app sends the person there to manage it
      ...(pro.sub.source !== "grant" ? { interval: intervalOf(pro.sub), store: storeOf(pro.sub) } : {}),
      status: pro.elig.status,
      periodEnd: pro.sub.period_end ?? pro.elig.until,
      graceUntil: pro.elig.until,
      renews: pro.elig.renews,
      issuedAt: c.now,
    },
    c.env.SIGNING_KEY,
  );
}
