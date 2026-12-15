/**
 * Plan 301: the admin's actions. Each is named, needs a reason, and runs as one batch with its log row; a conditional
 * change logs only when it happened (`changes()` of the statement before, inside the same transaction).
 */
import { appleIntervalOf, codeRequest } from "@terno/cloud-protocol";
import { appleExtraOf, appleUntil, sandboxTaken } from "../apple/state";
import { BILLING_SQL, claimPayment, FINAL, fetchSubscription, writeSubscription, type ClaimRow, type SubscriptionRow } from "../billing";
import { redeemStatements } from "../claims";
import type { Ctx } from "../context";
import { CreemError, revocationOf, type CreemSubscription } from "../creem";
import { randomId } from "../crypto";
import { choosePro, eligibility, factsOf } from "../eligibility";
import { isStandIn } from "../codes";
import { budgetOf } from "../pro";
import { unproven, type AccountRow } from "./read";

// plan 349: set_email, restore and check_claim; move_grant moves a Creem subscription too (its id kept for the log)
export const ACTIONS = ["grant", "end", "undo_end", "move_grant", "give_claim", "sign_out", "lift", "resync", "set_email", "restore", "check_claim"] as const;
export type ActionName = (typeof ACTIONS)[number];

/** Something the admin should read: the action did nothing. Its words are fixed here, never what was posted. */
export class AdminError extends Error {}

/** Where to go after an action: the account it touched (none: a purchase nobody holds), and its log row. */
export interface ActionDone {
  accountId: string | null;
  logId: number;
}

const DAY = 24 * 60 * 60_000;
/** the longest a grant may run */
const GRANT_MAX_MS = 5 * 365 * DAY;

interface Input {
  get(name: string): string;
}

export function inputOf(form: FormData): Input {
  return { get: (name) => String(form.get(name) ?? "").trim().slice(0, 1000) };
}

function reasonOf(input: Input): string {
  const reason = input.get("reason");
  if (reason.length < 3) throw new AdminError("Write a reason (it goes to the log).");
  return reason.slice(0, 500);
}

/** An address as sign-in normalizes it, so its owner can sign in to the account later. */
function emailOf(input: Input): string {
  const parsed = codeRequest.safeParse({ email: input.get("email") });
  // plan 349: a stand-in (`.invalid`, RFC 2606) is nobody's mailbox
  if (!parsed.success || isStandIn(parsed.data.email)) throw new AdminError("That isn't an email address.");
  return parsed.data.email;
}

/** Plan 349: a subscription as Creem has it now, for an action that must not act on what was last stored. */
async function fromCreem(c: Ctx, id: string): Promise<CreemSubscription> {
  try {
    const sub = await fetchSubscription(c, id);
    if (!sub) throw new AdminError("Creem doesn't know that subscription as Terno's in this mode.");
    return sub;
  } catch (error) {
    if (!(error instanceof CreemError)) throw error;
    throw new AdminError(error.status === 404 ? "Creem has no such subscription." : "Creem didn't answer. Try again in a minute.");
  }
}


async function subscription(c: Ctx, id: string): Promise<SubscriptionRow> {
  const row = await c.env.DB.prepare("SELECT * FROM subscriptions WHERE id = ?").bind(id).first<SubscriptionRow>();
  if (!row) throw new AdminError("There's no such subscription.");
  return row;
}

async function account(c: Ctx, id: string): Promise<string> {
  const row = await c.env.DB.prepare("SELECT id FROM accounts WHERE id = ?").bind(id).first<{ id: string }>();
  if (!row) throw new AdminError("There's no such account.");
  return row.id;
}

/** The account for an address, made when there's none (its owner signs in to it with a code later). */
async function accountFor(c: Ctx, email: string): Promise<string> {
  const db = c.env.DB;
  await db.prepare("INSERT INTO accounts (id, email, created_at) VALUES (?, ?, ?) ON CONFLICT(email) DO NOTHING").bind(randomId("acct"), email, c.now).run();
  const row = await db.prepare("SELECT id FROM accounts WHERE email = ?").bind(email).first<{ id: string }>();
  if (!row) throw new Error("account missing after insert");
  return row.id;
}

interface LogRow {
  action: ActionName;
  accountId: string;
  subject: string | null;
  reason: string;
  detail?: Record<string, unknown>;
}

/** The log row; with `ifChanged`, only when the statement before it changed exactly that many rows (true: one). */
function logStatement(c: Ctx, row: Omit<LogRow, "accountId"> & { accountId: string | null }, ifChanged: boolean | number = false): D1PreparedStatement {
  const rows = ifChanged === true ? 1 : ifChanged;
  return c.env.DB.prepare(
    `INSERT INTO admin_actions (at, action, account_id, subject, reason, detail) SELECT ?1, ?2, ?3, ?4, ?5, ?6 ${rows ? `WHERE changes() = ${Number(rows)}` : ""} RETURNING id`,
  ).bind(c.now, row.action, row.accountId, row.subject, row.reason, row.detail ? JSON.stringify(row.detail) : null);
}

/** plan 349: whether an account (an SQL expression for its id) has Pro now, by its stored rows; `?5` is the time now */
const HAS_PRO = (id: string) => `EXISTS (SELECT 1 FROM subscriptions s WHERE s.account_id = ${id} AND s.eligible_until > ?5)`;

/** Runs the batch; the log row's id (the last statement's, or `logAt`'s), or the admin's error when the change didn't apply. */
async function commit(c: Ctx, statements: D1PreparedStatement[], accountId: string | null, notApplied: string, logAt = statements.length - 1): Promise<ActionDone> {
  const results = await c.env.DB.batch<{ id: number }>(statements);
  const logId = results[logAt]?.results[0]?.id;
  if (logId === undefined) throw new AdminError(notApplied);
  return { accountId, logId };
}

/** `YYYY-MM-DD` → the last moment of that day in UTC (review #10: shown as that day, not the next) */
function untilOf(input: Input, now: number): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(input.get("until"));
  if (!m) throw new AdminError("Pick the date Pro lasts until.");
  const end = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + 1) - 1;
  if (!Number.isFinite(end) || end <= now) throw new AdminError("The date has to be in the future.");
  if (end > now + GRANT_MAX_MS) throw new AdminError("A grant can last at most five years.");
  return end;
}

export async function runAction(c: Ctx, name: string, input: Input): Promise<ActionDone> {
  if (!(ACTIONS as readonly string[]).includes(name)) throw new AdminError("Unknown action.");
  const reason = reasonOf(input);
  const db = c.env.DB;
  switch (name as ActionName) {
    case "grant": {
      const accountId = await account(c, input.get("account"));
      const until = untilOf(input, c.now);
      const id = randomId("grant");
      return commit(
        c,
        [
          db
            .prepare(
              `INSERT INTO subscriptions (id, claim_id, account_id, customer_id, status, period_start, period_end, creem_updated_at, eligible_until, revoked, synced_at, source)
               VALUES (?1, NULL, ?2, NULL, 'granted', ?3, ?4, 0, ?4, NULL, ?3, 'grant')`,
            )
            .bind(id, accountId, c.now, until),
          logStatement(c, { action: "grant", accountId, subject: id, reason, detail: { until } }),
        ],
        accountId,
        "Pro wasn't given.",
      );
    }
    case "end": {
      const row = await subscription(c, input.get("subscription"));
      if (!row.account_id) throw new AdminError("That subscription isn't linked to an account.");
      return commit(
        c,
        [
          db.prepare("UPDATE subscriptions SET suspended_at = ?1, eligible_until = 0 WHERE id = ?2 AND suspended_at IS NULL").bind(c.now, row.id),
          logStatement(c, { action: "end", accountId: row.account_id, subject: row.id, reason }, true),
        ],
        row.account_id,
        "Pro was already ended there.",
      );
    }
    case "undo_end": {
      const row = await subscription(c, input.get("subscription"));
      if (!row.account_id) throw new AdminError("That subscription isn't linked to an account.");
      if (row.suspended_at === null) throw new AdminError("Pro wasn't ended there by the admin.");
      // the rule again, without the suspension (a refund or dispute still counts); plan 372: an App Store row's window
      // went with the suspension, so it's worked out again from Apple's latest word, its billing grace included, which
      // the row keeps apart from the suspension (Astra's review, 13)
      const until = row.source === "apple" ? (row.revoked ? 0 : appleUntil(row.status, row.period_end ?? 0, appleExtraOf(row.apple_facts).grace)) : (eligibility({ ...factsOf(row), suspended: false })?.until ?? 0);
      return commit(
        c,
        [
          // review #1: only over the row as it was read (a renewal or refund since then: try again)
          db
            .prepare("UPDATE subscriptions SET suspended_at = NULL, eligible_until = ?1 WHERE id = ?2 AND suspended_at = ?3 AND creem_updated_at = ?4 AND revoked IS ?5 AND status = ?6 AND period_end IS ?7 AND apple_facts IS ?8")
            .bind(until, row.id, row.suspended_at, row.creem_updated_at, row.revoked, row.status, row.period_end, row.apple_facts ?? null),
          logStatement(c, { action: "undo_end", accountId: row.account_id, subject: row.id, reason }, true),
        ],
        row.account_id,
        "The subscription changed while this was open. Look again and retry.",
      );
    }
    case "move_grant": {
      const row = await subscription(c, input.get("subscription"));
      const from = row.account_id;
      if (row.source === "grant" && !from) throw new AdminError("That grant isn't linked to an account.");
      const email = emailOf(input);
      // plan 349 (supersedes plan 301 revision 6): a Creem subscription moves too, with its purchases, so renewals, receipts
      // and the portal follow it. The portal is the Creem customer's (plan 298's portal_shared): the customer's
      // subscriptions on this account move together, and a customer split across accounts is refused (Codex critique #4)
      // plan 372: an App Store subscription moves alone (Apple bills it, there's no Creem customer to keep together)
      let ids = [row.id];
      if (row.source === "creem") {
        if (!row.customer_id) throw new AdminError("That subscription has no Creem customer stored. Read it again from Creem first.");
        const same = (await db.prepare("SELECT id, account_id, status FROM subscriptions WHERE customer_id = ?").bind(row.customer_id).all<{ id: string; account_id: string | null; status: string }>()).results;
        // one ended for good elsewhere doesn't block (the portal ignores it too)
        if (same.some((s) => s.account_id !== null && s.account_id !== from && !FINAL.has(s.status))) throw new AdminError("That Creem customer pays for Pro on another account too. Settle that in Creem first (cancel one), then move.");
        ids = same.filter((s) => s.account_id === from).map((s) => s.id);
        if (!ids.includes(row.id)) throw new AdminError("The subscription changed while this was open. Look again and retry.");
      }
      const existing = await db.prepare("SELECT id FROM accounts WHERE email = ?").bind(email).first<{ id: string }>();
      if (existing && existing.id === from) throw new AdminError("That's already this subscription's account.");
      if (existing && row.source === "creem") {
        const other = await db
          .prepare(`SELECT 1 FROM subscriptions WHERE account_id = ? AND source = 'creem' AND customer_id IS NOT ? AND status IN ${BILLING_SQL} AND revoked IS NULL LIMIT 1`)
          .bind(existing.id, row.customer_id)
          .first();
        if (other) throw new AdminError("That address's account already pays through another Creem customer. Cancel one of them in Creem first.");
      }
      const to = existing?.id ?? (await accountFor(c, email));
      const list = ids.map((_, i) => `?${i + 4}`).join(", ");
      const moved = `EXISTS (SELECT 1 FROM subscriptions WHERE id = ?1 AND account_id = ?2)`;
      // the AI guard: the destination's period starts fresh (a runaway guard, not an allowance: Codex critique #6)
      const detail = { from, to, subscriptions: ids };
      return commit(
        c,
        [
          // every write gated on the move having happened over the rows as read (Codex critique #5)
          // Codex code review #4: the whole group as read, or nothing (a sibling redeemed meanwhile)
          db
            .prepare(`UPDATE subscriptions SET account_id = ?2 WHERE id IN (${list}) AND account_id IS ?3 AND (SELECT COUNT(*) FROM subscriptions WHERE id IN (${list}) AND account_id IS ?3) = ${ids.length}`)
            .bind(row.id, to, from, ...ids),
          logStatement(c, { action: "move_grant", accountId: to, subject: row.id, reason, detail }, ids.length),
          ...(from ? [db.prepare(`INSERT INTO admin_actions (at, action, account_id, subject, reason, detail) SELECT ?3, 'move_grant', ?4, ?1, ?5, ?6 WHERE ${moved}`).bind(row.id, to, c.now, from, reason, JSON.stringify(detail))] : []),
          // its purchases go with it: a paid one nobody redeemed is redeemed for the destination
          db
            .prepare(
              `UPDATE claims SET account_id = ?2, status = 'redeemed', redeemed_at = COALESCE(redeemed_at, ?4)
               WHERE subscription_id IN (SELECT id FROM subscriptions WHERE id IN (${ids.map((_, i) => `?${i + 5}`).join(", ")}) AND account_id = ?2) AND status IN ('paid', 'redeemed') AND account_id IS ?3 AND ${moved}`,
            )
            .bind(row.id, to, from, c.now, ...ids),
          // an unproven account left with nothing can't be adopted by a code any more (Codex critique #5)
          ...(from
            ? [
                db
                  .prepare("UPDATE accounts SET claimed_email = NULL WHERE id = ?3 AND started_by IS NOT NULL AND adopted_at IS NULL AND NOT EXISTS (SELECT 1 FROM subscriptions WHERE account_id = ?3) AND " + moved)
                  .bind(row.id, to, from),
              ]
            : []),
        ],
        to,
        "Pro didn't move (it changed meanwhile). Look again and retry.",
        1,
      );
    }
    case "give_claim": {
      const claim = await db.prepare("SELECT * FROM claims WHERE id = ?").bind(input.get("claim")).first<ClaimRow>();
      if (!claim) throw new AdminError("There's no such purchase.");
      if (claim.status !== "paid" || !claim.subscription_id) throw new AdminError("Only a paid purchase that nobody has redeemed can be given.");
      // review #4: refused before an account is made for the address
      const email = emailOf(input);
      // plan 372: bought through Apple, on its row as Apple's last verified word left it (nothing to ask Creem)
      if (appleIntervalOf(claim.product) !== null) {
        const row = await db.prepare("SELECT * FROM subscriptions WHERE id = ?").bind(claim.subscription_id).first<SubscriptionRow>();
        const elig = row && eligibility(factsOf(row));
        if (!row || !elig || elig.until <= c.now) throw new AdminError(`The purchase can't be given: its App Store subscription is ${row?.status ?? "unknown"} and gives no Pro now.`);
        const accountId = await accountFor(c, email);
        if (row.account_id !== null && row.account_id !== accountId) throw new AdminError("The purchase can't be given: its subscription belongs to another account.");
        const [claimed, linked] = redeemStatements(db, claim.id, accountId, c.now, { anyAge: true });
        return commit(c, [claimed!, logStatement(c, { action: "give_claim", accountId, subject: claim.id, reason }, true), linked!], accountId, "The purchase wasn't given (it changed meanwhile).", 1);
      }
      // plan 349: after its 30 days too (the window guards the purchase's secret, which the admin doesn't use), on Creem's
      // word now rather than what was stored (Codex critique #9)
      const now = await fromCreem(c, claim.subscription_id);
      const stored = await db.prepare("SELECT account_id, suspended_at FROM subscriptions WHERE id = ?").bind(claim.subscription_id).first<{ account_id: string | null; suspended_at: number | null }>();
      const elig = eligibility({ status: now.status, periodEnd: now.current_period_end_date ?? null, revoked: revocationOf(now) !== null, suspended: stored?.suspended_at != null });
      if (!stored || !elig || elig.until <= c.now) throw new AdminError(`The purchase can't be given: Creem says its subscription is ${now.status} and gives no Pro now.`);
      const accountId = await accountFor(c, email);
      if (stored.account_id !== null && stored.account_id !== accountId) throw new AdminError("The purchase can't be given: its subscription belongs to another account.");
      const [claimed, linked] = redeemStatements(db, claim.id, accountId, c.now, { anyAge: true });
      const fresh = writeSubscription(c, now, claim.id);
      // review #5: the log follows the claim's own paid → redeemed change, never the subscription's (a same-value update counts)
      return commit(c, [...fresh, claimed!, logStatement(c, { action: "give_claim", accountId, subject: claim.id, reason }, true), linked!], accountId, "The purchase wasn't given (it changed meanwhile).", fresh.length + 1);
    }
    case "sign_out": {
      const accountId = await account(c, input.get("account"));
      const live = await db.prepare("SELECT COUNT(*) AS n FROM sessions WHERE account_id = ? AND revoked_at IS NULL AND expires_at > ?").bind(accountId, c.now).first<{ n: number }>();
      return commit(
        c,
        [
          db.prepare("UPDATE sessions SET revoked_at = ?1 WHERE account_id = ?2 AND revoked_at IS NULL").bind(c.now, accountId),
          db.prepare("DELETE FROM ai_credentials WHERE account_id = ?").bind(accountId),
          logStatement(c, { action: "sign_out", accountId, subject: null, reason, detail: { sessions: live?.n ?? 0 } }),
        ],
        accountId,
        "Nothing was signed out.",
      );
    }
    case "lift": {
      const accountId = await account(c, input.get("account"));
      const rows = (await db.prepare("SELECT * FROM subscriptions WHERE account_id = ?").bind(accountId).all<SubscriptionRow>()).results;
      const pro = choosePro(rows, c.now, { sandbox: sandboxTaken(c.env) });
      if (!pro) throw new AdminError("This account isn't Pro now, so it has no AI limit to lift.");
      const { period } = budgetOf({ sub: pro.row, elig: pro.elig }, c.now);
      // revision 4: only settled spend not already lifted, so pressing it twice adds nothing (plan 305: the period's counter,
      // which keeps what was spent when the ledger's rows go)
      return commit(
        c,
        [
          db
            .prepare(
              `INSERT INTO ai_guard_lifts (account_id, period, micros, created_at)
               SELECT ?1, ?2, spent - lifted, ?3 FROM (
                 SELECT (SELECT COALESCE((SELECT settled_micros FROM ai_spend WHERE account_id = ?1 AND period = ?2), 0)) AS spent,
                        (SELECT COALESCE(SUM(micros), 0) FROM ai_guard_lifts WHERE account_id = ?1 AND period = ?2) AS lifted)
               WHERE spent - lifted > 0`,
            )
            .bind(accountId, period, c.now),
          logStatement(c, { action: "lift", accountId, subject: pro.row.id, reason, detail: { period } }, true),
        ],
        accountId,
        "Nothing to lift: no AI spend this period that isn't lifted already.",
      );
    }
    case "resync": {
      const accountId = await account(c, input.get("account"));
      const rows = (await db.prepare("SELECT * FROM subscriptions WHERE account_id = ? AND source = 'creem'").bind(accountId).all<SubscriptionRow>()).results;
      if (!rows.length) throw new AdminError("This account has no subscriptions from Creem.");
      const statements: D1PreparedStatement[] = [];
      const outcomes: Record<string, string> = {};
      for (const row of rows) {
        try {
          const sub = await fetchSubscription(c, row.id);
          if (!sub) outcomes[row.id] = "not Terno Pro in this mode";
          else {
            const taken = revocationOf(sub);
            outcomes[row.id] =
              taken && !row.revoked ? `${taken}: Pro ended` : sub.updated_at > row.creem_updated_at ? `updated: ${sub.status}` : `unchanged: ${sub.status}`;
            statements.push(...writeSubscription(c, sub, null));
          }
        } catch (error) {
          if (!(error instanceof CreemError)) throw error;
          outcomes[row.id] = error.status === 404 ? "unknown to Creem" : "Creem didn't answer";
        }
      }
      return commit(c, [...statements, logStatement(c, { action: "resync", accountId, subject: null, reason, detail: outcomes })], accountId, "Nothing was read.");
    }
    case "set_email": {
      const acct = await db.prepare("SELECT * FROM accounts WHERE id = ?").bind(input.get("account")).first<AccountRow>();
      if (!acct) throw new AdminError("There's no such account.");
      const email = emailOf(input);
      const holder = await db.prepare("SELECT id FROM accounts WHERE email = ?").bind(email).first<{ id: string }>();
      if (unproven(acct)) {
        // plan 349: only the claimed address changes; a code to it proves it and adopts the account, as plan 344 restores
        // (Codex critique #3: the admin never hands an account to a mailbox nobody proved)
        if (holder) throw new AdminError("That address has its own account, so a code to it signs in there. Move Pro to that address instead.");
      // (Codex code review #7: the same order a code adopts by)
        if (acct.claimed_email === email) throw new AdminError("That's already its address.");
        return commit(
          c,
          [
            db
              .prepare(
                `UPDATE accounts SET claimed_email = ?1 WHERE id = ?2 AND started_by IS NOT NULL AND adopted_at IS NULL AND claimed_email IS ?3
                   AND NOT EXISTS (SELECT 1 FROM accounts WHERE email = ?1)
                   -- a code adopts one with Pro first, then the oldest (codes.ts ADOPTION_ORDER): refused when that'd be another
                   AND NOT EXISTS (SELECT 1 FROM accounts o WHERE o.claimed_email = ?1 AND o.started_by IS NOT NULL AND o.adopted_at IS NULL AND o.id != ?2
                     AND (${HAS_PRO("o.id")} > ${HAS_PRO("?2")} OR (${HAS_PRO("o.id")} = ${HAS_PRO("?2")} AND (o.created_at < ?4 OR (o.created_at = ?4 AND o.id < ?2)))))`,
              )
              .bind(email, acct.id, acct.claimed_email ?? null, acct.created_at, c.now),
            logStatement(c, { action: "set_email", accountId: acct.id, subject: null, reason, detail: { claimed: true } }, true),
          ],
          acct.id,
          "The address didn't change: another purchase's account claims it and a code would prove that one first, or the account changed meanwhile.",
        );
      }
      if (holder) throw new AdminError(holder.id === acct.id ? "That's already its address." : "Another account has that address.");
      // a proven account: who can sign in changes, so everyone signs in again, with a code to the new address
      const changed = "EXISTS (SELECT 1 FROM accounts WHERE id = ?2 AND email = ?1)";
      return commit(
        c,
        [
          db.prepare("UPDATE accounts SET email = ?1 WHERE id = ?2 AND email = ?3 AND NOT EXISTS (SELECT 1 FROM accounts WHERE email = ?1)").bind(email, acct.id, acct.email),
          logStatement(c, { action: "set_email", accountId: acct.id, subject: null, reason, detail: { signedOut: true } }, true),
          db.prepare(`UPDATE sessions SET revoked_at = ?3 WHERE account_id = ?2 AND revoked_at IS NULL AND ${changed}`).bind(email, acct.id, c.now),
          db.prepare(`DELETE FROM ai_credentials WHERE account_id = ?2 AND ${changed}`).bind(email, acct.id),
        ],
        acct.id,
        "The address didn't change (the account changed meanwhile).",
        1,
      );
    }
    case "restore": {
      const row = await subscription(c, input.get("subscription"));
      if (row.source !== "creem" || !row.revoked) throw new AdminError("Only a Creem subscription ended by a refund or dispute can be restored.");
      // plan 349 (Codex critique #1, #2): evidence, not a waiver: Creem says it gives Pro, and a payment went through after
      // the money was taken back (its last one is paid). A later refund or dispute still ends it.
      // Codex code review #1: a payment after the one that was last when Pro ended (a dispute of an older payment leaves
      // a paid one last), so never the payment disputed
      if (!row.revoked_tx) throw new AdminError("It isn't known which payment was last when Pro ended. Give Pro until a date instead.");
      const now = await fromCreem(c, row.id);
      const last = now.last_transaction;
      if (last?.status !== "paid" || !last.id || last.id === row.revoked_tx)
        throw new AdminError(`Creem's last payment on it is ${last?.id === row.revoked_tx ? "still the one from when Pro ended" : (last?.status ?? "unknown")}. Restore once a payment has gone through since (a renewal), or give Pro until a date.`);
      if (row.suspended_at !== null) throw new AdminError("It was also ended here: Undo End Pro first, then restore it.");
      // Codex code review #5: Pro now, by Creem's state now
      const elig = eligibility({ status: now.status, periodEnd: now.current_period_end_date ?? null, revoked: false });
      if (!elig || elig.until <= c.now) throw new AdminError(`Creem says it's ${now.status}: it gives no Pro to restore.`);
      const fresh = writeSubscription(c, now, null);
      return commit(
        c,
        [
          ...fresh,
          db
            // over the revocation as read, and never over a state newer than Creem's answer here (Codex code review #5)
            .prepare("UPDATE subscriptions SET revoked = NULL, eligible_until = ?1 WHERE id = ?2 AND source = 'creem' AND revoked = ?3 AND revoked_tx = ?4 AND suspended_at IS NULL AND creem_updated_at <= ?5")
            .bind(elig.until, row.id, row.revoked, row.revoked_tx, now.updated_at),
          logStatement(c, { action: "restore", accountId: row.account_id, subject: row.id, reason, detail: { was: row.revoked, status: now.status } }, true),
        ],
        row.account_id,
        "Pro wasn't restored (the subscription changed meanwhile). Look again and retry.",
      );
    }
    case "check_claim": {
      const claim = await db.prepare("SELECT * FROM claims WHERE id = ?").bind(input.get("claim")).first<ClaimRow>();
      if (!claim) throw new AdminError("There's no such purchase.");
      // plan 372: Apple's word comes by its notifications and the phone; there's nothing to ask
      if (appleIntervalOf(claim.product) !== null) throw new AdminError("Nothing to check: a purchase through Apple is kept by Apple's notifications and the phone, never asked about.");
      let statements: D1PreparedStatement[];
      try {
        if (claim.status === "pending" && !claim.checkout_id) throw new AdminError("Nothing to check: this purchase never reached Creem.");
        if (claim.status === "pending") statements = await claimPayment(c, claim);
        else if (claim.subscription_id) statements = writeSubscription(c, await fromCreem(c, claim.subscription_id), null);
        else throw new AdminError("Nothing to check: this purchase never reached Creem.");
      } catch (error) {
        if (!(error instanceof CreemError)) throw error;
        throw new AdminError("Creem didn't answer. Try again in a minute.");
      }
      // what it found, read in the same batch after the writes
      const found = db
        .prepare(
          `INSERT INTO admin_actions (at, action, account_id, subject, reason, detail)
           SELECT ?1, 'check_claim', k.account_id, k.id, ?3, json_object('purchase', k.status, 'subscription', (SELECT status FROM subscriptions WHERE id = k.subscription_id))
           FROM claims k WHERE k.id = ?2 RETURNING id`,
        )
        .bind(c.now, claim.id, reason);
      return commit(c, [...statements, found], claim.account_id, "Nothing was checked.");
    }
  }
}
