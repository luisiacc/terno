import { AI_GUARD_MICROS, entitlementResponse } from "@terno/cloud-protocol";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buy, install, lastCode, proAccount, signIn, startWorker, type Harness } from "./harness";

// The 2026-11-28 review of the Pro server (Fable and Codex Astra): each fix, failing without it.
const DAY = 86_400_000;
/** finished ledger rows are kept a day (LEDGER_KEEP_MS in src/relay/ledger.ts; plan 305: two months before) */
const LEDGER_KEEP_MS = DAY;
let h: Harness;
beforeAll(async () => (h = await startWorker()));
afterAll(() => h.dispose());

const haiku = (content: string) => ({ model: "claude-haiku-5-5", max_tokens: 50, messages: [{ role: "user", content }] });
const ask = (credential: string, body: unknown = haiku("hi"), path = "/v1/ai/anthropic/v1/messages") =>
  h.post(path, body, undefined, { "x-api-key": credential, "anthropic-version": "2023-06-01" });
const entitlement = async (session: string) => entitlementResponse.parse(await (await h.post("/v1/entitlement", {}, `Session ${session}`)).json()).token;
const spend = async (accountId: string) => {
  const counter = await h.db.prepare("SELECT COALESCE(SUM(settled_micros + in_flight_micros), 0) AS n FROM ai_spend WHERE account_id = ?").bind(accountId).first<number>("n");
  const ledger = await h.db
    .prepare("SELECT COALESCE(SUM(settled_micros + CASE WHEN state IN ('reserved', 'dispatched') THEN reserved_micros ELSE 0 END), 0) AS n FROM ai_ledger WHERE account_id = ?")
    .bind(accountId)
    .first<number>("n");
  return { counter, ledger };
};
const answer = () => h.setUpstream(() => Response.json({ content: [], usage: { input_tokens: 10, output_tokens: 2 } }));

describe("review 2026-11-28: buying never goes wrong quietly", () => {
  it("Astra #2: Creem unreachable while a purchase is pending is a 502, not a stored 'pending' passed off as Creem's answer", async () => {
    const ins = await install(h);
    const p = await buy(h, ins);
    h.creem.failing = 2;
    const res = await h.post("/v1/claims/status", { claimId: p.claimId, claimSecret: p.claimSecret }, ins.auth);
    expect([res.status, await res.json()]).toEqual([502, { error: "upstream" }]);
    h.creem.failing = 0;
    h.creem.pay(p.checkoutId);
    await h.db.prepare("UPDATE claims SET checked_at = NULL WHERE id = ?").bind(p.claimId).run();
    expect(await (await h.post("/v1/claims/status", { claimId: p.claimId, claimSecret: p.claimSecret }, ins.auth)).json()).toMatchObject({ state: "paid" });
  });

  it("Astra #10: every checkout request counts against the install's hourly limit, a reused one too", async () => {
    const ins = await install(h);
    for (let i = 0; i < 10; i++) expect((await h.post("/v1/checkout", {}, ins.auth)).status).toBe(200);
    // the eleventh would reuse the open checkout: still limited
    expect((await h.post("/v1/checkout", {}, ins.auth)).status).toBe(429);
  });
});

describe("review 2026-11-28: signing in", () => {
  it("Astra #9: a right code whose session couldn't be made isn't spent: the same code works on a retry", async () => {
    const ins = await install(h);
    await h.post("/v1/auth/code", { email: "atomic@example.com" }, ins.auth);
    const code = await lastCode(h, "atomic@example.com");
    await h.db.prepare("CREATE TRIGGER no_sessions BEFORE INSERT ON sessions BEGIN SELECT RAISE(ABORT, 'down'); END").run();
    try {
      expect((await h.post("/v1/auth/code/verify", { email: "atomic@example.com", code }, ins.auth)).status).toBe(500);
    } finally {
      await h.db.prepare("DROP TRIGGER no_sessions").run();
    }
    expect((await h.post("/v1/auth/code/verify", { email: "atomic@example.com", code }, ins.auth)).status).toBe(200);
  });

  it("Fable #10: a stranger using up an address's codes doesn't lock out an install that has signed in as it before", async () => {
    const owner = await install(h);
    await signIn(h, owner, "lockout@example.com");
    const stranger = await install(h);
    // the stranger asks until the address's hourly limit refuses it
    let refused = false;
    for (let i = 0; i < 6 && !refused; i++) refused = (await h.post("/v1/auth/code", { email: "lockout@example.com" }, stranger.auth)).status === 429;
    expect(refused).toBe(true);
    // the owner's own install still gets a code, under its own limit
    expect((await h.post("/v1/auth/code", { email: "lockout@example.com" }, owner.auth)).status).toBe(200);
  });
});

describe("review 2026-11-28: Terno AI", () => {
  it("Astra #4: Haiku is never sent a body that could reach its long-context price; others are", async () => {
    const pro = await proAccount(h, "haiku-bound@example.com");
    answer();
    const big = "x".repeat(100_500);
    expect([(await ask(pro.credential, haiku(big))).status]).toEqual([413]);
    expect((await ask(pro.credential, { ...haiku(big), model: "claude-sonnet-5-5" })).status).toBe(200);
  });

  it("Astra #11: the spend counter the guard reads always equals the ledger it summarizes", async () => {
    const pro = await proAccount(h, "counter@example.com");
    answer();
    for (let i = 0; i < 3; i++) expect((await ask(pro.credential)).status).toBe(200);
    h.setUpstream(() => Response.json({ error: "overloaded" }, { status: 529 }));
    await ask(pro.credential);
    const { counter, ledger } = await spend(pro.accountId);
    expect(counter).toBe(ledger);
    expect(counter).toBeGreaterThan(0);
  });

  it("Fable #2, plan 305: the ledger lets finished rows go after a day; recent ones stay", async () => {
    const pro = await proAccount(h, "retention@example.com");
    const old = Date.now() - LEDGER_KEEP_MS - DAY;
    await h.db
      .prepare("INSERT INTO ai_ledger (account_id, period, request_id, upstream, model, attempt, reserved_micros, settled_micros, state, created_at, settled_at) VALUES (?, 'long-ago', 'old-row', 'anthropic', 'claude-haiku-5-5', 1, 0, 5, 'settled', ?, ?)")
      .bind(pro.accountId, old, old)
      .run();
    answer();
    expect((await ask(pro.credential)).status).toBe(200);
    const rows = async () => (await h.db.prepare("SELECT request_id FROM ai_ledger WHERE account_id = ?").bind(pro.accountId).all<{ request_id: string }>()).results.map((r) => r.request_id);
    // the sweep runs once the answer has gone
    const end = Date.now() + 3_000;
    while ((await rows()).includes("old-row") && Date.now() < end) await new Promise((r) => setTimeout(r, 20));
    expect(await rows()).not.toContain("old-row");
    expect((await rows()).length).toBe(1);
  });

  it("Astra #5, Fable #7: at the guard in a period that's over, a renewal Creem has but the rows haven't heard of lets the request through", async () => {
    const pro = await proAccount(h, "renewed@example.com");
    const sub = (await h.db.prepare("SELECT period_start, period_end FROM subscriptions WHERE id = ?").bind(pro.subscriptionId).first<{ period_start: number; period_end: number }>())!;
    // the period ended an hour ago (still in grace), its $50 spent
    const start = sub.period_start - 31 * DAY;
    const end = Date.now() - 60 * 60_000;
    await h.db.prepare("UPDATE subscriptions SET period_start = ?, period_end = ?, eligible_until = ?, synced_at = 0 WHERE id = ?").bind(start, end, end + 14 * DAY, pro.subscriptionId).run();
    await h.db
      .prepare("INSERT INTO ai_ledger (account_id, period, request_id, upstream, model, attempt, reserved_micros, settled_micros, state, created_at) VALUES (?, ?, 'spent', 'anthropic', 'claude-haiku-5-5', 1, 0, ?, 'settled', ?)")
      .bind(pro.accountId, `${pro.subscriptionId}:${start}-${end}`, AI_GUARD_MICROS, Date.now())
      .run();
    // Creem has renewed it (the webhook hasn't come)
    const next = Date.now() + 29 * DAY;
    h.creem.update(pro.subscriptionId, { current_period_start_date: new Date(end).toISOString(), current_period_end_date: new Date(next).toISOString() });
    answer();
    expect((await ask(pro.credential)).status).toBe(200);
    // plan 305 (Codex review #12): the first period's refusal, answered by the renewal, isn't counted as one
    await new Promise((r) => setTimeout(r, 200));
    expect(await h.db.prepare("SELECT COUNT(*) AS n FROM ai_usage WHERE account_id = ? AND outcome = 'refused'").bind(pro.accountId).first("n")).toBe(0);
  });

  it("Astra #5: with no renewal known, a refusal in a period that's over asks again soon, never at a time already past", async () => {
    const pro = await proAccount(h, "not-renewed@example.com");
    const sub = (await h.db.prepare("SELECT period_start FROM subscriptions WHERE id = ?").bind(pro.subscriptionId).first<{ period_start: number }>())!;
    const end = Date.now() - 60 * 60_000;
    await h.db.prepare("UPDATE subscriptions SET period_end = ?, eligible_until = ? WHERE id = ?").bind(end, end + 14 * DAY, pro.subscriptionId).run();
    await h.db
      .prepare("INSERT INTO ai_ledger (account_id, period, request_id, upstream, model, attempt, reserved_micros, settled_micros, state, created_at) VALUES (?, ?, 'spent', 'anthropic', 'claude-haiku-5-5', 1, 0, ?, 'settled', ?)")
      .bind(pro.accountId, `${pro.subscriptionId}:${sub.period_start}-${end}`, AI_GUARD_MICROS, Date.now())
      .run();
    const res = await ask(pro.credential);
    const body = (await res.json()) as { error: string; until: number };
    expect(body.error).toBe("ai_guard");
    expect(body.until).toBeGreaterThan(Date.now());
  });
});

describe("review 2026-11-28: a slow Creem", () => {
  it("Fable #3: Creem hanging doesn't hold up the app: the entitlement is decided on the stored rows and the re-read finishes later", async () => {
    const pro = await proAccount(h, "slow-creem@example.com");
    await h.db.prepare("UPDATE subscriptions SET synced_at = 0 WHERE id = ?").bind(pro.subscriptionId).run();
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    h.creem.beforeAnswer = () => held;
    try {
      // answers while Creem is still holding the re-read (the test would time out otherwise)
      expect(await entitlement(pro.session)).not.toBeNull();
    } finally {
      release();
      h.creem.beforeAnswer = null;
    }
    // well inside Creem's own 10 s timeout, which the old code waited out
  }, 8_000);

  it("Fable #3: a subscription that can't come back isn't asked about again", async () => {
    const pro = await proAccount(h, "final@example.com");
    h.creem.update(pro.subscriptionId, { status: "canceled" });
    await h.db.prepare("UPDATE subscriptions SET synced_at = 0 WHERE id = ?").bind(pro.subscriptionId).run();
    expect(await entitlement(pro.session)).toBeNull();
    const calls = h.creem.calls.length;
    await h.db.prepare("UPDATE subscriptions SET synced_at = 0 WHERE id = ?").bind(pro.subscriptionId).run();
    expect(await entitlement(pro.session)).toBeNull();
    expect(h.creem.calls.length).toBe(calls);
  });
});

describe("review 2026-11-28: lookups by index", () => {
  it("Astra #12, Fable #11: expiry deletes and customer lookups use an index, never a scan", async () => {
    const plan = async (sql: string) => JSON.stringify((await h.db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all()).results);
    expect(await plan("DELETE FROM email_challenges WHERE created_at <= 1")).toContain("email_challenges_created");
    expect(await plan("SELECT 1 FROM subscriptions WHERE customer_id = 'c'")).toContain("subscriptions_customer");
    expect(await plan("SELECT 1 FROM claims WHERE customer_id = 'c'")).toContain("claims_customer");
  });
});

