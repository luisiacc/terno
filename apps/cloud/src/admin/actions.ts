/**
 * Plan 301: the admin's actions. Each is named, needs a reason, and runs as one batch with its log row; a conditional
 * change logs only when it happened (`changes()` of the statement before, inside the same transaction).
 */
import { codeRequest } from "@terno/cloud-protocol";
import { fetchSubscription, writeSubscription, type ClaimRow, type SubscriptionRow } from "../billing";
import { redeemStatements } from "../claims";
import type { Ctx } from "../context";
import { CreemError, revocationOf } from "../creem";
import { randomId } from "../crypto";
import { choosePro, eligibility, factsOf } from "../eligibility";
import { budgetOf } from "../pro";

export const ACTIONS = ["grant", "end", "undo_end", "move_grant", "give_claim", "sign_out", "lift", "resync"] as const;
export type ActionName = (typeof ACTIONS)[number];

/** Something the admin should read: the action did nothing. Its words are fixed here, never what was posted. */
export class AdminError extends Error {}

/** Where to go after an action: the account it touched, and its log row. */
export interface ActionDone {
  accountId: string;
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
  if (!parsed.success) throw new AdminError("That isn't an email address.");
  return parsed.data.email;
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

/** The log row; with `ifChanged`, only when the statement before it changed exactly one row. */
function logStatement(c: Ctx, row: LogRow, ifChanged = false): D1PreparedStatement {
  return c.env.DB.prepare(
    `INSERT INTO admin_actions (at, action, account_id, subject, reason, detail) SELECT ?1, ?2, ?3, ?4, ?5, ?6 ${ifChanged ? "WHERE changes() = 1" : ""} RETURNING id`,
  ).bind(c.now, row.action, row.accountId, row.subject, row.reason, row.detail ? JSON.stringify(row.detail) : null);
}

/** Runs the batch; the log row's id (the last statement's, or `logAt`'s), or the admin's error when the change didn't apply. */
async function commit(c: Ctx, statements: D1PreparedStatement[], accountId: string, notApplied: string, logAt = statements.length - 1): Promise<ActionDone> {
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
      // the rule again, without the suspension (a refund or dispute still counts)
      const until = eligibility({ ...factsOf(row), suspended: false })?.until ?? 0;
      return commit(
        c,
        [
          // review #1: only over the row as it was read (a renewal or refund since then: try again)
          db
            .prepare("UPDATE subscriptions SET suspended_at = NULL, eligible_until = ?1 WHERE id = ?2 AND suspended_at = ?3 AND creem_updated_at = ?4 AND revoked IS ?5")
            .bind(until, row.id, row.suspended_at, row.creem_updated_at, row.revoked),
          logStatement(c, { action: "undo_end", accountId: row.account_id, subject: row.id, reason }, true),
        ],
        row.account_id,
        "The subscription changed while this was open. Look again and retry.",
      );
    }
    case "move_grant": {
      const row = await subscription(c, input.get("subscription"));
      // revision 6: a paid purchase stays with the account that redeemed it (its portal, its claim)
      if (row.source !== "grant") throw new AdminError("Only Pro given here can move. For a paid purchase, give the new address Pro and end it on the old account.");
      if (!row.account_id) throw new AdminError("That grant isn't linked to an account.");
      const from = row.account_id;
      const to = await accountFor(c, emailOf(input));
      if (to === from) throw new AdminError("That's already this grant's account.");
      return commit(
        c,
        [
          db.prepare("UPDATE subscriptions SET account_id = ?1 WHERE id = ?2 AND source = 'grant' AND account_id = ?3").bind(to, row.id, from),
          logStatement(c, { action: "move_grant", accountId: from, subject: row.id, reason, detail: { to } }, true),
          logStatement(c, { action: "move_grant", accountId: to, subject: row.id, reason, detail: { from } }, true),
        ],
        to,
        "The grant didn't move.",
      );
    }
    case "give_claim": {
      const claim = await db.prepare("SELECT * FROM claims WHERE id = ?").bind(input.get("claim")).first<ClaimRow>();
      if (!claim) throw new AdminError("There's no such purchase.");
      if (claim.status !== "paid") throw new AdminError("Only a paid purchase that nobody has redeemed can be given.");
      // review #4: refused before an account is made for the address
      const sub = claim.subscription_id ? await db.prepare("SELECT account_id, eligible_until FROM subscriptions WHERE id = ?").bind(claim.subscription_id).first<{ account_id: string | null; eligible_until: number }>() : null;
      const email = emailOf(input);
      if (claim.expires_at <= c.now || !sub || sub.eligible_until <= c.now) throw new AdminError("The purchase can't be given: its 30 days to redeem are over, or its subscription no longer gives Pro.");
      const accountId = await accountFor(c, email);
      if (sub.account_id !== null && sub.account_id !== accountId) throw new AdminError("The purchase can't be given: its subscription belongs to another account.");
      const [claimed, linked] = redeemStatements(db, claim.id, accountId, c.now);
      // review #5: the log follows the claim's own paid → redeemed change, never the subscription's (a same-value update counts)
      return commit(c, [claimed!, logStatement(c, { action: "give_claim", accountId, subject: claim.id, reason }, true), linked!], accountId, "The purchase wasn't given (it changed meanwhile).", 1);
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
      const pro = choosePro(rows, c.now);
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
  }
}
