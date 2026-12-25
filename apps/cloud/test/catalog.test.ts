import { createHmac } from "node:crypto";
import { AI_GUARD_MICROS, entitlementPayload, plansResponse, RELAY_HINT_HEADER } from "@terno/cloud-protocol";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { buy, deliver, install, PRODUCT, proAccount, startWorker, type Harness, type ProAccount } from "./harness";

// Plan 308: Pro's plans on the server, changed from the admin with no app update: tiers, products, limits, the upgrade
// prompt, checkout by tier, and moving a subscriber up through Creem's change API without billing twice.
const TOKEN = "admin-token-for-tests-0123456789abcdefghij";
const ORIGIN = "http://localhost:8789";
const PLUS_MONTH = "prod_test_plus_month";
const PLUS_YEAR = "prod_test_plus_year";
let h: Harness;
let cookie = "";
beforeAll(async () => {
  h = await startWorker({ vars: { ADMIN_TOKEN: TOKEN } });
  const expiry = Date.now() + 60_000;
  const login = await h.fetch(`/admin/login?code=${encodeURIComponent(`${expiry}.${createHmac("sha256", TOKEN).update(`admin-login:${expiry}`).digest("hex")}`)}`, { redirect: "manual" });
  cookie = login.headers.get("set-cookie")!.split(";")[0]!;
});
afterAll(() => h.dispose());

const act = (fields: Record<string, string>, o: { origin?: string } = {}) =>
  h.fetch("/admin/action", {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded", cookie, origin: o.origin ?? ORIGIN },
    body: new URLSearchParams({ reason: "testing plans", ...fields }).toString(),
  });
const done = async (fields: Record<string, string>) => {
  const res = await act(fields);
  expect(res.status, await res.clone().text()).toBe(303);
};
const catalog = async (lang = "en") => plansResponse.parse(await (await h.fetch(`/v1/plans?lang=${lang}`)).json());
/** Pro+'s words, as the Plans page's "Change what customers read" sends them */
const words = (o: Record<string, string> = {}) => ({
  action: "plan_words",
  tier: "pro_plus",
  en_name: "Pro+",
  en_tagline: "For heavy AI use",
  en_benefits: "Four times the AI\nEverything in Pro",
  es_name: "Pro+",
  es_tagline: "Para mucho uso de la IA",
  es_benefits: "Cuatro veces la IA\nTodo lo de Pro",
  ...o,
});
const sell = (tier: string, on: boolean) => ({ action: "plan_sale", tier, sell: on ? "1" : "0" });
const ai = (tier: string, guard: string, prompt = "") => ({ action: "plan_ai", tier, guard, prompt });
const ask = (pro: ProAccount) =>
  h.post("/v1/ai/anthropic/v1/messages", { model: "claude-haiku-5-5", max_tokens: 50, messages: [{ role: "user", content: "hi" }] }, undefined, { "x-api-key": pro.credential, "anthropic-version": "2023-06-01" });
const answer = () => h.setUpstream(() => Response.json({ content: [], usage: { input_tokens: 10, output_tokens: 2 } }));
const tokenOf = (token: string) => JSON.parse(Buffer.from(token.split(".")[0]!, "base64url").toString()) as Record<string, unknown>;
const spendAt = async (pro: ProAccount, micros: number) => {
  const { period } = (await h.db.prepare("SELECT period FROM ai_ledger WHERE account_id = ? ORDER BY created_at DESC LIMIT 1").bind(pro.accountId).first<{ period: string }>())!;
  await h.db.prepare("UPDATE ai_spend SET settled_micros = ? WHERE account_id = ? AND period = ?").bind(micros, pro.accountId, period).run();
};

describe("plan 308: the catalog, before anyone touches the admin", () => {
  it("is Pro alone, at $11.99 and $94.99, worded by the app (no words of its own), and never shows a product id", async () => {
    const body = await (await h.fetch("/v1/plans?lang=es")).text();
    expect(body).not.toContain("prod_");
    const cat = plansResponse.parse(JSON.parse(body));
    expect(cat.tiers).toEqual([{ id: "pro", rank: 10, lang: "", name: "Pro", tagline: "", benefits: [], month: { cents: 1199, currency: "USD" }, year: { cents: 9499, currency: "USD" } }]);
    expect(cat.known).toEqual([{ id: "pro", rank: 10, name: "Pro" }]);
  });

  it("a token keeps plan 'pro' and adds the tier; an app from before plan 308 (no tierId in its schema) still reads it as Pro", async () => {
    const pro = await proAccount(h, "token@example.com");
    const token = ((await (await h.post("/v1/entitlement", {}, `Session ${pro.session}`)).json()) as { token: string }).token;
    // and how it's billed, so the app offers an upgrade in that interval
    expect(tokenOf(token)).toMatchObject({ plan: "pro", tierId: "pro", interval: "month" });
    const yearly = await proAccount(h, "token-year@example.com", { interval: "year" });
    expect(tokenOf(((await (await h.post("/v1/entitlement", {}, `Session ${yearly.session}`)).json()) as { token: string }).token)).toMatchObject({ interval: "year" });
    const before308 = entitlementPayload.omit({ tierId: true, interval: true });
    expect(before308.safeParse(tokenOf(token)).success).toBe(true);
    // and a tier it never heard of is still Pro to it
    expect(before308.safeParse({ ...tokenOf(token), tierId: "pro_plus" }).success).toBe(true);
    expect(z.object({ tierId: entitlementPayload.shape.tierId }).safeParse({ tierId: "Pro Plus!" }).success).toBe(false);
  });
});

describe("plan 308: the admin's Plans page", () => {
  it("adds a plan off sale, prices it only from Creem, and sells it only once it has a price and its name in both languages", async () => {
    // added from its name, at the bottom of the list (the biggest), off sale
    await done({ action: "plan_add", en_name: "Pro+", es_name: "", guard: "120" });
    expect((await act({ action: "plan_add", en_name: "Pro+", es_name: "" })).status).toBe(400);
    await done(words());
    // on sale with no price: refused, saying what's missing
    const early = await act(sell("pro_plus", true));
    expect(early.status).toBe(400);
    expect(await early.text()).toContain("add a price");
    // a product Creem doesn't have, one billed otherwise, one not in test mode: refused
    expect((await act({ action: "product_add", tier: "pro_plus", interval: "month", product: "prod_test_nowhere" })).status).toBe(400);
    h.creem.product(PLUS_MONTH, 6000, "every-month");
    h.creem.product(PLUS_YEAR, 57_600, "every-year");
    h.creem.product("prod_live_plus", 6000, "every-month", { mode: "prod" });
    expect((await act({ action: "product_add", tier: "pro_plus", interval: "year", product: PLUS_MONTH })).status).toBe(400);
    expect((await act({ action: "product_add", tier: "pro_plus", interval: "month", product: "prod_live_plus" })).status).toBe(400);
    await done({ action: "product_add", tier: "pro_plus", interval: "month", product: PLUS_MONTH });
    await done({ action: "product_add", tier: "pro_plus", interval: "year", product: PLUS_YEAR });
    // a nudge past the allowance: refused
    expect((await act(ai("pro_plus", "120", "200"))).status).toBe(400);
    // a write from another origin: refused, nothing changed
    expect((await act(sell("pro_plus", true), { origin: "https://evil.example" })).status).toBe(403);
    expect((await catalog()).tiers.map((t) => t.id)).toEqual(["pro"]);
    // a note for the log is optional
    await done({ ...sell("pro_plus", true), reason: "" });
    // on sale, its Spanish name can't be taken away
    expect((await act(words({ es_name: "" }))).status).toBe(400);
    const cat = await catalog("es");
    expect(cat.tiers.map((t) => [t.id, t.name, t.lang, t.month?.cents, t.year?.cents])).toEqual([
      ["pro", "Pro", "", 1199, 9499],
      ["pro_plus", "Pro+", "es", 6000, 57_600],
    ]);
    expect(cat.tiers[1]!.benefits).toEqual(["Cuatro veces la IA", "Todo lo de Pro"]);
    // each save is logged with what it changed
    const log = (await h.db.prepare("SELECT action, subject, detail FROM admin_actions WHERE action LIKE 'plan_%' OR action = 'product_add' ORDER BY id").all<{ action: string; subject: string; detail: string }>()).results;
    expect(log.map((l) => l.action)).toEqual(["plan_add", "plan_words", "product_add", "product_add", "plan_sale"]);
    expect(JSON.parse(log.at(-1)!.detail)).toMatchObject({ before: { offered: false }, after: { offered: true } });
    // the page shows it, its words escaped
    const page = await (await h.fetch("/admin/plans", { headers: { cookie } })).text();
    expect(page).toContain(PLUS_MONTH);
    expect(page).toContain("Pro+");
    // no jargon (the owner, 2026-11-29)
    expect(page.replace(/<style>[\s\S]*?<\/style>/, "").replace(/<[^>]+>/g, " ")).not.toMatch(/\brank\b|\btier\b|Offered|guard/i);
  });

  it("moves a plan up or down the list, which is the order the app shows and what counts as bigger", async () => {
    const order = async () => (await catalog()).known.sort((a, b) => a.rank - b.rank).map((t) => t.id);
    expect(await order()).toEqual(["pro", "pro_plus"]);
    await done({ action: "plan_move", tier: "pro_plus", dir: "up", reason: "" });
    expect(await order()).toEqual(["pro_plus", "pro"]);
    expect((await act({ action: "plan_move", tier: "pro_plus", dir: "up" })).status).toBe(400);
    await done({ action: "plan_move", tier: "pro_plus", dir: "down" });
    expect(await order()).toEqual(["pro", "pro_plus"]);
  });
});

describe("plan 308: buying by tier", () => {
  it("a tier's checkout, on the catalog the app showed; a changed catalog is refused; Pro's env products stay known when replaced", async () => {
    const ins = await install(h);
    const { revision } = await catalog();
    const res = await h.post("/v1/checkout", { tier: "pro_plus", interval: "month", revision }, ins.auth);
    const made = (await res.json()) as { claimId: string; checkoutUrl: string; tier: string };
    expect([res.status, made.tier]).toEqual([200, "pro_plus"]);
    expect(made.checkoutUrl).toContain(PLUS_MONTH);
    expect(await h.db.prepare("SELECT tier, product FROM claims WHERE id = ?").bind(made.claimId).first()).toEqual({ tier: "pro_plus", product: PLUS_MONTH });
    expect((await h.post("/v1/checkout", { tier: "pro_plus", revision: revision - 1 }, ins.auth)).status).toBe(409);
    expect((await h.post("/v1/checkout", { tier: "nope" }, ins.auth)).status).toBe(503);
    // an app from before: Pro's product
    expect(((await buy(h, await install(h))).checkoutUrl)).toContain(`/${PRODUCT}/`);
  });

  it("paid, the subscription is its tier's, the token names it, and its limit is the tier's", async () => {
    const plus = await proAccount(h, "plus@example.com", { tier: "pro_plus" });
    expect(await h.db.prepare("SELECT tier FROM subscriptions WHERE id = ?").bind(plus.subscriptionId).first("tier")).toBe("pro_plus");
    const token = ((await (await h.post("/v1/entitlement", {}, `Session ${plus.session}`)).json()) as { token: string }).token;
    expect(tokenOf(token)).toMatchObject({ plan: "pro", tierId: "pro_plus" });
    answer();
    expect((await ask(plus)).status).toBe(200);
    // $60 spent: past Pro's $50, within Pro+'s $120
    await spendAt(plus, 60_000_000);
    expect((await ask(plus)).status).toBe(200);
    await spendAt(plus, 120_000_000);
    expect(((await (await ask(plus)).json()) as { error: string }).error).toBe("ai_guard");
  });
});

describe("plan 308: Pro's limit and the upgrade prompt, from the admin", () => {
  it("Pro's limit lowered applies at once; past the prompt amount the answer suggests the higher tier", async () => {
    const pro = await proAccount(h, "limited@example.com");
    answer();
    const first = await ask(pro);
    expect(first.headers.get(RELAY_HINT_HEADER)).toBeNull();
    await done(ai("pro", "15", "10"));
    await spendAt(pro, 11_000_000);
    const hinted = await ask(pro);
    expect([hinted.status, hinted.headers.get(RELAY_HINT_HEADER)]).toEqual([200, "upgrade"]);
    // and when the month's allowance renews, for the app to say
    expect(Number(hinted.headers.get("x-terno-hint-until"))).toBeGreaterThan(Date.now());
    await spendAt(pro, 15_000_000);
    expect(((await (await ask(pro)).json()) as { error: string }).error).toBe("ai_guard");
    // with no higher tier offered, no suggestion
    await done(sell("pro_plus", false));
    await spendAt(pro, 11_000_000);
    expect((await ask(pro)).headers.get(RELAY_HINT_HEADER)).toBeNull();
    await done(sell("pro_plus", true));
    await done(ai("pro", String(AI_GUARD_MICROS / 1_000_000)));
  });
});

describe("plan 308: moving a subscriber up", () => {
  const change = (pro: ProAccount, tier: string, revision: number) => h.post("/v1/subscription/change", { tier, revision }, `Session ${pro.session}`);

  it("moves the subscription through Creem's change API (charged now), reads it back, and answers the new token", async () => {
    const pro = await proAccount(h, "upgrade@example.com");
    const { revision } = await catalog();
    const res = await change(pro, "pro_plus", revision);
    expect(res.status).toBe(200);
    expect(h.creem.upgrades.at(-1)).toEqual({ id: pro.subscriptionId, product_id: PLUS_MONTH, update_behavior: "proration-charge-immediately" });
    expect(tokenOf(((await res.json()) as { token: string }).token)).toMatchObject({ plan: "pro", tierId: "pro_plus" });
    expect(await h.db.prepare("SELECT tier FROM subscriptions WHERE id = ?").bind(pro.subscriptionId).first("tier")).toBe("pro_plus");
    // already there: nothing higher to move to
    expect((await change(pro, "pro_plus", revision)).status).toBe(409);
  });

  it("a timeout after Creem charged is settled from Creem, never charged twice; a refusal before is said", async () => {
    const { revision } = await catalog();
    const charged = await proAccount(h, "charged@example.com");
    h.creem.upgradeFails = "after";
    const calls = h.creem.upgrades.length;
    expect((await change(charged, "pro_plus", revision)).status).toBe(200);
    expect(h.creem.upgrades.length).toBe(calls + 1);
    expect(await h.db.prepare("SELECT tier FROM subscriptions WHERE id = ?").bind(charged.subscriptionId).first("tier")).toBe("pro_plus");

    // Codex code review #2: no answer, and Creem still on the old product: it stays locked (the charge may yet land), and
    // only a try after the lock is stale, on Creem's word, goes again
    const unanswered = await proAccount(h, "unanswered@example.com");
    h.creem.upgradeFails = "before";
    expect((await change(unanswered, "pro_plus", revision)).status).toBe(409);
    expect(await h.db.prepare("SELECT tier FROM subscriptions WHERE id = ?").bind(unanswered.subscriptionId).first("tier")).toBe("pro");
    const tries = () => h.creem.upgrades.filter((u) => u.id === unanswered.subscriptionId).length;
    expect((await change(unanswered, "pro_plus", revision)).status).toBe(409);
    expect(tries()).toBe(1);
    await h.db.prepare("UPDATE tier_changes SET created_at = ? WHERE subscription_id = ?").bind(Date.now() - 5 * 60_000, unanswered.subscriptionId).run();
    expect((await change(unanswered, "pro_plus", revision)).status).toBe(200);
    expect(tries()).toBe(2);

    // Creem's own refusal charged nothing: said, and may be tried again at once
    const refused = await proAccount(h, "refused@example.com");
    h.creem.upgradeFails = "refused";
    expect((await change(refused, "pro_plus", revision)).status).toBe(409);
    expect(await h.db.prepare("SELECT tier FROM subscriptions WHERE id = ?").bind(refused.subscriptionId).first("tier")).toBe("pro");
    expect((await change(refused, "pro_plus", revision)).status).toBe(200);
  });

  it("Codex code review #1, #9: an interval other than the one priced is refused; a paid purchase waiting refuses until it's expired", async () => {
    const { revision } = await catalog();
    const pro = await proAccount(h, "terms@example.com");
    expect((await h.post("/v1/subscription/change", { tier: "pro_plus", revision, interval: "year" }, `Session ${pro.session}`)).status).toBe(409);
    expect(h.creem.upgrades.filter((u) => u.id === pro.subscriptionId)).toEqual([]);
    // another purchase paid on this install, not yet confirmed: that one comes first
    const another = await buy(h, pro.ins);
    h.creem.pay(another.checkoutId);
    expect((await h.post("/v1/claims/status", { claimId: another.claimId, claimSecret: another.claimSecret }, pro.ins.auth)).status).toBe(200);
    expect((await change(pro, "pro_plus", revision)).status).toBe(409);
    // past its time to be redeemed, it no longer stands in the way
    await h.db.prepare("UPDATE claims SET expires_at = ? WHERE id = ?").bind(Date.now() - 1000, another.claimId).run();
    expect((await h.post("/v1/subscription/change", { tier: "pro_plus", revision, interval: "month" }, `Session ${pro.session}`)).status).toBe(200);
  });

  it("Codex code review #6: a resync that read Creem before the upgrade never puts the old tier back", async () => {
    const { revision } = await catalog();
    const pro = await proAccount(h, "late-resync@example.com");
    const before = structuredClone(h.creem.subscriptions.get(pro.subscriptionId)!);
    expect((await change(pro, "pro_plus", revision)).status).toBe(200);
    // Creem answers a read with the snapshot from before the change (a resync begun earlier, finishing now)
    const after = h.creem.subscriptions.get(pro.subscriptionId)!;
    h.creem.subscriptions.set(pro.subscriptionId, before);
    expect((await deliver(h, { id: "evt_late_resync", eventType: "subscription.update", object: { id: pro.subscriptionId } })).status).toBe(200);
    expect(await h.db.prepare("SELECT tier FROM subscriptions WHERE id = ?").bind(pro.subscriptionId).first("tier")).toBe("pro_plus");
    h.creem.subscriptions.set(pro.subscriptionId, after);
  });

  it("one change at a time; a changed catalog, a paid purchase waiting, or no tier in its interval refuses", async () => {
    const { revision } = await catalog();
    const pro = await proAccount(h, "locked@example.com");
    await h.db
      .prepare("INSERT INTO tier_changes (subscription_id, account_id, from_product, to_product, state, created_at, updated_at) VALUES (?, ?, 'pro:month', ?, 'started', ?, ?)")
      .bind(pro.subscriptionId, pro.accountId, PLUS_MONTH, Date.now(), Date.now())
      .run();
    expect((await change(pro, "pro_plus", revision)).status).toBe(409);
    expect(h.creem.upgrades.filter((u) => u.id === pro.subscriptionId)).toEqual([]);
    // the open one gone stale: settled from Creem (unchanged), then this one goes
    await h.db.prepare("UPDATE tier_changes SET created_at = ? WHERE subscription_id = ?").bind(Date.now() - 5 * 60_000, pro.subscriptionId).run();
    expect((await change(pro, "pro_plus", revision)).status).toBe(200);

    const stale = await proAccount(h, "stale@example.com");
    expect((await change(stale, "pro_plus", revision - 1)).status).toBe(409);

    // a yearly subscriber, Pro+ sold yearly too: moves within yearly; with no yearly Pro+, refused
    const yearly = await proAccount(h, "yearly-up@example.com", { interval: "year" });
    await done({ action: "product_retire", product: PLUS_YEAR });
    expect((await change(yearly, "pro_plus", (await catalog()).revision)).status).toBe(503);
  });

  it("plan 550 (Codex review): a stale Pro row upgraded to Pro+ in Creem (same period) retries at Pro+'s limit instead of pausing AI", async () => {
    const pro = await proAccount(h, "creem-upgraded@example.com");
    answer();
    expect((await ask(pro)).status).toBe(200);
    // spend has reached Pro's $50 limit; Creem upgraded the subscription to Pro+ with unchanged period dates, while our row is stale
    await spendAt(pro, AI_GUARD_MICROS);
    const before = h.creem.subscriptions.get(pro.subscriptionId)!;
    const periodStart = before.current_period_start_date;
    const periodEnd = before.current_period_end_date;
    h.creem.update(pro.subscriptionId, { product: { id: PLUS_MONTH } });
    expect([before.current_period_start_date, before.current_period_end_date]).toEqual([periodStart, periodEnd]);
    await h.db.prepare("UPDATE subscriptions SET synced_at = 0 WHERE id = ?").bind(pro.subscriptionId).run();

    // issuing a credential doesn't wait on Creem for a Pro row; the relay refreshes after the guard refusal and retries once at Pro+'s $120 limit
    const cred = await h.post("/v1/ai/credential", {}, `Session ${pro.session}`);
    expect(cred.status).toBe(200);
    const { token } = (await cred.json()) as { token: string };
    const creemBefore = h.creem.calls.length;
    const upgraded = await h.post("/v1/ai/anthropic/v1/messages", { model: "claude-haiku-5-5", max_tokens: 50, messages: [{ role: "user", content: "hi" }] }, undefined, { "x-api-key": token, "anthropic-version": "2023-06-01" });
    await upgraded.text();
    expect(upgraded.status).toBe(200);
    expect(await h.db.prepare("SELECT tier FROM subscriptions WHERE id = ?").bind(pro.subscriptionId).first("tier")).toBe("pro_plus");
    expect(h.creem.calls.length - creemBefore).toBe(1);

    // a stale row whose guard didn't increase is not retried
    const unchanged = await proAccount(h, "creem-unchanged@example.com");
    expect((await ask(unchanged)).status).toBe(200);
    await spendAt(unchanged, AI_GUARD_MICROS);
    await h.db.prepare("UPDATE subscriptions SET synced_at = 0 WHERE id = ?").bind(unchanged.subscriptionId).run();
    const upstreamBefore = h.upstreamCalls.length;
    const stillCapped = await ask(unchanged);
    expect([stillCapped.status, ((await stillCapped.json()) as { error: string }).error]).toEqual([429, "ai_guard"]);
    expect(h.upstreamCalls.length).toBe(upstreamBefore);

    // upgraded in Creem, but spending already reached Pro+'s $120 limit too: single retry only, still refused
    const overPlus = await proAccount(h, "creem-over-plus@example.com");
    expect((await ask(overPlus)).status).toBe(200);
    await spendAt(overPlus, 120_000_000);
    h.creem.update(overPlus.subscriptionId, { product: { id: PLUS_MONTH } });
    await h.db.prepare("UPDATE subscriptions SET synced_at = 0 WHERE id = ?").bind(overPlus.subscriptionId).run();
    const overCreem = h.creem.calls.length;
    const overRes = await ask(overPlus);
    expect([overRes.status, ((await overRes.json()) as { error: string }).error]).toEqual([429, "ai_guard"]);
    expect(h.creem.calls.length - overCreem).toBe(1);

    // canceled in Creem while stale: not retried
    const canceled = await proAccount(h, "creem-canceled@example.com");
    expect((await ask(canceled)).status).toBe(200);
    await spendAt(canceled, AI_GUARD_MICROS);
    h.creem.update(canceled.subscriptionId, { status: "canceled" });
    await h.db.prepare("UPDATE subscriptions SET synced_at = 0 WHERE id = ?").bind(canceled.subscriptionId).run();
    const canceledRes = await ask(canceled);
    expect([canceledRes.status, ((await canceledRes.json()) as { error: string }).error]).toEqual([429, "ai_guard"]);
  });

  it("plan 550 (Codex re-review): reservation-level too_large refreshes a stale Pro row upgraded to Pro+ and retries once; non-upgraded, canceled, over-upgraded, and validation too_large do not", async () => {
    answer();
    // Valid Opus request reserving ~$1.09: exceeds a $1 Pro allowance at reservation time, within Pro+'s $120 allowance
    const largeBody = { model: "claude-opus-5-5", max_tokens: 16_000, messages: [{ role: "user", content: "x".repeat(150_000) }] };
    const askLarge = (token: string, body: Record<string, unknown> = largeBody) =>
      h.post("/v1/ai/anthropic/v1/messages", body, undefined, { "x-api-key": token, "anthropic-version": "2023-06-01" });

    await done(ai("pro", "1"));
    try {
      // Stale Pro row upgraded to Pro+ in Creem (same period): reservation too_large refreshes once and succeeds at Pro+'s limit
      const upgraded = await proAccount(h, "creem-upgraded-large@example.com");
      const before = h.creem.subscriptions.get(upgraded.subscriptionId)!;
      const periodStart = before.current_period_start_date;
      const periodEnd = before.current_period_end_date;
      h.creem.update(upgraded.subscriptionId, { product: { id: PLUS_MONTH } });
      expect([before.current_period_start_date, before.current_period_end_date]).toEqual([periodStart, periodEnd]);
      await h.db.prepare("UPDATE subscriptions SET synced_at = 0 WHERE id = ?").bind(upgraded.subscriptionId).run();

      const cred = await h.post("/v1/ai/credential", {}, `Session ${upgraded.session}`);
      expect(cred.status).toBe(200);
      const { token } = (await cred.json()) as { token: string };
      const creemBefore = h.creem.calls.length;
      const res = await askLarge(token);
      await res.text();
      expect(res.status).toBe(200);
      expect(await h.db.prepare("SELECT tier FROM subscriptions WHERE id = ?").bind(upgraded.subscriptionId).first("tier")).toBe("pro_plus");
      expect(h.creem.calls.length - creemBefore).toBe(1);

      // Stale Pro row NOT upgraded in Creem: returns original too_large without retrying upstream
      const unchanged = await proAccount(h, "creem-unchanged-large@example.com");
      await h.db.prepare("UPDATE subscriptions SET synced_at = 0 WHERE id = ?").bind(unchanged.subscriptionId).run();
      const unchangedCreem = h.creem.calls.length;
      const unchangedUpstream = h.upstreamCalls.length;
      const unchangedRes = await askLarge(unchanged.credential);
      expect([unchangedRes.status, ((await unchangedRes.json()) as { error: string }).error]).toEqual([400, "too_large"]);
      expect(h.creem.calls.length - unchangedCreem).toBe(1);
      expect(h.upstreamCalls.length).toBe(unchangedUpstream);

      // Stale Pro row canceled in Creem: returns original too_large without retrying upstream
      const canceled = await proAccount(h, "creem-canceled-large@example.com");
      h.creem.update(canceled.subscriptionId, { status: "canceled" });
      await h.db.prepare("UPDATE subscriptions SET synced_at = 0 WHERE id = ?").bind(canceled.subscriptionId).run();
      const canceledUpstream = h.upstreamCalls.length;
      const canceledRes = await askLarge(canceled.credential);
      expect([canceledRes.status, ((await canceledRes.json()) as { error: string }).error]).toEqual([400, "too_large"]);
      expect(h.upstreamCalls.length).toBe(canceledUpstream);

      // Validation-level too_large (before reservation) never triggers a Creem refresh even on a stale upgraded row
      const invalid = await proAccount(h, "creem-validation-large@example.com");
      h.creem.update(invalid.subscriptionId, { product: { id: PLUS_MONTH } });
      await h.db.prepare("UPDATE subscriptions SET synced_at = 0 WHERE id = ?").bind(invalid.subscriptionId).run();
      const invalidCreem = h.creem.calls.length;
      const invalidRes = await askLarge(invalid.credential, { model: "claude-opus-5-5", max_tokens: 16_001, messages: [{ role: "user", content: "hi" }] });
      expect([invalidRes.status, ((await invalidRes.json()) as { error: string }).error]).toEqual([400, "too_large"]);
      expect(h.creem.calls.length - invalidCreem).toBe(0);
      expect(await h.db.prepare("SELECT tier FROM subscriptions WHERE id = ?").bind(invalid.subscriptionId).first("tier")).toBe("pro");

      // Upgraded in Creem, but reservation still exceeds Pro+'s limit too: single refresh and retry only, returns too_large
      await done(ai("pro_plus", "1.05"));
      const overPlus = await proAccount(h, "creem-over-plus-large@example.com");
      h.creem.update(overPlus.subscriptionId, { product: { id: PLUS_MONTH } });
      await h.db.prepare("UPDATE subscriptions SET synced_at = 0 WHERE id = ?").bind(overPlus.subscriptionId).run();
      const overCreem = h.creem.calls.length;
      const overUpstream = h.upstreamCalls.length;
      const overRes = await askLarge(overPlus.credential);
      expect([overRes.status, ((await overRes.json()) as { error: string }).error]).toEqual([400, "too_large"]);
      expect(h.creem.calls.length - overCreem).toBe(1);
      expect(h.upstreamCalls.length).toBe(overUpstream);
    } finally {
      await done(ai("pro", String(AI_GUARD_MICROS / 1_000_000)));
      await done(ai("pro_plus", "120"));
    }
  });
});
