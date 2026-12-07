/**
 * Plan 301 revision 12: the admin's mock data, for the separate mock database only (`pnpm --filter @terno/cloud
 * dev:mock`). Fictional people at example.com in every state the admin shows: Pro active, cancelling, past due, ended,
 * refunded, ended by the admin, given by the admin, near and at the $50 guard, Free; purchases pending, paid and not
 * redeemed (fresh and expired), void; sessions live, signed out and expired; a few log rows. Plan 305: a year of AI
 * usage totals for them and thirty more (mock-usage.mjs). It empties every table first, so it runs again from scratch.
 * Times are relative to `now`.
 */
import { usageSql } from "./mock-usage.mjs";

const DAY = 24 * 60 * 60_000;
const MONTH = 30 * DAY;
const GRACE = 14 * DAY;
const PAST_DUE = 7 * DAY;

/** a SQL literal */
const q = (v) => (v === null || v === undefined ? "NULL" : typeof v === "number" ? String(Math.round(v)) : `'${String(v).replace(/'/g, "''")}'`);
const insert = (table, row) => `INSERT INTO ${table} (${Object.keys(row).join(", ")}) VALUES (${Object.values(row).map(q).join(", ")});`;

/** every table, children first (plan 305: the spend counter and the totals outlive the ledger's rows, so they're emptied too) */
const TABLES = ["admin_logins", "admin_actions", "ai_guard_lifts", "ai_ledger", "ai_spend", "ai_usage", "ai_usage_users", "ai_usage_months", "ai_usage_totals", "ai_credentials", "dev_outbox", "throttles", "email_challenges", "webhook_events", "sessions", "subscriptions", "claims", "accounts", "installs"];

/** The statements, one per line, for `wrangler d1 execute --file`. */
export function mockSql(now) {
  const out = TABLES.map((t) => `DELETE FROM ${t};`);
  let seq = 0;
  const id = (prefix) => `${prefix}_mock${String(++seq).padStart(4, "0")}`;
  const hash = () => "0".repeat(48) + String(++seq).padStart(16, "0");

  const person = (email, since) => {
    const account = id("acct");
    const install = id("ins");
    out.push(insert("accounts", { id: account, email, created_at: now - since }));
    out.push(insert("installs", { id: install, secret_hash: hash(), created_at: now - since - DAY }));
    return { account, install };
  };
  const session = (p, o = {}) =>
    out.push(
      insert("sessions", {
        token_hash: hash(),
        account_id: p.account,
        install_id: o.install ?? p.install,
        created_at: now - (o.age ?? 20 * DAY),
        used_at: now - (o.idle ?? 2 * 60 * 60_000),
        expires_at: o.expired ? now - DAY : now + 80 * DAY,
        revoked_at: o.revoked ? now - 3 * DAY : null,
      }),
    );
  /** a Creem purchase: the claim, redeemed by the account, and its subscription */
  const bought = (p, o) => {
    const claim = id("clm");
    const sub = id("sub");
    const customer = id("cust");
    const paid = o.periodStart;
    out.push(
      insert("claims", {
        id: claim,
        install_id: p.install,
        secret_hash: hash(),
        checkout_id: id("ch"),
        checkout_url: null,
        status: "redeemed",
        subscription_id: sub,
        customer_id: customer,
        account_id: p.account,
        created_at: paid - 60_000,
        expires_at: paid + MONTH,
        checked_at: paid,
        paid_at: paid,
        redeemed_at: paid + 5 * 60_000,
      }),
    );
    out.push(
      insert("subscriptions", {
        id: sub,
        claim_id: claim,
        account_id: p.account,
        customer_id: customer,
        status: o.status,
        period_start: o.periodStart,
        period_end: o.periodEnd,
        creem_updated_at: o.periodStart,
        eligible_until: o.eligibleUntil,
        revoked: o.revoked ?? null,
        synced_at: now,
        source: "creem",
        suspended_at: o.suspendedAt ?? null,
      }),
    );
    return { sub, period: `${sub}:${o.periodStart}-${o.periodEnd}` };
  };
  /** settled AI requests adding up to `dollars` in a period, the last one `latest` ago, `gap` apart */
  const spend = (p, period, dollars, requests, o = {}) => {
    const gap = o.gap ?? 3 * 60 * 60_000;
    const each = Math.floor((dollars * 1_000_000) / requests);
    // plan 305: each with its job and what the provider reported, as the relay records them
    const models = [
      ["anthropic", "claude-sonnet-5-5", "reply", 2, 10],
      ["anthropic", "claude-opus-5-5", "filter", 4, 20],
      ["anthropic", "claude-sonnet-5-5", "writing", 2, 10],
      ["anthropic", "claude-sonnet-5-5", "ask", 2, 10],
    ];
    for (let i = 0; i < requests; i++) {
      const [upstream, model, feature, inPrice, outPrice] = models[i % models.length];
      const last = i === requests - 1;
      const micros = last ? Math.round(dollars * 1_000_000) - each * (requests - 1) : each;
      const at = now - (requests - i) * gap;
      // what a call of that size reads: 40% of its cost written out, the rest read, half of that from the cache
      const output = Math.round((micros * 0.4) / outPrice);
      const read = Math.round((micros * 0.6) / inPrice);
      out.push(
        insert("ai_ledger", {
          account_id: p.account,
          period,
          request_id: id("req"),
          upstream,
          model,
          attempt: 1,
          reserved_micros: 0,
          settled_micros: micros,
          state: "settled",
          created_at: at,
          settled_at: at + 4_000,
          feature,
          outcome: "ok",
          input_tokens: Math.round(read * 0.5),
          output_tokens: output,
          cache_read_tokens: Math.round(read * 0.5),
          cache_write_tokens: 0,
          first_byte_ms: 600,
        }),
      );
    }
  };
  const log = (p, action, subject, reason, detail, ago) =>
    out.push(insert("admin_actions", { at: now - ago, action, account_id: p?.account ?? null, subject, reason, detail: detail ? JSON.stringify(detail) : null }));

  // Pro, renewing, a little AI; one signed-out and one expired session beside the live ones
  const maya = person("maya.chen@example.com", 75 * DAY);
  const mayaSub = bought(maya, { status: "active", periodStart: now - 12 * DAY, periodEnd: now + 18 * DAY, eligibleUntil: now + 18 * DAY + GRACE });
  spend(maya, mayaSub.period, 3.2, 24);
  session(maya);
  session(maya, { idle: 6 * DAY, age: 40 * DAY });
  session(maya, { revoked: true, age: 60 * DAY });
  session(maya, { expired: true, age: 200 * DAY });

  // cancelled in Creem's portal: Pro until the period ends, not renewing
  const daniel = person("daniel.ortiz@example.com", 50 * DAY);
  const danielSub = bought(daniel, { status: "scheduled_cancel", periodStart: now - 20 * DAY, periodEnd: now + 10 * DAY, eligibleUntil: now + 10 * DAY });
  spend(daniel, danielSub.period, 0.85, 6);
  session(daniel);

  // a renewal failed two days ago: Pro for five more days
  const priya = person("priya.nair@example.com", 64 * DAY);
  bought(priya, { status: "past_due", periodStart: now - 32 * DAY, periodEnd: now - 2 * DAY, eligibleUntil: now - 2 * DAY + PAST_DUE });
  session(priya);

  // cancelled and over: Free again
  const sara = person("sara.lindqvist@example.com", 120 * DAY);
  bought(sara, { status: "canceled", periodStart: now - 70 * DAY, periodEnd: now - 40 * DAY, eligibleUntil: 0 });
  session(sara, { idle: 30 * DAY });

  // refunded: ended for good, whatever Creem's status says
  const leo = person("leo.martin@example.com", 20 * DAY);
  bought(leo, { status: "active", periodStart: now - 19 * DAY, periodEnd: now + 11 * DAY, eligibleUntil: 0, revoked: "refund" });

  // ended here by the admin (undo it to see Pro come back)
  const ana = person("ana.souza@example.com", 35 * DAY);
  const anaSub = bought(ana, { status: "active", periodStart: now - 5 * DAY, periodEnd: now + 25 * DAY, eligibleUntil: 0, suspendedAt: now - 2 * DAY });
  session(ana);
  log(ana, "end", anaSub.sub, "Asked us to stop Pro while the bank looks at a charge", null, 2 * DAY);

  // given by the admin for three months, no purchase
  const noah = person("noah.kim@example.com", 9 * DAY);
  const grant = id("grant");
  const grantUntil = now + 90 * DAY;
  out.push(insert("subscriptions", { id: grant, claim_id: null, account_id: noah.account, customer_id: null, status: "granted", period_start: now - 3 * DAY, period_end: grantUntil, creem_updated_at: 0, eligible_until: grantUntil, revoked: null, synced_at: now - 3 * DAY, source: "grant", suspended_at: null }));
  const month = new Date(now);
  // review #9: a grant's bucket is the calendar month, so its requests fall inside this one, however early in it
  const sinceMonth = now - Date.UTC(month.getUTCFullYear(), month.getUTCMonth(), 1);
  spend(noah, `${grant}:${month.getUTCFullYear()}-${String(month.getUTCMonth() + 1).padStart(2, "0")}`, 1.4, 8, { gap: Math.max(1, Math.floor(sinceMonth / 9)) });
  session(noah);
  log(noah, "grant", grant, "Beta tester: three months of Pro to thank them", { until: grantUntil }, 3 * DAY);

  // near the $50 guard, and at it
  const ines = person("ines.garcia@example.com", 90 * DAY);
  const inesSub = bought(ines, { status: "active", periodStart: now - 25 * DAY, periodEnd: now + 5 * DAY, eligibleUntil: now + 5 * DAY + GRACE });
  spend(ines, inesSub.period, 46.8, 600, { gap: 50 * 60_000 });
  session(ines);
  const tom = person("tom.becker@example.com", 45 * DAY);
  const tomSub = bought(tom, { status: "active", periodStart: now - 15 * DAY, periodEnd: now + 15 * DAY, eligibleUntil: now + 15 * DAY + GRACE });
  spend(tom, tomSub.period, 50, 900, { gap: 25 * 60_000 });
  session(tom);

  // Free, signed in, never bought
  const free = person("olivia.free@example.com", 4 * DAY);
  session(free);

  // plan 349's "Needs a look": bought twice (two subscriptions billing one account), and Pro started on a Mac with no
  // address claimed, so no code can restore it elsewhere (leo and ana above are charged with no Pro)
  const omar = person("omar.haddad@example.com", 30 * DAY);
  bought(omar, { status: "active", periodStart: now - 10 * DAY, periodEnd: now + 20 * DAY, eligibleUntil: now + 20 * DAY + GRACE });
  bought(omar, { status: "active", periodStart: now - 9 * DAY, periodEnd: now + 21 * DAY, eligibleUntil: now + 21 * DAY + GRACE });
  session(omar);
  const unclaimed = person("placeholder@example.com", 6 * DAY);
  out.push(`UPDATE accounts SET email = id || '@unproven.invalid', started_by = 'clm_started', claimed_email = NULL WHERE id = '${unclaimed.account}';`);
  bought(unclaimed, { status: "active", periodStart: now - 6 * DAY, periodEnd: now + 24 * DAY, eligibleUntil: now + 24 * DAY + GRACE });
  session(unclaimed);

  // purchases not linked to anyone: pending in the browser, paid and never confirmed (fresh and expired), void
  const stranger = id("ins");
  out.push(insert("installs", { id: stranger, secret_hash: hash(), created_at: now - 40 * DAY }));
  const claim = (status, o) => {
    const c = id("clm");
    const sub = o.sub ? id("sub") : null;
    out.push(
      insert("claims", {
        id: c,
        install_id: stranger,
        secret_hash: hash(),
        checkout_id: id("ch"),
        checkout_url: status === "pending" ? "https://creem.io/test/checkout/prod_mock/ch_mock" : null,
        status,
        subscription_id: sub,
        customer_id: sub ? id("cust") : null,
        account_id: null,
        created_at: o.at,
        expires_at: o.at + MONTH,
        checked_at: o.at,
        paid_at: status === "paid" ? o.at : null,
        redeemed_at: null,
      }),
    );
    if (sub) {
      out.push(insert("subscriptions", { id: sub, claim_id: c, account_id: null, customer_id: null, status: "active", period_start: o.at, period_end: o.at + MONTH, creem_updated_at: o.at, eligible_until: o.at + MONTH + GRACE, revoked: null, synced_at: now, source: "creem", suspended_at: null }));
    }
  };
  claim("pending", { at: now - 20 * 60_000 });
  claim("paid", { at: now - 3 * DAY, sub: true });
  claim("paid", { at: now - 35 * DAY, sub: true });
  claim("void", { at: now - 12 * DAY });
  log(null, "resync", null, "Checking Creem after a support email", { sub_mock_example: "unknown to Creem" }, 6 * DAY);

  // plan 305: their earlier months, and thirty more users over the year
  out.push(
    ...usageSql(now, {
      person,
      bought,
      insert,
      named: [
        { account: maya.account, persona: "normal", since: 75 * DAY },
        { account: daniel.account, persona: "light", since: 50 * DAY },
        { account: priya.account, persona: "normal", since: 64 * DAY },
        { account: sara.account, persona: "light", since: 120 * DAY },
        { account: ines.account, persona: "heavy", since: 90 * DAY },
        { account: tom.account, persona: "heavy", since: 45 * DAY, refusals: 14 },
      ],
    }),
  );

  return `${out.join("\n")}\n`;
}
