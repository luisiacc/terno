import { createHmac } from "node:crypto";
import { AI_GUARD_MICROS, verifyEntitlement } from "@terno/cloud-protocol";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
// @ts-expect-error a plain script, no types
import { mockSql } from "../scripts/mock-data.mjs";
import { choosePro } from "../src/eligibility";
import { buy, install, proAccount, signIn, startWorker, statements, type Harness } from "./harness";

// Plan 301: the admin page, on the real Worker with Creem faked.
const TOKEN = "admin-token-for-tests-0123456789abcdefghij";
const ORIGIN = "http://localhost:8789";
const DAY = 24 * 60 * 60_000;

let h: Harness;
beforeAll(async () => (h = await startWorker({ vars: { ADMIN_TOKEN: TOKEN } })));
afterAll(() => h.dispose());

const loginCode = (expiry: number, secret = TOKEN) => `${expiry}.${createHmac("sha256", secret).update(`admin-login:${expiry}`).digest("hex")}`;
const get = (path: string, cookie?: string) => h.fetch(path, { redirect: "manual", headers: cookie ? { cookie } : {} });

async function login(): Promise<string> {
  const res = await get(`/admin/login?code=${encodeURIComponent(loginCode(Date.now() + 60_000))}`);
  expect(res.status).toBe(303);
  return res.headers.get("set-cookie")!.split(";")[0]!;
}

let cookie: string;
beforeAll(async () => (cookie = await login()));

function act(fields: Record<string, string>, o: { origin?: string | null; cookie?: string } = {}) {
  const headers: Record<string, string> = { "content-type": "application/x-www-form-urlencoded", cookie: o.cookie ?? cookie };
  if (o.origin !== null) headers.origin = o.origin ?? ORIGIN;
  return h.fetch("/admin/action", { method: "POST", redirect: "manual", headers, body: new URLSearchParams({ reason: "testing the admin", ...fields }).toString() });
}

/** an action that must work: its redirect names its log row */
async function done(fields: Record<string, string>): Promise<URL> {
  const res = await act(fields);
  expect(res.status, await res.clone().text()).toBe(303);
  const to = new URL(res.headers.get("location")!, ORIGIN);
  expect(Number(to.searchParams.get("done"))).toBeGreaterThan(0);
  return to;
}

const freeAccount = async (email: string) => {
  const ins = await install(h);
  return { ins, ...(await signIn(h, ins, email)) };
};
const entitlement = async (session: string) => {
  const { token } = (await (await h.post("/v1/entitlement", {}, `Session ${session}`)).json()) as { token: string | null };
  if (!token) return null;
  const v = await verifyEntitlement(token, [h.publicKey], Date.now());
  if (!v.ok) throw new Error("token didn't verify");
  return v.payload;
};
const credential = (session: string) => h.post("/v1/ai/credential", {}, `Session ${session}`);
const logRows = (accountId: string) => h.db.prepare("SELECT action, reason FROM admin_actions WHERE account_id = ? ORDER BY id").bind(accountId).all<{ action: string; reason: string }>().then((r) => r.results);
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

describe("plan 301: who may use the admin (revisions 9 and 10)", () => {
  it("doesn't exist without ADMIN_TOKEN: every admin path is a 404", async () => {
    const off = await startWorker();
    try {
      for (const path of ["/admin", "/admin/login?code=x", "/admin/account?id=x"]) expect((await off.fetch(path)).status).toBe(404);
      expect((await off.fetch("/admin/action", { method: "POST" })).status).toBe(404);
    } finally {
      await off.dispose();
    }
  });

  it("a login code works once, within its minute, and only signed with the token; the cookie is host-only and never carries the token", async () => {
    const code = loginCode(Date.now() + 60_000);
    const first = await get(`/admin/login?code=${encodeURIComponent(code)}`);
    expect(first.status).toBe(303);
    expect(first.headers.get("location")).toBe("/admin");
    const set = first.headers.get("set-cookie")!;
    // named for the port: two local servers keep their own sign-in (review #2)
    expect(set).toMatch(/^terno_admin_8789=\d+\.[0-9a-f]{64}; Path=\/admin; HttpOnly; SameSite=Strict; Max-Age=43200$/);
    expect(set).not.toContain(TOKEN);
    // used, expired, too far ahead, signed with another secret
    for (const bad of [code, loginCode(Date.now() - 1), loginCode(Date.now() + 10 * 60_000), loginCode(Date.now() + 60_000, "x".repeat(40))]) {
      expect((await get(`/admin/login?code=${encodeURIComponent(bad)}`)).status).toBe(403);
    }
  });

  it("every page needs the cookie, checked by its signature and expiry", async () => {
    expect((await get("/admin")).status).toBe(401);
    const [name, value] = cookie.split("=") as [string, string];
    const [expiry] = value.split(".");
    expect((await get("/admin", `${name}=${expiry}.${"0".repeat(64)}`)).status).toBe(401);
    expect((await get("/admin", `${name}=${Date.now() - 1}.${createHmac("sha256", TOKEN).update(`admin-cookie:${Date.now() - 1}`).digest("hex")}`)).status).toBe(401);
    expect((await get("/admin", cookie)).status).toBe(200);
  });

  it("a form posted without the configured origin is refused, and changes nothing", async () => {
    const { accountId } = await freeAccount("origin@example.com");
    const fields = { action: "grant", account: accountId, until: isoDay(Date.now() + 30 * DAY), back: `account:${accountId}` };
    expect((await act(fields, { origin: null })).status).toBe(403);
    expect((await act(fields, { origin: "http://evil.example" })).status).toBe(403);
    expect((await act(fields, { origin: "http://127.0.0.1:9999" })).status).toBe(403);
    expect(await logRows(accountId)).toEqual([]);
    // the same port on 127.0.0.1 is the same server
    expect((await act(fields, { origin: "http://127.0.0.1:8789" })).status).toBe(303);
  });

  it("every action needs a reason; without one nothing happens", async () => {
    const { accountId } = await freeAccount("reasonless@example.com");
    const res = await act({ action: "grant", account: accountId, until: isoDay(Date.now() + 30 * DAY), back: `account:${accountId}`, reason: "" });
    expect(res.status).toBe(400);
    expect(await res.text()).toContain("Write a reason");
    expect(await h.db.prepare("SELECT COUNT(*) AS n FROM subscriptions WHERE account_id = ?").bind(accountId).first("n")).toBe(0);
  });
});

describe("plan 301: the actions", () => {
  it("Give Pro: Pro until that day, not renewing, no grace; the relay takes it, with its own monthly $50", async () => {
    const free = await freeAccount("given@example.com");
    expect(await entitlement(free.session)).toBeNull();
    const until = Date.now() + 40 * DAY;
    await done({ action: "grant", account: free.accountId, until: isoDay(until), back: `account:${free.accountId}` });
    const token = await entitlement(free.session);
    // the last moment of the chosen day, so it reads as that day (review #10)
    const end = Date.parse(`${isoDay(until)}T00:00:00Z`) + DAY - 1;
    expect(token).toMatchObject({ status: "active", renews: false, periodEnd: end, graceUntil: end });
    expect(isoDay(token!.periodEnd)).toBe(isoDay(until));
    const cred = (await (await credential(free.session)).json()) as { token: string };
    h.setUpstream(() => Response.json({ content: [], usage: { input_tokens: 10, output_tokens: 2 } }));
    const res = await h.post("/v1/ai/anthropic/v1/messages", { model: "claude-haiku-5-5", max_tokens: 50, messages: [{ role: "user", content: "hi" }] }, undefined, { "x-api-key": cred.token, "anthropic-version": "2023-06-01" });
    expect(res.status).toBe(200);
    const month = new Date().toISOString().slice(0, 7);
    expect(await h.db.prepare("SELECT period FROM ai_ledger WHERE account_id = ?").bind(free.accountId).first("period")).toMatch(new RegExp(`^grant_.+:${month}$`));
    expect(await logRows(free.accountId)).toEqual([{ action: "grant", reason: "testing the admin" }]);
  });

  it("End Pro now sticks through Creem's updates, Undo brings it back, and a refund found meanwhile still ends it", async () => {
    const pro = await proAccount(h, "ended@example.com");
    await done({ action: "end", subscription: pro.subscriptionId, back: `account:${pro.accountId}` });
    expect(await entitlement(pro.session)).toBeNull();
    expect(await (await credential(pro.session)).json()).toEqual({ error: "not_pro" });
    // Creem says something newer: still ended
    h.creem.update(pro.subscriptionId, { status: "active" });
    await done({ action: "resync", account: pro.accountId, back: `account:${pro.accountId}` });
    expect(await entitlement(pro.session)).toBeNull();
    // ending again does nothing and logs nothing
    const again = await act({ action: "end", subscription: pro.subscriptionId, back: `account:${pro.accountId}` });
    expect(again.status).toBe(400);
    await done({ action: "undo_end", subscription: pro.subscriptionId, back: `account:${pro.accountId}` });
    expect(await entitlement(pro.session)).toMatchObject({ status: "active", renews: true });
    // a refund while ended: Undo can't bring it back
    await done({ action: "end", subscription: pro.subscriptionId, back: `account:${pro.accountId}` });
    h.creem.update(pro.subscriptionId, { last_transaction: { id: "tran_r", object: "transaction", status: "refunded", created_at: Date.now() } });
    const reread = await done({ action: "resync", account: pro.accountId, back: `account:${pro.accountId}` });
    // review #7: the log says the refund ended it, not "unchanged"
    expect(await h.db.prepare("SELECT detail FROM admin_actions WHERE id = ?").bind(Number(reread.searchParams.get("done"))).first("detail")).toBe(JSON.stringify({ [pro.subscriptionId]: "refund: Pro ended" }));
    await done({ action: "undo_end", subscription: pro.subscriptionId, back: `account:${pro.accountId}` });
    expect(await entitlement(pro.session)).toBeNull();
    expect(await h.db.prepare("SELECT revoked FROM subscriptions WHERE id = ?").bind(pro.subscriptionId).first("revoked")).toBe("refund");
    expect((await logRows(pro.accountId)).map((r) => r.action)).toEqual(["end", "resync", "undo_end", "end", "resync", "undo_end"]);
  });

  it("ending a paid subscription leaves Pro from a grant, which takes over the budget", async () => {
    const pro = await proAccount(h, "two-rows@example.com");
    await done({ action: "grant", account: pro.accountId, until: isoDay(Date.now() + 90 * DAY), back: `account:${pro.accountId}` });
    // the paid one leads while it applies
    expect(await entitlement(pro.session)).toMatchObject({ renews: true });
    await done({ action: "end", subscription: pro.subscriptionId, back: `account:${pro.accountId}` });
    expect(await entitlement(pro.session)).toMatchObject({ renews: false });
  });

  it("Move works for a grant only: the new address's account is Pro and the old one isn't", async () => {
    const from = await freeAccount("move-from@example.com");
    await done({ action: "grant", account: from.accountId, until: isoDay(Date.now() + 30 * DAY), back: `account:${from.accountId}` });
    const grant = (await h.db.prepare("SELECT id FROM subscriptions WHERE account_id = ? AND source = 'grant'").bind(from.accountId).first<{ id: string }>())!.id;
    const to = await done({ action: "move_grant", subscription: grant, email: "  Move-To@Example.com ", back: `account:${from.accountId}` });
    expect(await entitlement(from.session)).toBeNull();
    const target = await h.db.prepare("SELECT id FROM accounts WHERE email = 'move-to@example.com'").first<{ id: string }>();
    expect(to.searchParams.get("id")).toBe(target!.id);
    const later = await signIn(h, await install(h), "move-to@example.com");
    expect(await entitlement(later.session)).toMatchObject({ renews: false });
    expect((await logRows(from.accountId)).map((r) => r.action)).toEqual(["grant", "move_grant"]);
    expect((await logRows(target!.id)).map((r) => r.action)).toEqual(["move_grant"]);

    const paid = await proAccount(h, "paid-stays@example.com");
    const refused = await act({ action: "move_grant", subscription: paid.subscriptionId, email: "elsewhere@example.com", back: `account:${paid.accountId}` });
    expect(refused.status).toBe(400);
    expect(await h.db.prepare("SELECT account_id FROM subscriptions WHERE id = ?").bind(paid.subscriptionId).first("account_id")).toBe(paid.accountId);
  });

  it("Give a paid purchase to an email: redeemed for that address as the app would, and never once it's expired", async () => {
    const ins = await install(h);
    const purchase = await buy(h, ins);
    h.creem.pay(purchase.checkoutId);
    await h.post("/v1/claims/status", { claimId: purchase.claimId, claimSecret: purchase.claimSecret }, ins.auth);
    await done({ action: "give_claim", claim: purchase.claimId, email: "gift@example.com", back: `claim:${purchase.claimId}` });
    const claim = await h.db.prepare("SELECT c.status, a.email FROM claims c JOIN accounts a ON a.id = c.account_id WHERE c.id = ?").bind(purchase.claimId).first();
    expect(claim).toEqual({ status: "redeemed", email: "gift@example.com" });
    const owner = await signIn(h, await install(h), "gift@example.com");
    expect(await entitlement(owner.session)).toMatchObject({ status: "active" });

    // giving it again does nothing and logs nothing (review #5)
    expect((await act({ action: "give_claim", claim: purchase.claimId, email: "gift@example.com", back: `claim:${purchase.claimId}` })).status).toBe(400);
    expect(await h.db.prepare("SELECT COUNT(*) AS n FROM admin_actions WHERE action = 'give_claim' AND subject = ?").bind(purchase.claimId).first("n")).toBe(1);

    // its own paid, unowned, eligible subscription: only the 30 days are over (review #4)
    const lateIns = await install(h);
    const late = await buy(h, lateIns);
    h.creem.pay(late.checkoutId);
    await h.post("/v1/claims/status", { claimId: late.claimId, claimSecret: late.claimSecret }, lateIns.auth);
    const lateSub = await h.db.prepare("SELECT s.account_id, s.eligible_until FROM claims c JOIN subscriptions s ON s.id = c.subscription_id WHERE c.id = ?").bind(late.claimId).first<{ account_id: string | null; eligible_until: number }>();
    expect(lateSub!.account_id).toBeNull();
    expect(lateSub!.eligible_until).toBeGreaterThan(Date.now());
    await h.db.prepare("UPDATE claims SET expires_at = ? WHERE id = ?").bind(Date.now() - 1, late.claimId).run();
    expect((await act({ action: "give_claim", claim: late.claimId, email: "late@example.com", back: `claim:${late.claimId}` })).status).toBe(400);
    expect(await h.db.prepare("SELECT status FROM claims WHERE id = ?").bind(late.claimId).first("status")).toBe("paid");
    // and no account was made for the address
    expect(await h.db.prepare("SELECT COUNT(*) AS n FROM accounts WHERE email = 'late@example.com'").first("n")).toBe(0);
  });

  it("review #6: a refund found by reading Creem voids a purchase nobody redeemed, as the refund webhook does", async () => {
    const ins = await install(h);
    const purchase = await buy(h, ins);
    const sub = h.creem.pay(purchase.checkoutId);
    const status = () => h.post("/v1/claims/status", { claimId: purchase.claimId, claimSecret: purchase.claimSecret }, ins.auth).then((r) => r.json());
    expect(await status()).toMatchObject({ state: "paid" });
    h.creem.update(sub.id, { last_transaction: { id: "tran_refund", object: "transaction", status: "refunded", created_at: Date.now() } });
    await h.db.prepare("UPDATE subscriptions SET synced_at = 0 WHERE id = ?").bind(sub.id).run();
    await status();
    expect(await h.db.prepare("SELECT status FROM claims WHERE id = ?").bind(purchase.claimId).first("status")).toBe("void");
    expect(await status()).toMatchObject({ state: "none" });
  });

  it("Sign out everywhere: the session and the AI credential stop working at once", async () => {
    const pro = await proAccount(h, "signed-out@example.com");
    await done({ action: "sign_out", account: pro.accountId, back: `account:${pro.accountId}` });
    expect((await h.post("/v1/entitlement", {}, `Session ${pro.session}`)).status).toBe(401);
    const relay = await h.post("/v1/ai/anthropic/v1/messages", { model: "claude-haiku-5-5", max_tokens: 50, messages: [{ role: "user", content: "hi" }] }, undefined, { "x-api-key": pro.credential, "anthropic-version": "2023-06-01" });
    expect(relay.status).toBe(401);
  });

  it("Lift the AI limit: an account at the guard can ask again, and pressing it twice adds nothing", async () => {
    const pro = await proAccount(h, "lifted@example.com");
    const sub = (await h.db.prepare("SELECT period_start, period_end FROM subscriptions WHERE id = ?").bind(pro.subscriptionId).first<{ period_start: number; period_end: number }>())!;
    const period = `${pro.subscriptionId}:${sub.period_start}-${sub.period_end}`;
    await h.db.prepare("INSERT INTO ai_ledger (account_id, period, request_id, upstream, model, attempt, reserved_micros, settled_micros, state, created_at) VALUES (?, ?, 'spent', 'anthropic', 'claude-haiku-5-5', 1, 0, ?, 'settled', ?)").bind(pro.accountId, period, AI_GUARD_MICROS, Date.now()).run();
    const ask = () => h.post("/v1/ai/anthropic/v1/messages", { model: "claude-haiku-5-5", max_tokens: 50, messages: [{ role: "user", content: "hi" }] }, undefined, { "x-api-key": pro.credential, "anthropic-version": "2023-06-01" });
    h.setUpstream(() => Response.json({ content: [], usage: { input_tokens: 10, output_tokens: 2 } }));
    expect(await (await ask()).json()).toMatchObject({ error: "ai_guard" });
    await done({ action: "lift", account: pro.accountId, back: `account:${pro.accountId}` });
    expect(await h.db.prepare("SELECT SUM(micros) AS n FROM ai_guard_lifts WHERE account_id = ?").bind(pro.accountId).first("n")).toBe(AI_GUARD_MICROS);
    expect((await ask()).status).toBe(200);
    // only spend not lifted yet is added: the small request just made
    const spentNow = (await h.db.prepare("SELECT SUM(settled_micros) AS n FROM ai_ledger WHERE account_id = ?").bind(pro.accountId).first<number>("n"))!;
    await done({ action: "lift", account: pro.accountId, back: `account:${pro.accountId}` });
    expect(await h.db.prepare("SELECT SUM(micros) AS n FROM ai_guard_lifts WHERE account_id = ?").bind(pro.accountId).first("n")).toBe(spentNow);
    expect((await act({ action: "lift", account: pro.accountId, back: `account:${pro.accountId}` })).status).toBe(400);
  });

  it("Read again from Creem says what happened to each subscription", async () => {
    const pro = await proAccount(h, "reread@example.com");
    h.creem.update(pro.subscriptionId, { status: "scheduled_cancel" });
    await h.db.prepare("INSERT INTO subscriptions (id, account_id, status, period_start, period_end, creem_updated_at, eligible_until, synced_at) VALUES ('sub_gone_from_creem', ?, 'active', 0, 1, 0, 0, 0)").bind(pro.accountId).run();
    const to = await done({ action: "resync", account: pro.accountId, back: `account:${pro.accountId}` });
    const detail = JSON.parse((await h.db.prepare("SELECT detail FROM admin_actions WHERE id = ?").bind(Number(to.searchParams.get("done"))).first<string>("detail"))!);
    expect(detail).toEqual({ [pro.subscriptionId]: "updated: scheduled_cancel", sub_gone_from_creem: "unknown to Creem" });
    expect(await h.db.prepare("SELECT status FROM subscriptions WHERE id = ?").bind(pro.subscriptionId).first("status")).toBe("scheduled_cancel");
    // the page after it shows what happened
    expect(await (await get(`${to.pathname}${to.search}`, cookie)).text()).toContain("unknown to Creem");
  });
});

describe("plan 301: one row makes an account Pro (review #3)", () => {
  it("rows tied on how long they last pick the same one in any order, so the page and the relay share a budget", () => {
    const now = Date.now();
    const end = now + 10 * DAY;
    const row = (id: string, status: string, periodEnd: number) => ({ id, status, period_end: periodEnd, revoked: null, source: "creem", suspended_at: null });
    // active ending end - 14 days (plus its grace) ties a cancellation ending at end
    const a = row("sub_a", "active", end - 14 * DAY);
    const b = row("sub_b", "scheduled_cancel", end);
    expect(choosePro([a, b], now)!.row.id).toBe("sub_b");
    expect(choosePro([b, a], now)!.row.id).toBe("sub_b");
    const c = row("sub_c", "scheduled_cancel", end);
    expect(choosePro([b, c], now)!.row.id).toBe(choosePro([c, b], now)!.row.id);
  });
});

describe("plan 301: the pages", () => {
  it("escape what they show: an address, a search, a reason", async () => {
    await h.db.prepare("INSERT INTO accounts (id, email, created_at) VALUES ('acct_markup', '<script>x</script>@example.com', ?)").bind(Date.now()).run();
    await done({ action: "sign_out", account: "acct_markup", back: "account:acct_markup", reason: `<img src=x onerror=alert(1)> "quoted"` });
    const page = await (await get("/admin/account?id=acct_markup", cookie)).text();
    expect(page).not.toContain("<script>x");
    expect(page).not.toContain("<img src=x");
    expect(page).toContain("&lt;script&gt;x&lt;/script&gt;@example.com");
    expect(page).toContain("&lt;img src=x onerror=alert(1)&gt; &quot;quoted&quot;");
    const search = await (await get(`/admin?q=${encodeURIComponent(`"><script>alert(1)</script>`)}`, cookie)).text();
    expect(search).not.toContain("<script>alert");
    expect(search).toContain('value="&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;"');
    const res = await get("/admin", cookie);
    expect(res.headers.get("content-security-policy")).toContain("default-src 'none'");
    // not no-referrer: under it a browser posts the forms with "Origin: null", and every action is refused
    expect(res.headers.get("referrer-policy")).toBe("same-origin");
  });

  it("a search by id goes to its page; by the start of an address lists matches", async () => {
    const pro = await proAccount(h, "findme@example.com");
    expect((await get(`/admin?q=${pro.accountId}`, cookie)).headers.get("location")).toBe(`/admin/account?id=${pro.accountId}`);
    expect((await get(`/admin?q=${pro.purchase.claimId}`, cookie)).headers.get("location")).toBe(`/admin/claim?id=${pro.purchase.claimId}`);
    expect((await get(`/admin?q=${pro.subscriptionId}`, cookie)).headers.get("location")).toBe(`/admin/account?id=${pro.accountId}`);
    const listed = await (await get("/admin?q=findm", cookie)).text();
    expect(listed).toContain("findme@example.com");
    // LIKE's wildcards are taken literally
    expect(await (await get("/admin?q=%25", cookie)).text()).toContain("Nothing matches");
  });

  it("a paid purchase nobody redeemed shows its Creem ids, and Creem's customer id finds it", async () => {
    const ins = await install(h);
    const purchase = await buy(h, ins);
    const sub = h.creem.pay(purchase.checkoutId, { customer: "cust_match_me" });
    await h.post("/v1/claims/status", { claimId: purchase.claimId, claimSecret: purchase.claimSecret }, ins.auth);
    const overview = await (await get("/admin", cookie)).text();
    for (const id of ["cust_match_me", sub.id, purchase.checkoutId]) expect(overview).toContain(id);
    expect((await get("/admin?q=cust_match_me", cookie)).headers.get("location")).toBe(`/admin/claim?id=${purchase.claimId}`);
    expect(await (await get(`/admin/claim?id=${purchase.claimId}`, cookie)).text()).toContain("cust_match_me");
  });

  it("the log lists every action with its account", async () => {
    const page = await (await get("/admin/log", cookie)).text();
    expect(page).toContain("Gave Pro");
    expect(page).toContain("given@example.com");
  });
});

describe("plan 302: the admin on a deployed environment's data", () => {
  it("every page says whose data it is, so staging's never passes for this machine's", async () => {
    const remote = await startWorker({ vars: { ADMIN_TOKEN: TOKEN, ADMIN_TARGET: "Staging" } });
    try {
      const res = await remote.fetch(`/admin/login?code=${encodeURIComponent(loginCode(Date.now() + 60_000))}`, { redirect: "manual" });
      const c = res.headers.get("set-cookie")!.split(";")[0]!;
      const page = await (await remote.fetch("/admin", { headers: { cookie: c } })).text();
      expect(page).toContain("Staging's data");
      expect(page).toContain("<title>Overview · Terno Pro admin · Staging</title>");
      expect(page).not.toContain("Local · Creem test mode");
      // and a sign-in page before the cookie, too, naming the command that opens it again (review #6)
      const signedOut = await (await remote.fetch("/admin")).text();
      expect(signedOut).toContain("Staging's data");
      expect(signedOut).toContain("pnpm admin:staging");
      // review #1: nothing but the admin runs against that environment's data
      for (const path of ["/v1/installs", "/v1/auth/code", "/v1/checkout", "/v1/ai/anthropic/v1/messages"]) expect((await remote.post(path, {})).status, path).toBe(404);
      expect((await remote.fetch("/")).status).toBe(404);
    } finally {
      await remote.dispose();
    }
    expect(await (await get("/admin", cookie)).text()).toContain("Local · Creem test mode");
  });
});

describe("plan 301: the mock data (revision 12)", () => {
  it("loads into an empty database, again from scratch, and every page renders", async () => {
    const mock = await startWorker({ vars: { ADMIN_TOKEN: TOKEN } });
    try {
      // review #9 and plan 305 (Codex #12): seeded at a fixed time just after a month starts, twice, from the database
      const now = Date.UTC(2026, 11, 1, 0, 10);
      const seed = async (at = now) => mock.db.batch(statements(mockSql(at)).map((s) => mock.db.prepare(s)));
      const TABLES = ["accounts", "subscriptions", "claims", "sessions", "ai_ledger", "admin_actions", "ai_spend", "ai_usage", "ai_usage_users", "ai_usage_totals"];
      const counts = async () => Promise.all(TABLES.map((t) => mock.db.prepare(`SELECT COUNT(*) AS n, ${t.startsWith("ai_usage") ? "SUM(cost_micros)" : "0"} AS c FROM ${t}`).first()));
      await seed();
      const first = await counts();
      await seed();
      expect(await counts()).toEqual(first);
      // the grant's requests all fall in this month's bucket, however early in it
      const grant = await mock.db.prepare("SELECT COUNT(*) AS n, MIN(created_at) AS first FROM ai_ledger WHERE period LIKE '%:2026-12'").first<{ n: number; first: number }>();
      expect(grant!.n).toBe(8);
      expect(grant!.first).toBeGreaterThanOrEqual(Date.UTC(2026, 11, 1));
      // plan 305: a year of totals, the three tables agreeing
      const months = await mock.db.prepare("SELECT COUNT(DISTINCT month) AS n FROM ai_usage_totals").first<number>("n");
      expect(months).toBe(12);
      const sum = (t: string) => mock.db.prepare(`SELECT SUM(requests) AS r, SUM(cost_micros) AS c FROM ${t}`).first();
      expect(await sum("ai_usage_users")).toEqual(await sum("ai_usage"));
      expect(await sum("ai_usage_totals")).toEqual(await sum("ai_usage"));

      // and once more at the real time, for the pages (Pro, periods and the guard are judged against now)
      await seed(Date.now());
      const res = await mock.fetch(`/admin/login?code=${encodeURIComponent(loginCode(Date.now() + 60_000))}`, { redirect: "manual" });
      const c = res.headers.get("set-cookie")!.split(";")[0]!;
      const overview = await (await mock.fetch("/admin", { headers: { cookie: c } })).text();
      expect(overview).toContain("maya.chen@example.com");
      for (const { id } of (await mock.db.prepare("SELECT id FROM accounts").all<{ id: string }>()).results) {
        expect((await mock.fetch(`/admin/account?id=${id}`, { headers: { cookie: c } })).status, id).toBe(200);
        expect((await mock.fetch(`/admin/usage/account?id=${id}`, { headers: { cookie: c } })).status, id).toBe(200);
      }
      for (const { id } of (await mock.db.prepare("SELECT id FROM claims").all<{ id: string }>()).results) {
        expect((await mock.fetch(`/admin/claim?id=${id}`, { headers: { cookie: c } })).status, id).toBe(200);
      }
      // the states it promises, by the one rule
      const ines = await mock.db.prepare("SELECT id FROM accounts WHERE email = 'ines.garcia@example.com'").first<string>("id");
      expect(await (await mock.fetch(`/admin/account?id=${ines}`, { headers: { cookie: c } })).text()).toContain("$46.80 spent");
      // plan 305: twelve months charted, the one at the guard listed near it, every grouping
      const usage = await (await mock.fetch("/admin/usage", { headers: { cookie: c } })).text();
      expect(usage.match(/<g class="col[^"]*"><title>/g)?.length).toBe(24);
      expect(usage).toContain("tom.becker@example.com");
      expect(usage).toContain("At the guard");
      for (const by of ["feature", "model"]) expect((await mock.fetch(`/admin/usage?by=${by}`, { headers: { cookie: c } })).status).toBe(200);
    } finally {
      await mock.dispose();
    }
  });
});
