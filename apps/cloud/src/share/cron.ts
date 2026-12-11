/**
 * Plan 320 §3.3: the daily cron. An account's share object goes 180 days after its last use under Pro (`pro_seen_at`,
 * so a refund or suspension counts from then, not that night), unless the account is Pro now; the object first, then
 * its row, so a failure leaves the row for the next night. Accounts without a row are never touched.
 */
import { PRO_RETENTION_MS } from "@terno/cloud-protocol";
import type { SubscriptionRow } from "../billing";
import { sandboxTaken } from "../apple/state";
import { choosePro } from "../eligibility";
import type { Env } from "../env";
import { shareObject } from "./routes";

/** accounts looked at per run; the rest wait for the next night */
const PER_RUN = 500;

export async function sweepShareObjects(env: Env, now: number): Promise<{ deleted: number }> {
  const db = env.DB;
  const lapsed = (await db.prepare("SELECT account_id FROM share_objects WHERE pro_seen_at < ? ORDER BY pro_seen_at LIMIT ?").bind(now - PRO_RETENTION_MS, PER_RUN).all<{ account_id: string }>()).results;
  let deleted = 0;
  for (const { account_id: accountId } of lapsed) {
    const subs = (await db.prepare("SELECT * FROM subscriptions WHERE account_id = ?").bind(accountId).all<SubscriptionRow>()).results;
    if (choosePro(subs, now, { sandbox: sandboxTaken(env) })) {
      // Pro now: its use counts from tonight
      await db.prepare("UPDATE share_objects SET pro_seen_at = ? WHERE account_id = ?").bind(now, accountId).run();
      continue;
    }
    await shareObject(env, accountId).wipe();
    await db.prepare("DELETE FROM share_objects WHERE account_id = ? AND pro_seen_at < ?").bind(accountId, now - PRO_RETENTION_MS).run();
    deleted++;
  }
  return { deleted };
}
