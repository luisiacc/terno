import { changeRequest } from "@terno/cloud-protocol";
import { requireSession } from "./auth";
import { fetchSubscription, writeSubscription, type SubscriptionRow } from "./billing";
import { catalogOf, higherOffered, sellingProduct, tierById } from "./catalog";
import type { Ctx } from "./context";
import { CreemError } from "./creem";
import { json, readJson, Refusal } from "./http";
import { intervalOf, mint, proFor } from "./pro";

/** a change left open longer than this (a Worker lost mid-call) is settled from what Creem says, then may be tried again */
export const CHANGE_STALE_MS = 2 * 60_000;
const refused = () => new Refusal("change_refused", 409);

/**
 * `POST /v1/subscription/change` (session, plan 308): the account's subscription moved to a higher tier, in the same
 * interval, through Creem's change API (the prorated difference charged now, as the app said before the click). Never a
 * second checkout, which would bill twice:
 * - only an active Creem subscription of this account, to a tier offered above its own, on the catalog the app showed;
 * - one change at a time per subscription (an open `tier_changes` row is the lock); a lost answer is settled from what
 *   Creem says before anything is tried again, so a charge Creem took is never asked for twice;
 * - a purchase paid on this install and not yet confirmed blocks it (that one comes first);
 * - the subscription is read back from Creem and its id, customer and product verified before success is said.
 * Answers the new entitlement, which names the new tier.
 */
export async function changePlan(c: Ctx): Promise<Response> {
  const { accountId, installId } = await requireSession(c);
  const asked = await readJson(c.req, changeRequest);
  const db = c.env.DB;
  const cat = await catalogOf(c);
  if (asked.revision !== cat.revision) throw new Refusal("offer_changed", 409);
  const pro = await proFor(c, accountId);
  if (!pro || pro.sub.source !== "creem" || pro.sub.revoked || pro.sub.suspended_at || pro.sub.status !== "active" || !pro.sub.customer_id) throw refused();
  const sub = pro.sub;
  const interval = intervalOf(sub);
  // Codex code review #1: the price shown was for this interval, or nothing is charged
  if (asked.interval && asked.interval !== interval) throw refused();
  const target = tierById(cat, asked.tier);
  if (!target || !higherOffered(cat, sub.tier).some((t) => t.id === target.id)) throw refused();
  const product = sellingProduct(cat, target.id, interval);
  // the tier isn't sold in this subscription's interval (yearly to monthly isn't a change this makes)
  if (!product) throw new Refusal("unavailable", 503);
  // (Codex code review #9: only one that can still be redeemed; an expired one never blocks)
  const waiting = await db.prepare("SELECT 1 FROM claims WHERE install_id = ? AND status = 'paid' AND expires_at > ? LIMIT 1").bind(installId, c.now).first();
  if (waiting) throw refused();

  // the lock: one open change per subscription; an open one is settled from Creem first
  const open = await db.prepare("SELECT * FROM tier_changes WHERE subscription_id = ? AND state = 'started'").bind(sub.id).first<{ id: number; to_product: string; created_at: number }>();
  if (open) {
    const now = await fetchSubscription(c, sub.id).catch(() => null);
    if (now?.product === open.to_product) {
      await db.batch([...writeSubscription(c, now, null), db.prepare("UPDATE tier_changes SET state = 'done', updated_at = ? WHERE id = ?").bind(c.now, open.id)]);
      // Codex code review #3: success only for the change asked for now; another one settled is said as a refusal (the
      // app's next refresh shows the plan it's on)
      if (open.to_product === product.productId) return answer(c, accountId);
      throw refused();
    }
    // Codex code review #2: released only on Creem's word, after long enough that the call that may have charged is over:
    // an unreadable Creem keeps it locked, whatever its age
    if (!now || c.now - open.created_at < CHANGE_STALE_MS) throw refused();
    await db.prepare("UPDATE tier_changes SET state = 'failed', updated_at = ? WHERE id = ? AND state = 'started'").bind(c.now, open.id).run();
  }
  const lock = await db
    .prepare("INSERT INTO tier_changes (subscription_id, account_id, from_product, to_product, state, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, 'started', ?5, ?5) ON CONFLICT DO NOTHING RETURNING id")
    .bind(sub.id, accountId, currentProduct(sub), product.productId, c.now)
    .first<{ id: number }>();
  if (!lock) throw refused();
  // Codex code review #3: under the lock, the subscription is still the one judged above (a change that finished in
  // between moved it: this one could otherwise send it down)
  const held = await proFor(c, accountId);
  if (!held || held.sub.id !== sub.id || held.sub.tier !== sub.tier || held.sub.creem_updated_at !== sub.creem_updated_at || held.sub.status !== "active") {
    await db.prepare("UPDATE tier_changes SET state = 'failed', updated_at = ? WHERE id = ?").bind(c.now, lock.id).run();
    throw refused();
  }

  let unclear = false;
  let declined = false;
  try {
    await c.creem.upgradeSubscription(sub.id, product.productId);
  } catch (error) {
    if (!(error instanceof CreemError)) throw error;
    // no answer, or a failure on Creem's side: what Creem did is read back below, never assumed. Creem's own refusal (a
    // 4xx other than a timeout or a rate limit) charged nothing
    declined = error.status >= 400 && error.status < 500 && error.status !== 408 && error.status !== 429;
    unclear = !declined;
    c.notes.push("creem_failed");
  }
  let after;
  try {
    after = await fetchSubscription(c, sub.id);
  } catch (error) {
    if (!(error instanceof CreemError)) throw error;
    // left open: the next try settles it from Creem (it may have charged)
    throw new Refusal("upstream", 502);
  }
  // Codex code review #2: the call went unanswered and Creem still shows the old product: it stays locked, and a try after
  // `CHANGE_STALE_MS` settles it from Creem, so a charge that lands late is never asked for twice
  if (unclear && after && after.id === sub.id && after.product !== product.productId) throw refused();
  if (!after || after.id !== sub.id || after.customer !== sub.customer_id || after.product !== product.productId) {
    await db.prepare("UPDATE tier_changes SET state = 'failed', updated_at = ? WHERE id = ?").bind(c.now, lock.id).run();
    if (after && after.product === product.productId) c.notes.push("creem_mismatch");
    throw declined ? refused() : new Refusal("upstream", 502);
  }
  await db.batch([...writeSubscription(c, after, null), db.prepare("UPDATE tier_changes SET state = 'done', updated_at = ? WHERE id = ?").bind(c.now, lock.id)]);
  return answer(c, accountId);
}

/** the product the subscription is on now, as far as it's stored (for the change's record) */
function currentProduct(sub: SubscriptionRow): string {
  return `${sub.tier ?? "pro"}:${intervalOf(sub)}`;
}

async function answer(c: Ctx, accountId: string): Promise<Response> {
  const pro = await proFor(c, accountId);
  if (!pro) throw refused();
  return json({ token: await mint(c, accountId, pro) });
}
