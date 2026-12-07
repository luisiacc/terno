import { createHash } from "node:crypto";
import { checkoutResponse, claimStatusResponse, entitlementResponse, installResponse, verifyEntitlement } from "@terno/cloud-protocol";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buy, deliver, install, proAccount, signIn, startWorker, type Harness, type Install, type Purchase } from "./harness";

const DAY = 86_400_000;
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

let h: Harness;
beforeAll(async () => (h = await startWorker()));
afterAll(() => h.dispose());

const status = async (ins: Install, p: Pick<Purchase, "claimId" | "claimSecret">) => {
  const res = await h.post("/v1/claims/status", { claimId: p.claimId, claimSecret: p.claimSecret }, ins.auth);
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
};
/** lets claims/status ask Creem again at once (it asks at most every 5 s) */
const recheck = (claimId: string) => h.db.prepare("UPDATE claims SET checked_at = NULL WHERE id = ?").bind(claimId).run();
const claimRow = (id: string) => h.db.prepare("SELECT * FROM claims WHERE id = ?").bind(id).first<Record<string, unknown>>();
const subRow = (id: string) => h.db.prepare("SELECT * FROM subscriptions WHERE id = ?").bind(id).first<Record<string, unknown>>();
const redeem = (session: string, p: Pick<Purchase, "claimId" | "claimSecret">) => h.post("/v1/claims/redeem", { claimId: p.claimId, claimSecret: p.claimSecret }, `Session ${session}`);
const entitlement = async (session: string) => entitlementResponse.parse(await (await h.post("/v1/entitlement", {}, `Session ${session}`)).json()).token;
/** the subscription is re-read from Creem on the next decision */
const stale = (subId: string) => h.db.prepare("UPDATE subscriptions SET synced_at = 0 WHERE id = ?").bind(subId).run();

describe("plan 298: installs", () => {
  it("creates an install whose secret is kept only as a hash; a wrong secret, another scheme or none is refused", async () => {
    const res = await h.post("/v1/installs", {});
    const made = installResponse.parse(await res.json());
    const row = await h.db.prepare("SELECT secret_hash FROM installs WHERE id = ?").bind(made.installId).first<{ secret_hash: string }>();
    expect(row?.secret_hash).toBe(sha(made.installSecret));
    for (const auth of [`Install ${made.installId}:wrong`, `Install ${made.installId}`, `Session ${made.installSecret}`, ""]) {
      const refused = await h.post("/v1/checkout", {}, auth || undefined);
      expect(refused.status).toBe(401);
      expect(await refused.json()).toEqual({ error: "unauthorized" });
    }
  });

  it("answers an unknown route with not_found and a request id", async () => {
    const res = await h.post("/v1/nope", {});
    expect(res.status).toBe(404);
    expect(res.headers.get("x-request-id")).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe("plan 298: checkout (revision 3)", () => {
  it("creates a claim and Creem's checkout for it: request_id and metadata name the claim, the success URL is the Worker's return", async () => {
    const ins = await install(h);
    const res = await h.post("/v1/checkout", {}, ins.auth);
    const made = checkoutResponse.parse(await res.json());
    expect(new URL(made.checkoutUrl).hostname).toBe("creem.io");
    const row = await claimRow(made.claimId);
    expect(row).toMatchObject({ install_id: ins.id, status: "pending", secret_hash: sha(made.claimSecret), checkout_url: made.checkoutUrl });
    const checkout = h.creem.checkouts.get(row!.checkout_id as string)!;
    expect(checkout).toMatchObject({ product: "prod_test_terno_pro", request_id: made.claimId, metadata: { claimId: made.claimId }, success_url: "http://localhost:8789/v1/return" });
  });

  it("offers a pending claim under 24 hours old again (same checkout, a new secret); an older or expired one makes a new claim", async () => {
    const ins = await install(h);
    const first = await buy(h, ins);
    const again = await buy(h, ins);
    expect(again.claimId).toBe(first.claimId);
    expect(again.checkoutUrl).toBe(first.checkoutUrl);
    expect(again.claimSecret).not.toBe(first.claimSecret);
    // one proof at a time: the earlier secret no longer names the claim
    expect((await status(ins, first)).status).toBe(404);
    expect((await status(ins, again)).body).toEqual({ state: "pending", claimId: first.claimId });

    h.creem.checkouts.get(first.checkoutId)!.status = "expired";
    const fresh = await buy(h, ins);
    expect(fresh.claimId).not.toBe(first.claimId);
    expect((await claimRow(first.claimId))?.status).toBe("void");

    await h.db.prepare("UPDATE claims SET created_at = created_at - ? WHERE id = ?").bind(25 * 3_600_000, fresh.claimId).run();
    expect((await buy(h, ins)).claimId).not.toBe(fresh.claimId);
  });

  it("when Creem can't be reached: 502 upstream, and no claim is left behind", async () => {
    const ins = await install(h);
    h.creem.failing = 1;
    const res = await h.post("/v1/checkout", {}, ins.auth);
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: "upstream" });
    expect(await h.db.prepare("SELECT COUNT(*) AS n FROM claims WHERE install_id = ?").bind(ins.id).first("n")).toBe(0);
  });
});

describe("plan 298: payment confirmed from Creem (revision 1)", () => {
  it("claims/status reconciles a paid checkout from Creem's API, with no browser return", async () => {
    const ins = await install(h);
    const p = await buy(h, ins);
    expect((await status(ins, p)).body).toEqual({ state: "pending", claimId: p.claimId });
    const sub = h.creem.pay(p.checkoutId);
    await recheck(p.claimId);
    expect(claimStatusResponse.parse((await status(ins, p)).body)).toEqual({ state: "paid", claimId: p.claimId });
    expect(await subRow(sub.id)).toMatchObject({ claim_id: p.claimId, status: "active", account_id: null });
    expect(await claimRow(p.claimId)).toMatchObject({ subscription_id: sub.id, customer_id: sub.customer });
  });

  it("the return page reconciles, says what to do next, echoes nothing, and speaks Spanish when asked", async () => {
    const ins = await install(h);
    const p = await buy(h, ins);
    const waiting = await (await h.fetch(`/v1/return?checkout_id=${p.checkoutId}&request_id=%3Cscript%3E`)).text();
    expect(waiting).toContain("Confirming your payment");
    // plan 343: Check again reloads this very address, writing nothing of it into the page
    expect(waiting).toContain('href=""');
    h.creem.pay(p.checkoutId);
    await recheck(p.claimId);
    const res = await h.fetch(`/v1/return?checkout_id=${p.checkoutId}&request_id=%3Cscript%3E&customer_id=cust_x`, { headers: { "accept-language": "en-US,en" } });
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(res.headers.get("content-security-policy")).toContain("default-src 'none'");
    const page = await res.text();
    expect(page).toContain("Welcome to Terno Pro");
    expect(page).toContain("Your payment went through.");
    expect(page).toContain('href="terno://pro"');
    // plan 344: no code to ask for; what Pro does in plain words
    expect(page).toContain("Pro starts in Terno on its own");
    expect(page).not.toMatch(/Send code|6-digit/);
    expect(page).toContain("With Pro you can");
    expect(page).toContain("<li>See only the email that needs you, most urgent first</li>");
    for (const echoed of [p.checkoutId, "<script", "cust_x", p.claimId]) expect(page).not.toContain(echoed);
    expect((await claimRow(p.claimId))?.status).toBe("paid");
    const es = await (await h.fetch(`/v1/return?checkout_id=${p.checkoutId}`, { headers: { "accept-language": "es-ES,es;q=0.9" } })).text();
    expect(es).toContain("Te damos la bienvenida a Terno Pro");
    expect(es).toContain("<li>Ver solo el correo que te necesita, lo más urgente primero</li>");
    expect(es).toContain("Abrir Terno");
    expect(es).toContain('lang="es"');
  });

  it("never pays a claim on a checkout that isn't exactly its own: another claim's metadata, request id, product, or production mode", async () => {
    const tamper: Array<(c: Record<string, unknown>) => void> = [
      (c) => (c.metadata = { claimId: "clm_someone_else" }),
      (c) => (c.request_id = "clm_someone_else"),
      (c) => (c.product = "prod_other"),
      (c) => (c.mode = "prod"),
    ];
    for (const change of tamper) {
      const ins = await install(h);
      const p = await buy(h, ins);
      h.creem.pay(p.checkoutId);
      change(h.creem.checkouts.get(p.checkoutId) as unknown as Record<string, unknown>);
      await recheck(p.claimId);
      expect((await status(ins, p)).body.state).toBe("pending");
    }
  });

  it("a claim is named by its id and proven by its secret and install: anything else is not found", async () => {
    const ins = await install(h);
    const other = await install(h);
    const p = await buy(h, ins);
    expect((await status(ins, { ...p, claimSecret: "x".repeat(43) })).status).toBe(404);
    expect((await status(other, p)).status).toBe(404);
  });
});

describe("plan 298: webhooks (revision 2)", () => {
  it("refuses a forged or missing signature and stores nothing", async () => {
    const forged = await deliver(h, { id: "evt_forged", eventType: "refund.created", object: {} }, { signature: "0".repeat(64) });
    expect(forged.status).toBe(401);
    const body = JSON.stringify({ id: "evt_unsigned", eventType: "checkout.completed", object: {} });
    expect((await h.fetch("/v1/billing/webhook", { method: "POST", body })).status).toBe(401);
    expect(await h.db.prepare("SELECT COUNT(*) AS n FROM webhook_events WHERE id IN ('evt_forged', 'evt_unsigned')").first("n")).toBe(0);
  });

  it("a duplicate delivery is a quiet 200 that changes nothing", async () => {
    const pro = await proAccount(h, "dup@example.com");
    const event = { id: "evt_dup", eventType: "subscription.update", object: { id: pro.subscriptionId } };
    expect((await deliver(h, event)).status).toBe(200);
    h.creem.update(pro.subscriptionId, { status: "canceled" });
    expect((await deliver(h, event)).status).toBe(200);
    expect((await subRow(pro.subscriptionId))?.status).toBe("active");
  });

  it("a late subscription.active after subscription.canceled stays canceled, and an older read never overwrites a newer one", async () => {
    const pro = await proAccount(h, "order@example.com");
    const active = { ...h.creem.subscriptions.get(pro.subscriptionId)! };
    h.creem.update(pro.subscriptionId, { status: "canceled" });
    expect((await deliver(h, { id: "evt_cancel", eventType: "subscription.canceled", object: { id: pro.subscriptionId } })).status).toBe(200);
    expect((await deliver(h, { id: "evt_late_active", eventType: "subscription.active", object: { id: pro.subscriptionId, status: "active" } })).status).toBe(200);
    expect((await subRow(pro.subscriptionId))?.status).toBe("canceled");
    // a slow reconciliation that read Creem before the cancellation lands last
    h.creem.subscriptions.set(pro.subscriptionId, active);
    expect((await deliver(h, { id: "evt_stale_read", eventType: "subscription.paid", object: { id: pro.subscriptionId } })).status).toBe(200);
    expect((await subRow(pro.subscriptionId))?.status).toBe("canceled");
    expect(await entitlement(pro.session)).toBeNull();
  });

  it("checkout.completed pays its claim; a subscription event arriving first pays it too, from the claim's own checkout", async () => {
    for (const eventType of ["checkout.completed", "subscription.paid"]) {
      const ins = await install(h);
      const p = await buy(h, ins);
      const sub = h.creem.pay(p.checkoutId);
      const object = eventType === "checkout.completed" ? { id: p.checkoutId } : { id: sub.id };
      expect((await deliver(h, { id: `evt_first_${eventType}`, eventType, object })).status).toBe(200);
      expect((await claimRow(p.claimId))?.status).toBe("paid");
    }
  });

  it("a failed reconciliation leaves the event unmarked, so Creem's retry redoes it", async () => {
    const ins = await install(h);
    const p = await buy(h, ins);
    h.creem.pay(p.checkoutId);
    h.creem.failing = 1;
    const event = { id: "evt_retry", eventType: "checkout.completed", object: { id: p.checkoutId } };
    expect((await deliver(h, event)).status).toBe(503);
    expect(await h.db.prepare("SELECT COUNT(*) AS n FROM webhook_events WHERE id = 'evt_retry'").first("n")).toBe(0);
    expect((await claimRow(p.claimId))?.status).toBe("pending");
    expect((await deliver(h, event)).status).toBe(200);
    expect((await claimRow(p.claimId))?.status).toBe("paid");
    expect(await h.db.prepare("SELECT COUNT(*) AS n FROM webhook_events WHERE id = 'evt_retry'").first("n")).toBe(1);
  });

  it("a refund before redemption voids the claim: nothing left to redeem", async () => {
    const ins = await install(h);
    const p = await buy(h, ins);
    const sub = h.creem.pay(p.checkoutId);
    await recheck(p.claimId);
    expect((await status(ins, p)).body.state).toBe("paid");
    const refund = { id: "ref_1", object: "refund", checkout: { id: p.checkoutId }, subscription: { id: sub.id, product: sub.product, customer: sub.customer } };
    // Creem shows the refund on the subscription's last payment, as it does for a full refund
    h.creem.update(sub.id, { last_transaction: { ...sub.last_transaction!, status: "refunded" } });
    expect((await deliver(h, { id: "evt_refund_early", eventType: "refund.created", object: refund })).status).toBe(200);
    expect((await status(ins, p)).body.state).toBe("none");
    const { session } = await signIn(h, ins, "refunded@example.com");
    expect((await redeem(session, p)).status).toBe(404);
  });

  it("a refund or a dispute after redemption ends Pro, and a later active state from Creem doesn't bring it back", async () => {
    for (const eventType of ["refund.created", "dispute.created"]) {
      const pro = await proAccount(h, `ended-${eventType}@example.com`);
      expect(await entitlement(pro.session)).not.toBeNull();
      // a refund in full shows on the subscription's last payment; a dispute ends it whatever the subscription says yet
      const last = h.creem.subscriptions.get(pro.subscriptionId)!.last_transaction!;
      if (eventType === "refund.created") h.creem.update(pro.subscriptionId, { last_transaction: { ...last, status: "refunded" } });
      expect((await deliver(h, { id: `evt_${eventType}`, eventType, object: { id: "x_1", subscription: pro.subscriptionId } })).status).toBe(200);
      expect(await entitlement(pro.session)).toBeNull();
      expect((await h.post("/v1/ai/credential", {}, `Session ${pro.session}`)).status).toBe(403);
      h.creem.update(pro.subscriptionId, { status: "active", last_transaction: { ...last, status: "paid" } });
      await stale(pro.subscriptionId);
      expect(await entitlement(pro.session)).toBeNull();
    }
  });

  it("review 2026-11-28 #3: a partial refund keeps Pro, and keeps a paid purchase redeemable", async () => {
    const pro = await proAccount(h, "partial-refund@example.com");
    const last = h.creem.subscriptions.get(pro.subscriptionId)!.last_transaction!;
    h.creem.update(pro.subscriptionId, { last_transaction: { ...last, status: "partiallyRefunded" } });
    expect((await deliver(h, { id: "evt_partial", eventType: "refund.created", object: { id: "ref_p", subscription: pro.subscriptionId } })).status).toBe(200);
    expect(await entitlement(pro.session)).not.toBeNull();
    expect((await subRow(pro.subscriptionId))?.revoked).toBeNull();

    const ins = await install(h);
    const p = await buy(h, ins);
    const sub = h.creem.pay(p.checkoutId);
    await recheck(p.claimId);
    h.creem.update(sub.id, { last_transaction: { ...sub.last_transaction!, status: "partiallyRefunded" } });
    expect((await deliver(h, { id: "evt_partial_2", eventType: "refund.created", object: { id: "ref_p2", checkout: { id: p.checkoutId }, subscription: { id: sub.id } } })).status).toBe(200);
    expect((await status(ins, p)).body.state).toBe("paid");
  });
});

describe("plan 298: redeeming (revision 3)", () => {
  it("moves the paid claim to the account once; the same account again gets the same answer; another account gets claim_used", async () => {
    const ins = await install(h);
    const p = await buy(h, ins);
    const sub = h.creem.pay(p.checkoutId);
    const a = await signIn(h, ins, "owner@example.com");
    const first = await redeem(a.session, p);
    expect(first.status).toBe(200);
    const token = entitlementResponse.parse(await first.json()).token!;
    const check = await verifyEntitlement(token, [h.publicKey], Date.now());
    expect(check.ok && check.payload.accountId).toBe(a.accountId);
    expect((await subRow(sub.id))?.account_id).toBe(a.accountId);
    // a retry (the answer lost on the way) is the same success
    expect((await redeem(a.session, p)).status).toBe(200);
    const b = await signIn(h, ins, "someone-else@example.com");
    const taken = await redeem(b.session, p);
    expect(taken.status).toBe(409);
    expect(await taken.json()).toEqual({ error: "claim_used" });
    expect((await subRow(sub.id))?.account_id).toBe(a.accountId);
  });

  it("parallel redemptions by two accounts: exactly one wins", async () => {
    const ins = await install(h);
    const p = await buy(h, ins);
    h.creem.pay(p.checkoutId);
    const [a, b] = [await signIn(h, ins, "race-a@example.com"), await signIn(h, ins, "race-b@example.com")];
    const results = await Promise.all([redeem(a.session, p), redeem(b.session, p)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  });

  it("refuses an unpaid claim (claim_not_paid), one past its 30 days (not_found), and another install's session (claim_used)", async () => {
    const ins = await install(h);
    const p = await buy(h, ins);
    const { session } = await signIn(h, ins, "late@example.com");
    const unpaid = await redeem(session, p);
    expect(unpaid.status).toBe(409);
    expect(await unpaid.json()).toEqual({ error: "claim_not_paid" });

    const other = await install(h);
    const elsewhere = await signIn(h, other, "late@example.com");
    h.creem.pay(p.checkoutId);
    expect(await (await redeem(elsewhere.session, p)).json()).toEqual({ error: "claim_used" });

    await recheck(p.claimId);
    expect((await status(ins, p)).body.state).toBe("paid");
    // 30 days after payment
    await h.db.prepare("UPDATE claims SET expires_at = ? WHERE id = ?").bind(Date.now() - 1, p.claimId).run();
    expect((await status(ins, p)).body.state).toBe("none");
    expect((await redeem(session, p)).status).toBe(404);
  });
});

describe("plan 298: the entitlement (revision 2's one rule)", () => {
  const cases: Array<{ status: string; end: number; want: null | { status: string; renews: boolean; grace: number } }> = [
    { status: "active", end: 30 * DAY, want: { status: "active", renews: true, grace: 14 * DAY } },
    { status: "scheduled_cancel", end: 10 * DAY, want: { status: "scheduled_cancel", renews: false, grace: 0 } },
    { status: "scheduled_cancel", end: -1 * DAY, want: null },
    { status: "past_due", end: -3 * DAY, want: { status: "past_due", renews: true, grace: 7 * DAY } },
    { status: "past_due", end: -8 * DAY, want: null },
    { status: "trialing", end: 14 * DAY, want: null },
    { status: "canceled", end: 10 * DAY, want: null },
    { status: "unpaid", end: 10 * DAY, want: null },
    { status: "paused", end: 10 * DAY, want: null },
  ];
  it.each(cases)("$status, period ending in $end ms", async ({ status: creemStatus, end, want }) => {
    const pro = await proAccount(h, `ent-${creemStatus}-${end}@example.com`);
    const periodEnd = Date.now() + end;
    h.creem.update(pro.subscriptionId, { status: creemStatus, current_period_end_date: new Date(periodEnd).toISOString() });
    await stale(pro.subscriptionId);
    const token = await entitlement(pro.session);
    if (!want) return expect(token).toBeNull();
    const check = await verifyEntitlement(token!, [h.publicKey], Date.now());
    if (!check.ok) throw new Error(check.reason);
    const periodEndMs = Date.parse(new Date(periodEnd).toISOString());
    expect(check.payload).toMatchObject({ accountId: pro.accountId, plan: "pro", status: want.status, renews: want.renews, periodEnd: periodEndMs, graceUntil: periodEndMs + want.grace, keyId: "test-key" });
  });

  it("is null for an account with no subscription, and refused without a session", async () => {
    const ins = await install(h);
    const { session } = await signIn(h, ins, "free@example.com");
    expect(await entitlement(session)).toBeNull();
    expect((await h.post("/v1/entitlement", {})).status).toBe(401);
  });

  it("a renewal reaches the app without any webhook: a stale subscription is re-read from Creem", async () => {
    const pro = await proAccount(h, "renewed@example.com");
    const next = Date.now() + 60 * DAY;
    h.creem.update(pro.subscriptionId, { current_period_end_date: new Date(next).toISOString() });
    await h.db.prepare("UPDATE subscriptions SET synced_at = ? WHERE id = ?").bind(Date.now() - 11 * 60_000, pro.subscriptionId).run();
    const check = await verifyEntitlement((await entitlement(pro.session))!, [h.publicKey], Date.now());
    expect(check.ok && check.payload.periodEnd).toBe(Date.parse(new Date(next).toISOString()));
  });
});

describe("plan 298: the portal", () => {
  it("gives Creem's portal link for the account's customer; none without a subscription", async () => {
    const pro = await proAccount(h, "portal@example.com");
    const res = await h.post("/v1/portal", {}, `Session ${pro.session}`);
    const { url } = (await res.json()) as { url: string };
    expect(new URL(url).hostname).toBe("creem.io");
    const customer = (await subRow(pro.subscriptionId))!.customer_id as string;
    expect(url).toContain(customer);
    const { session } = await signIn(h, await install(h), "noportal@example.com");
    expect((await h.post("/v1/portal", {}, `Session ${session}`)).status).toBe(404);
  });
});

describe("plan 298: Astra review", () => {
  it("1. refuses the portal when the Creem customer also pays for another Terno account (portal_shared)", async () => {
    const a = await proAccount(h, "payer-a@example.com");
    const customer = (await subRow(a.subscriptionId))!.customer_id as string;
    // the same buyer pays again on another install, redeemed by another account
    const ins = await install(h);
    const p = await buy(h, ins);
    h.creem.pay(p.checkoutId, { customer });
    const b = await signIn(h, ins, "payer-b@example.com");
    expect((await redeem(b.session, p)).status).toBe(200);
    for (const session of [a.session, b.session]) {
      const res = await h.post("/v1/portal", {}, `Session ${session}`);
      expect([res.status, await res.json()]).toEqual([403, { error: "portal_shared" }]);
    }
  });

  it("1. a paid but unredeemed subscription of the same customer also keeps the portal closed", async () => {
    const a = await proAccount(h, "payer-c@example.com");
    const customer = (await subRow(a.subscriptionId))!.customer_id as string;
    const ins = await install(h);
    const p = await buy(h, ins);
    h.creem.pay(p.checkoutId, { customer });
    await recheck(p.claimId);
    expect((await status(ins, p)).body.state).toBe("paid");
    expect(await (await h.post("/v1/portal", {}, `Session ${a.session}`)).json()).toEqual({ error: "portal_shared" });
  });

  it("5. a charged-back or refunded payment read from Creem ends Pro while the subscription still says active, for good", async () => {
    for (const status of ["chargedBack", "refunded"]) {
      const pro = await proAccount(h, `disputed-${status.toLowerCase()}@example.com`);
      const sub = h.creem.subscriptions.get(pro.subscriptionId)!;
      h.creem.update(pro.subscriptionId, { status: "active", last_transaction: { ...sub.last_transaction!, status } });
      await stale(pro.subscriptionId);
      expect(await entitlement(pro.session)).toBeNull();
      expect((await subRow(pro.subscriptionId))?.revoked).toBe(status === "refunded" ? "refund" : "dispute");
      // a later payment doesn't undo taking the money back
      h.creem.update(pro.subscriptionId, { last_transaction: { ...sub.last_transaction!, status: "paid" } });
      await stale(pro.subscriptionId);
      expect(await entitlement(pro.session)).toBeNull();
    }
  });

  it("13. a refund that arrives (by subscription only) before the claim is reconciled leaves no paid-but-unredeemable claim", async () => {
    const ins = await install(h);
    const p = await buy(h, ins);
    const sub = h.creem.pay(p.checkoutId);
    const refund = { id: "ref_2", object: "refund", subscription: { id: sub.id } };
    h.creem.update(sub.id, { last_transaction: { ...sub.last_transaction!, status: "refunded" } });
    expect((await deliver(h, { id: "evt_refund_first", eventType: "refund.created", object: refund })).status).toBe(200);
    expect((await claimRow(p.claimId))?.status).toBe("pending");
    await recheck(p.claimId);
    expect((await status(ins, p)).body.state).toBe("none");
    expect((await claimRow(p.claimId))?.status).toBe("void");
  });

  it("14. the 30-day window runs from Creem's payment time, and the first status answer applies it", async () => {
    const ins = await install(h);
    const p = await buy(h, ins);
    const paidAt = Date.now() - 10 * DAY;
    h.creem.pay(p.checkoutId, { now: paidAt });
    expect((await status(ins, p)).body.state).toBe("paid");
    const iso = Date.parse(new Date(paidAt).toISOString());
    expect(await claimRow(p.claimId)).toMatchObject({ paid_at: iso, expires_at: iso + 30 * DAY });

    const late = await install(h);
    const q = await buy(h, late);
    h.creem.pay(q.checkoutId, { now: Date.now() - 31 * DAY, subscription: { current_period_end_date: new Date(Date.now() + 29 * DAY).toISOString() } });
    expect((await status(late, q)).body.state).toBe("none");
  });
});

describe("plan 343: the page after paying", () => {
  const page = async (checkoutId: string | null, lang = "en") => (await h.fetch(checkoutId === null ? "/v1/return" : `/v1/return?checkout_id=${checkoutId}`, { headers: { "accept-language": lang } })).text();

  it("a checkout it can't find, or none named, says nothing about a payment and points to My Account and support", async () => {
    for (const id of [null, "ch_nobody", "x".repeat(200)]) {
      const text = await page(id);
      expect(text).toContain("Nothing to confirm here");
      expect(text).not.toContain("Confirming your payment");
      expect(text).not.toContain("Check again");
      expect(text).toContain("mailto:support@terno.app");
      expect(text).toContain('href="terno://pro"');
    }
    expect(await page(null, "es")).toContain("Nada que confirmar aquí");
  });

  it("is done only while the purchase can still start Pro: not once it's refunded (before or after confirming), nor past its window", async () => {
    // refunded before it was confirmed: the claim is void
    const ins = await install(h);
    const p = await buy(h, ins);
    const sub = h.creem.pay(p.checkoutId);
    await recheck(p.claimId);
    expect(await page(p.checkoutId)).toContain("Welcome to Terno Pro");
    h.creem.update(sub.id, { last_transaction: { ...sub.last_transaction!, status: "refunded" } });
    expect((await deliver(h, { id: "evt_343_refund", eventType: "refund.created", object: { id: "ref_343", checkout: { id: p.checkoutId }, subscription: { id: sub.id } } })).status).toBe(200);
    expect(await page(p.checkoutId)).toContain("Nothing to confirm here");

    // confirmed, then refunded: the claim stays redeemed, the subscription no longer gives Pro
    const pro = await proAccount(h, "page-343@example.com");
    expect(await page(pro.purchase.checkoutId)).toContain("Welcome to Terno Pro");
    const last = h.creem.subscriptions.get(pro.subscriptionId)!.last_transaction!;
    h.creem.update(pro.subscriptionId, { last_transaction: { ...last, status: "refunded" } });
    expect((await deliver(h, { id: "evt_343_after", eventType: "refund.created", object: { id: "x_343", subscription: pro.subscriptionId } })).status).toBe(200);
    expect(await page(pro.purchase.checkoutId)).toContain("Nothing to confirm here");

    // paid, but its window to be confirmed is over
    const late = await buy(h, await install(h));
    h.creem.pay(late.checkoutId);
    await recheck(late.claimId);
    expect(await page(late.checkoutId)).toContain("Welcome to Terno Pro");
    await h.db.prepare("UPDATE claims SET expires_at = ? WHERE id = ?").bind(Date.now() - 1, late.claimId).run();
    expect(await page(late.checkoutId)).toContain("Nothing to confirm here");
  });

  it("asks Creem at most every few seconds per checkout, however often it's reloaded", async () => {
    const p = await buy(h, await install(h));
    await page(p.checkoutId);
    // paid at Creem, but the page asked a moment ago: it says what it knew
    h.creem.pay(p.checkoutId);
    expect(await page(p.checkoutId)).toContain("Confirming your payment");
    expect((await claimRow(p.claimId))?.status).toBe("pending");
    await recheck(p.claimId);
    expect(await page(p.checkoutId)).toContain("Welcome to Terno Pro");
  });

  it("names the tier bought with the catalog's words, escaped, retired or not; a tier with no benefits lists none", async () => {
    const copy = { en: { name: "Max<i>", tagline: "", benefits: ["Everything in Pro", "<a href=//evil>more</a>"] } };
    await h.db.prepare("INSERT INTO plan_tiers (id, rank, offered, guard_micros, prompt_micros, copy, updated_at) VALUES ('max_343', 30, 0, 1, NULL, ?, 0)").bind(JSON.stringify(copy)).run();
    await h.db.prepare("INSERT INTO plan_tiers (id, rank, offered, guard_micros, prompt_micros, copy, updated_at) VALUES ('bare_343', 31, 0, 1, NULL, ?, 0)").bind(JSON.stringify({ en: { name: "Bare", tagline: "", benefits: [] } })).run();
    for (const [tier, title] of [["max_343", "Welcome to Terno Max&#60;i&#62;"], ["bare_343", "Welcome to Terno Bare"]] as const) {
      const p = await buy(h, await install(h));
      h.creem.pay(p.checkoutId);
      await recheck(p.claimId);
      await h.db.prepare("UPDATE claims SET tier = ? WHERE id = ?").bind(tier, p.claimId).run();
      const text = await page(p.checkoutId, "es");
      expect(text).toContain(title.replace("Welcome to", "Te damos la bienvenida a"));
      expect(text).not.toContain("<i>");
      expect(text).not.toContain("<a href=//evil>");
      expect(text).not.toContain("Ver solo el correo");
      if (tier === "max_343") {
        expect(text).toContain("<li>Everything in Pro</li>");
        // Codex review #10: English words on a Spanish page say so
        expect(text).toContain('<ul role="list" lang="en">');
      } else expect(text).not.toContain("<ul");
    }
  });

  it("Codex review #7: a retired tier the admin left with no words keeps its own name and lists nothing, never Pro's six", async () => {
    await h.db.prepare("INSERT INTO plan_tiers (id, rank, offered, guard_micros, prompt_micros, copy, updated_at) VALUES ('mute_343', 32, 0, 1, NULL, '{}', 0)").run();
    const p = await buy(h, await install(h));
    h.creem.pay(p.checkoutId);
    await recheck(p.claimId);
    await h.db.prepare("UPDATE claims SET tier = 'mute_343' WHERE id = ?").bind(p.claimId).run();
    const text = await page(p.checkoutId);
    expect(text).toContain("Welcome to Terno mute_343");
    expect(text).not.toContain("<ul");
  });

  it("Codex review #3: a refund Creem knows of whose webhook never came: the page reads the subscription again and says nothing", async () => {
    const pro = await proAccount(h, "page-343-stale@example.com");
    expect(await page(pro.purchase.checkoutId)).toContain("Welcome to Terno Pro");
    const last = h.creem.subscriptions.get(pro.subscriptionId)!.last_transaction!;
    h.creem.update(pro.subscriptionId, { last_transaction: { ...last, status: "refunded" } });
    await stale(pro.subscriptionId);
    expect(await page(pro.purchase.checkoutId)).toContain("Nothing to confirm here");
  });

  it("Codex review #4: a Creem failure still counts toward the gate, and the app's status shares it", async () => {
    const ins = await install(h);
    const p = await buy(h, ins);
    await recheck(p.claimId);
    h.creem.failing = 1;
    const before = h.creem.calls.length;
    expect(await page(p.checkoutId)).toContain("Confirming your payment");
    expect(h.creem.calls.length).toBe(before + 1);
    // reloads and the app's status within the gate don't reach Creem
    await page(p.checkoutId);
    expect((await status(ins, p)).status).toBe(200);
    expect(h.creem.calls.length).toBe(before + 1);
  });
});
