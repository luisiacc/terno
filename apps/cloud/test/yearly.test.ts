import { createHmac } from "node:crypto";
import { AI_GUARD_MICROS } from "@terno/cloud-protocol";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { monthOf, monthsOn } from "../src/months";
import { buy, install, PRODUCT, PRODUCT_YEARLY, proAccount, startWorker, type Harness, type ProAccount } from "./harness";

// Plan 307: Pro billed yearly ($94.99 since plan 459) beside monthly, each purchase bound to its product, the guard by month in a year.
const TOKEN = "admin-token-for-tests-0123456789abcdefghij";
const DAY = 86_400_000;
let h: Harness;
beforeAll(async () => (h = await startWorker({ vars: { ADMIN_TOKEN: TOKEN } })));
afterAll(() => h.dispose());

const claimOf = (id: string) => h.db.prepare("SELECT interval, checkout_id FROM claims WHERE id = ?").bind(id).first<{ interval: string | null; checkout_id: string }>();
const ask = (pro: ProAccount) =>
  h.post("/v1/ai/anthropic/v1/messages", { model: "claude-haiku-5-5", max_tokens: 50, messages: [{ role: "user", content: "hi" }] }, undefined, { "x-api-key": pro.credential, "anthropic-version": "2023-06-01" });
const answer = () => h.setUpstream(() => Response.json({ content: [], usage: { input_tokens: 10, output_tokens: 2 } }));

describe("plan 307: the checkout sells what was asked", () => {
  it("yearly is the yearly product's checkout, stored as such; no body (an app from before) is monthly", async () => {
    const ins = await install(h);
    const yearly = await buy(h, ins, "year");
    expect(yearly.checkoutUrl).toContain(PRODUCT_YEARLY);
    expect((await claimOf(yearly.claimId))?.interval).toBe("year");
    // Codex review #11: no body at all, as an app from before plan 307 sends it
    const res = await h.fetch("/v1/checkout", { method: "POST", headers: { authorization: ins.auth } });
    const monthly = (await res.json()) as { claimId: string; checkoutUrl: string; interval: string };
    expect(monthly.interval).toBe("month");
    expect(monthly.checkoutUrl).toContain(`/${PRODUCT}/`);
    expect(monthly.claimId).not.toBe(yearly.claimId);
    // an unknown interval is refused, never sold as something else
    expect((await h.post("/v1/checkout", { interval: "week" }, ins.auth)).status).toBe(400);
  });

  it("a pending checkout is offered again only for the same interval (a monthly one isn't reused for yearly, nor the other way)", async () => {
    const ins = await install(h);
    const monthly = await buy(h, ins, "month");
    const yearly = await buy(h, ins, "year");
    expect(yearly.checkoutUrl).not.toBe(monthly.checkoutUrl);
    expect((await buy(h, ins, "month")).checkoutUrl).toBe(monthly.checkoutUrl);
    expect((await buy(h, ins, "year")).checkoutUrl).toBe(yearly.checkoutUrl);
    // a claim from before plan 307 (no interval) was monthly
    await h.db.prepare("UPDATE claims SET interval = NULL WHERE id = ?").bind(monthly.claimId).run();
    expect((await buy(h, ins)).checkoutUrl).toBe(monthly.checkoutUrl);
  });

  it("Codex #7: a claim is settled only by a payment for its own product", async () => {
    const ins = await install(h);
    const monthly = await buy(h, ins, "month");
    // the checkout Creem holds names the other product (a mix-up, or a tampered checkout)
    h.creem.checkouts.get(monthly.checkoutId)!.product = PRODUCT_YEARLY;
    h.creem.pay(monthly.checkoutId);
    const res = await h.post("/v1/claims/status", { claimId: monthly.claimId, claimSecret: monthly.claimSecret }, ins.auth);
    expect(((await res.json()) as { state: string }).state).toBe("pending");
  });

  it("a server without the yearly product refuses yearly (503) and still sells monthly", async () => {
    const dev = await startWorker({ vars: { CREEM_PRODUCT_ID_YEARLY: "" } });
    try {
      const ins = await install(dev);
      expect((await dev.post("/v1/checkout", { interval: "year" }, ins.auth)).status).toBe(503);
      expect((await dev.post("/v1/checkout", {}, ins.auth)).status).toBe(200);
    } finally {
      await dev.dispose();
    }
  });
});

describe("plan 307: a yearly subscription", () => {
  it("is stored as yearly, and its guard runs by month: $50 refuses until the next month of the year, which allows", async () => {
    const pro = await proAccount(h, "yearly@example.com", { interval: "year" });
    const sub = (await h.db.prepare("SELECT interval, period_start, period_end FROM subscriptions WHERE id = ?").bind(pro.subscriptionId).first<{ interval: string; period_start: number; period_end: number }>())!;
    expect(sub.interval).toBe("year");
    expect(sub.period_end - sub.period_start).toBeGreaterThan(300 * DAY);
    answer();
    expect((await ask(pro)).status).toBe(200);
    // the period the request counted in is this month of the year, not the year
    const { period } = (await h.db.prepare("SELECT period FROM ai_ledger WHERE account_id = ?").bind(pro.accountId).first<{ period: string }>())!;
    expect(period).toBe(`${pro.subscriptionId}:${sub.period_start}-${monthsOn(sub.period_start, 1)}`);
    // this month's $50 spent: refused until next month (not until the year's end)
    await h.db.prepare("UPDATE ai_spend SET settled_micros = ? WHERE account_id = ? AND period = ?").bind(AI_GUARD_MICROS, pro.accountId, period).run();
    const refused = await ask(pro);
    expect(await refused.json()).toEqual({ error: "ai_guard", until: monthsOn(sub.period_start, 1) });
  });

  it("Codex review #10: the month counted is the one now falls in, from the stored dates (the year begun 40 days ago: its second)", async () => {
    const pro = await proAccount(h, "yearly-second@example.com", { interval: "year" });
    const start = Date.now() - 40 * DAY;
    await h.db.prepare("UPDATE subscriptions SET period_start = ?, period_end = ? WHERE id = ?").bind(start, monthsOn(start, 12), pro.subscriptionId).run();
    answer();
    expect((await ask(pro)).status).toBe(200);
    const { period } = (await h.db.prepare("SELECT period FROM ai_ledger WHERE account_id = ?").bind(pro.accountId).first<{ period: string }>())!;
    expect(period).toBe(`${pro.subscriptionId}:${monthsOn(start, 1)}-${monthsOn(start, 2)}`);
    await h.db.prepare("UPDATE ai_spend SET settled_micros = ? WHERE account_id = ? AND period = ?").bind(AI_GUARD_MICROS, pro.accountId, period).run();
    expect(await (await ask(pro)).json()).toEqual({ error: "ai_guard", until: monthsOn(start, 2) });
  });

  it("Codex review #6: a yearly row without a start, past its end (grace), keeps counting its last month, never a fresh one", async () => {
    const pro = await proAccount(h, "yearly-nostart@example.com", { interval: "year" });
    const end = Date.now() - 60 * 60_000;
    await h.db.prepare("UPDATE subscriptions SET period_start = NULL, period_end = ?, eligible_until = ? WHERE id = ?").bind(end, end + 14 * DAY, pro.subscriptionId).run();
    answer();
    expect((await ask(pro)).status).toBe(200);
    const { period } = (await h.db.prepare("SELECT period FROM ai_ledger WHERE account_id = ?").bind(pro.accountId).first<{ period: string }>())!;
    const last = new Date(end - 1);
    expect(period).toBe(`${pro.subscriptionId}:${last.getUTCFullYear()}-${String(last.getUTCMonth() + 1).padStart(2, "0")}`);
  });

  it("a monthly subscription's guard is its own period, as before", async () => {
    const pro = await proAccount(h, "monthly@example.com");
    const sub = (await h.db.prepare("SELECT interval, period_start, period_end FROM subscriptions WHERE id = ?").bind(pro.subscriptionId).first<{ interval: string; period_start: number; period_end: number }>())!;
    expect(sub.interval).toBe("month");
    answer();
    expect((await ask(pro)).status).toBe(200);
    const { period } = (await h.db.prepare("SELECT period FROM ai_ledger WHERE account_id = ?").bind(pro.accountId).first<{ period: string }>())!;
    expect(period).toBe(`${pro.subscriptionId}:${sub.period_start}-${sub.period_end}`);
  });

  it("the admin shows it as yearly, and its margin against $7.92 a month", async () => {
    const pro = await proAccount(h, "yearly-admin@example.com", { interval: "year" });
    const expiry = Date.now() + 60_000;
    const login = await h.fetch(`/admin/login?code=${encodeURIComponent(`${expiry}.${createHmac("sha256", TOKEN).update(`admin-login:${expiry}`).digest("hex")}`)}`, { redirect: "manual" });
    const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
    expect(await (await h.fetch(`/admin/account?id=${pro.accountId}`, { headers: { cookie } })).text()).toContain("Creem · yearly");
    expect(await (await h.fetch(`/admin/usage/account?id=${pro.accountId}`, { headers: { cookie } })).text()).toContain("against $7.92 a month (billed yearly)");
  });
});

describe("plan 307: a year in months", () => {
  it("each month from the year's own start, the month's last day where it has no such day, the last one past the end", () => {
    const jan31 = Date.UTC(2027, 0, 31, 9, 30);
    expect(new Date(monthsOn(jan31, 1)).toISOString()).toBe("2027-02-28T09:30:00.000Z");
    expect(new Date(monthsOn(jan31, 2)).toISOString()).toBe("2027-03-31T09:30:00.000Z");
    expect(new Date(monthsOn(Date.UTC(2028, 0, 31), 1)).toISOString()).toBe("2028-02-29T00:00:00.000Z");
    const end = monthsOn(jan31, 12);
    expect(monthOf(jan31, end, jan31)).toEqual([jan31, monthsOn(jan31, 1)]);
    expect(monthOf(jan31, end, monthsOn(jan31, 1))).toEqual([monthsOn(jan31, 1), monthsOn(jan31, 2)]);
    expect(monthOf(jan31, end, monthsOn(jan31, 1) - 1)).toEqual([jan31, monthsOn(jan31, 1)]);
    // past the year's end (a renewal not heard of yet): the last month still counts, ending at the year's end
    expect(monthOf(jan31, end, end + 5 * DAY)).toEqual([monthsOn(jan31, 11), end]);
  });
});
