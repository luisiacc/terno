/** Plan 349: billing that went wrong, repaired from the admin, on the real Worker with Creem faked. */
import { createHmac } from "node:crypto";
import { claimStartResponse, verifyEntitlement } from "@terno/cloud-protocol";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buy, deliver, install, lastCode, proAccount, signIn, startWorker, type Harness, type Install, type Purchase } from "./harness";

const TOKEN = "admin-token-for-tests-0123456789abcdefghij";
const ORIGIN = "http://localhost:8789";

let h: Harness;
let cookie: string;
beforeAll(async () => {
  h = await startWorker({ vars: { ADMIN_TOKEN: TOKEN } });
  const expiry = Date.now() + 60_000;
  const code = `${expiry}.${createHmac("sha256", TOKEN).update(`admin-login:${expiry}`).digest("hex")}`;
  const res = await h.fetch(`/admin/login?code=${encodeURIComponent(code)}`, { redirect: "manual" });
  cookie = res.headers.get("set-cookie")!.split(";")[0]!;
});
afterAll(() => h.dispose());

const act = (fields: Record<string, string>) =>
  h.fetch("/admin/action", {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded", cookie, origin: ORIGIN },
    body: new URLSearchParams({ reason: "testing plan 349", ...fields }).toString(),
  });
async function done(fields: Record<string, string>): Promise<URL> {
  const res = await act(fields);
  expect(res.status, await res.clone().text()).toBe(303);
  return new URL(res.headers.get("location")!, ORIGIN);
}
async function refused(fields: Record<string, string>, says: string | RegExp): Promise<void> {
  const res = await act(fields);
  expect(res.status).toBe(400);
  // the page escapes what it says
  expect((await res.text()).replaceAll("&#39;", "'")).toMatch(says);
}
const page = async (path: string) => (await h.fetch(path, { headers: { cookie } })).text();
const pro = async (session: string) => {
  const res = await h.post("/v1/entitlement", {}, `Session ${session}`);
  if (res.status !== 200) return res.status;
  const { token } = (await res.json()) as { token: string | null };
  if (!token) return null;
  const v = await verifyEntitlement(token, [h.publicKey], Date.now());
  return v.ok ? v.payload : "unverified";
};
const row = (table: string, id: string) => h.db.prepare(`SELECT * FROM ${table} WHERE id = ?`).bind(id).first<Record<string, unknown>>();
const resync = (accountId: string) => done({ action: "resync", account: accountId, back: `account:${accountId}` });

/** a purchase paid at Creem on a new install, the app not told yet */
async function paidAtCreem(o: { customer?: string } = {}): Promise<{ ins: Install; p: Purchase; subId: string; customer: string }> {
  const ins = await install(h);
  const p = await buy(h, ins);
  const sub = h.creem.pay(p.checkoutId, { customer: o.customer });
  await h.db.prepare("UPDATE claims SET checked_at = NULL WHERE id = ?").bind(p.claimId).run();
  return { ins, p, subId: sub.id, customer: typeof sub.customer === "string" ? sub.customer : sub.customer.id };
}
/** Pro started with no code (plan 344): an unproven account claiming `email` */
async function startedPro(email?: string) {
  const bought = await paidAtCreem();
  const res = await h.post("/v1/claims/start", { claimId: bought.p.claimId, claimSecret: bought.p.claimSecret, ...(email ? { email } : {}) }, bought.ins.auth);
  expect(res.status, await res.clone().text()).toBe(200);
  return { ...bought, ...claimStartResponse.parse(await res.json()) };
}
const refund = (subId: string, status = "refunded") => h.creem.update(subId, { last_transaction: { id: `tran_${status}_${Math.random()}`, object: "transaction", status, created_at: Date.now() } });

describe("plan 349: Set the address", () => {
  it("an unproven account's claimed address: a code to it then restores Pro on another Mac; a taken or stand-in address is refused", async () => {
    const started = await startedPro("typo@exmaple.com");
    const back = `account:${started.accountId}`;
    await done({ action: "set_email", account: started.accountId, email: "Right-349@Example.com", back });
    expect(await row("accounts", started.accountId)).toMatchObject({ claimed_email: "right-349@example.com", adopted_at: null });
    const other = await signIn(h, await install(h), "right-349@example.com");
    expect(other.accountId).toBe(started.accountId);
    expect(await pro(other.session)).toMatchObject({ status: "active" });

    const again = await startedPro();
    await signIn(h, await install(h), "taken-349@example.com");
    await refused({ action: "set_email", account: again.accountId, email: "taken-349@example.com", back: `account:${again.accountId}` }, /has its own account/);
    await refused({ action: "set_email", account: again.accountId, email: "x@unproven.invalid", back: `account:${again.accountId}` }, /isn't an email address/);
    expect((await row("accounts", again.accountId))?.claimed_email).toBeNull();
  });

  it("Codex code review #7: by the order a code adopts in: an older purchase ended doesn't block it, an older one with Pro does", async () => {
    const ended = await startedPro("order-349@example.com");
    h.creem.update(ended.subId, { status: "canceled" });
    await resync(ended.accountId);
    const live = await startedPro();
    await done({ action: "set_email", account: live.accountId, email: "order-349@example.com", back: `account:${live.accountId}` });
    const third = await startedPro();
    await refused({ action: "set_email", account: third.accountId, email: "order-349@example.com", back: `account:${third.accountId}` }, /a code would prove that one first/);
    const restored = await signIn(h, await install(h), "order-349@example.com");
    expect(restored.accountId).toBe(live.accountId);
  });

  it("a proven account's address: every session ends, and a code to the new address signs in to the same account with Pro", async () => {
    const owner = await proAccount(h, "old-349@example.com");
    await done({ action: "set_email", account: owner.accountId, email: "new-349@example.com", back: `account:${owner.accountId}` });
    expect(await pro(owner.session)).toBe(401);
    expect((await h.post("/v1/ai/anthropic/v1/messages", {}, undefined, { "x-api-key": owner.credential, "anthropic-version": "2023-06-01" })).status).toBe(401);
    const back = await signIn(h, await install(h), "new-349@example.com");
    expect(back.accountId).toBe(owner.accountId);
    expect(await pro(back.session)).toMatchObject({ status: "active" });
    expect(await h.db.prepare("SELECT COUNT(*) AS n FROM ai_credentials WHERE account_id = ?").bind(owner.accountId).first("n")).toBe(0);
    // the log keeps no address
    expect(await h.db.prepare("SELECT detail FROM admin_actions WHERE account_id = ? AND action = 'set_email'").bind(owner.accountId).first("detail")).toBe('{"signedOut":true}');
    // the old address is free: a code to it makes a new, empty account
    const fresh = await signIn(h, await install(h), "old-349@example.com");
    expect(fresh.accountId).not.toBe(owner.accountId);
    expect(await pro(fresh.session)).toBeNull();
  });
});

describe("plan 349: Move Pro, a paid subscription too", () => {
  it("moves with its purchase and its customer's other subscription on that account: renewals, the portal and Pro follow it", async () => {
    const a = await proAccount(h, "move-paid-349@example.com");
    const firstSub = (await row("subscriptions", a.subscriptionId))!;
    // the same buyer pays again from another Mac (the same Creem customer), redeemed to the same account
    const second = await paidAtCreem({ customer: firstSub.customer_id as string });
    const signed = await signIn(h, second.ins, "move-paid-349@example.com");
    expect((await h.post("/v1/claims/redeem", { claimId: second.p.claimId, claimSecret: second.p.claimSecret }, `Session ${signed.session}`)).status).toBe(200);

    const to = await done({ action: "move_grant", subscription: a.subscriptionId, email: "moved-to-349@example.com", back: `account:${a.accountId}` });
    const dest = (await h.db.prepare("SELECT id FROM accounts WHERE email = 'moved-to-349@example.com'").first<{ id: string }>())!.id;
    expect(to.searchParams.get("id")).toBe(dest);
    for (const id of [a.subscriptionId, second.subId]) expect((await row("subscriptions", id))?.account_id).toBe(dest);
    for (const id of [a.purchase.claimId, second.p.claimId]) expect(await row("claims", id)).toMatchObject({ account_id: dest, status: "redeemed" });
    expect(await pro(a.session)).toBeNull();
    const owner = await signIn(h, await install(h), "moved-to-349@example.com");
    expect(await pro(owner.session)).toMatchObject({ status: "active", renews: true });
    expect((await h.post("/v1/portal", {}, `Session ${owner.session}`)).status).toBe(200);
    // both accounts' logs say so
    for (const id of [a.accountId, dest]) expect(await h.db.prepare("SELECT COUNT(*) AS n FROM admin_actions WHERE account_id = ? AND action = 'move_grant'").bind(id).first("n")).toBe(1);
    await refused({ action: "move_grant", subscription: a.subscriptionId, email: "moved-to-349@example.com", back: `account:${dest}` }, /already this subscription's account/);
  });

  it("refuses a customer paying on another account too, and a destination paying through another customer", async () => {
    const one = await proAccount(h, "split-a-349@example.com");
    const customer = (await row("subscriptions", one.subscriptionId))!.customer_id as string;
    const two = await paidAtCreem({ customer });
    const signed = await signIn(h, two.ins, "split-b-349@example.com");
    expect((await h.post("/v1/claims/redeem", { claimId: two.p.claimId, claimSecret: two.p.claimSecret }, `Session ${signed.session}`)).status).toBe(200);
    await refused({ action: "move_grant", subscription: one.subscriptionId, email: "split-c-349@example.com", back: `account:${one.accountId}` }, /pays for Pro on another account too/);
    // once the other one is cancelled for good it no longer counts (Gemini's review: the portal ignores it too)
    h.creem.update(two.subId, { status: "canceled" });
    await resync(signed.accountId);
    expect((await h.post("/v1/portal", {}, `Session ${one.session}`)).status).toBe(200);

    const payer = await proAccount(h, "other-customer-349@example.com");
    await refused({ action: "move_grant", subscription: one.subscriptionId, email: "other-customer-349@example.com", back: `account:${one.accountId}` }, /another Creem customer/);
    expect((await row("subscriptions", one.subscriptionId))?.account_id).toBe(one.accountId);
    expect(await pro(payer.session)).toMatchObject({ status: "active" });
  });

  it("an unproven account left with nothing can't be adopted by a code; a subscription nobody holds moves to an address", async () => {
    const started = await startedPro("emptied-349@example.com");
    await done({ action: "move_grant", subscription: started.subId, email: "payer-349@example.com", back: `account:${started.accountId}` });
    expect((await row("accounts", started.accountId))?.claimed_email).toBeNull();
    const later = await signIn(h, await install(h), "emptied-349@example.com");
    expect(later.accountId).not.toBe(started.accountId);
    expect(await pro(later.session)).toBeNull();

    // paid, never started, past its 30 days: nobody holds it
    const lost = await paidAtCreem();
    await h.post("/v1/claims/status", { claimId: lost.p.claimId, claimSecret: lost.p.claimSecret }, lost.ins.auth);
    await h.db.prepare("UPDATE claims SET expires_at = ? WHERE id = ?").bind(Date.now() - 1, lost.p.claimId).run();
    expect(await page("/admin")).toContain(lost.subId);
    await done({ action: "move_grant", subscription: lost.subId, email: "found-349@example.com", back: `claim:${lost.p.claimId}` });
    const found = await signIn(h, await install(h), "found-349@example.com");
    expect(await pro(found.session)).toMatchObject({ status: "active" });
    expect(await row("claims", lost.p.claimId)).toMatchObject({ account_id: found.accountId, status: "redeemed" });
  });
});

describe("plan 349: Restore Pro after a refund or dispute", () => {
  it("only once a payment went through since; it stays through a read; a new refund ends it again; a cancelled one isn't restored", async () => {
    const a = await proAccount(h, "goodwill-349@example.com");
    const fields = { action: "restore", subscription: a.subscriptionId, back: `account:${a.accountId}` };
    await refused(fields, /refund or dispute can be restored/);
    refund(a.subscriptionId);
    await resync(a.accountId);
    expect(await pro(a.session)).toBeNull();
    await refused(fields, /still the one from when Pro ended/);
    // the next month's renewal is paid: Creem keeps billing, so Pro comes back
    h.creem.update(a.subscriptionId, { last_transaction: { id: "tran_renewal_349", object: "transaction", status: "paid", created_at: Date.now() } });
    await done(fields);
    expect(await pro(a.session)).toMatchObject({ status: "active" });
    await resync(a.accountId);
    expect(await pro(a.session)).toMatchObject({ status: "active" });
    refund(a.subscriptionId, "chargedBack");
    await resync(a.accountId);
    expect(await pro(a.session)).toBeNull();
    expect((await row("subscriptions", a.subscriptionId))?.revoked).toBe("dispute");

    h.creem.update(a.subscriptionId, { status: "canceled", last_transaction: { id: "tran_after_349", object: "transaction", status: "paid", created_at: Date.now() } });
    await refused(fields, /canceled: it gives no Pro/);
  });

  it("Codex code review #1: a dispute of a payment that's still Creem's last one isn't restored until a later payment", async () => {
    const a = await proAccount(h, "disputed-349@example.com");
    const fields = { action: "restore", subscription: a.subscriptionId, back: `account:${a.accountId}` };
    // the dispute webhook: Creem's last payment still reads paid
    expect((await deliver(h, { id: "evt_dispute_349", eventType: "dispute.created", object: { subscription: a.subscriptionId } })).status).toBe(200);
    expect(await pro(a.session)).toBeNull();
    await refused(fields, /still the one from when Pro ended/);
    h.creem.update(a.subscriptionId, { last_transaction: { id: "tran_won_349", object: "transaction", status: "paid", created_at: Date.now() } });
    await done(fields);
    expect(await pro(a.session)).toMatchObject({ status: "active" });
  });
});

describe("plan 349: a purchase", () => {
  it("Codex code review #11: Check with Creem on a purchase that never reached Creem is refused, and logs nothing", async () => {
    const ins = await install(h);
    await h.db.prepare("INSERT INTO claims (id, install_id, secret_hash, status, created_at, expires_at) VALUES ('clm_no_checkout_349', ?, 'x', 'pending', ?, ?)").bind(ins.id, Date.now(), Date.now() + 1000).run();
    await refused({ action: "check_claim", claim: "clm_no_checkout_349", back: "claim:clm_no_checkout_349" }, /never reached Creem/);
    expect(await h.db.prepare("SELECT COUNT(*) AS n FROM admin_actions WHERE subject = 'clm_no_checkout_349'").first("n")).toBe(0);
  });

  it("Check with Creem: a checkout paid that the app never confirmed turns paid", async () => {
    const bought = await paidAtCreem();
    expect((await row("claims", bought.p.claimId))?.status).toBe("pending");
    await done({ action: "check_claim", claim: bought.p.claimId, back: `claim:${bought.p.claimId}` });
    expect((await row("claims", bought.p.claimId))?.status).toBe("paid");
    expect(await h.db.prepare("SELECT detail FROM admin_actions WHERE subject = ? AND action = 'check_claim'").bind(bought.p.claimId).first("detail")).toBe('{"purchase":"paid","subscription":"active"}');
    expect(await page(`/admin/claim?id=${bought.p.claimId}`)).toContain("Checked with Creem");
  });

  it("Give it to an email after its 30 days, on Creem's word that it still gives Pro", async () => {
    const late = await paidAtCreem();
    await h.post("/v1/claims/status", { claimId: late.p.claimId, claimSecret: late.p.claimSecret }, late.ins.auth);
    await h.db.prepare("UPDATE claims SET expires_at = ? WHERE id = ?").bind(Date.now() - 1, late.p.claimId).run();
    // Creem says it was cancelled meanwhile: not given, and no account made for the address
    h.creem.update(late.subId, { status: "canceled" });
    await refused({ action: "give_claim", claim: late.p.claimId, email: "late-349@example.com", back: `claim:${late.p.claimId}` }, /canceled and gives no Pro/);
    expect(await h.db.prepare("SELECT COUNT(*) AS n FROM accounts WHERE email = 'late-349@example.com'").first("n")).toBe(0);
    h.creem.update(late.subId, { status: "active" });
    await done({ action: "give_claim", claim: late.p.claimId, email: "late-349@example.com", back: `claim:${late.p.claimId}` });
    const owner = await signIn(h, await install(h), "late-349@example.com");
    expect(await pro(owner.session)).toMatchObject({ status: "active" });
  });
});

describe("plan 349: a code adopts the purchase still giving Pro (Gemini's review)", () => {
  it("an older purchase's account, cancelled, no longer strands the live one; no code is sent to a stand-in", async () => {
    const old = await startedPro("two-buys-349@example.com");
    h.creem.update(old.subId, { status: "canceled" });
    await resync(old.accountId);
    const live = await startedPro("two-buys-349@example.com");
    const restored = await signIn(h, await install(h), "two-buys-349@example.com");
    expect(restored.accountId).toBe(live.accountId);
    expect(await pro(restored.session)).toMatchObject({ status: "active" });

    const ins = await install(h);
    expect((await h.post("/v1/auth/code", { email: `${old.accountId}@unproven.invalid` }, ins.auth)).status).toBe(400);
    expect((await h.post("/v1/auth/code", { email: "someone@forgotten.invalid" }, ins.auth)).status).toBe(400);
    expect(await lastCode(h, "someone@forgotten.invalid")).toBe("");
  });
});

describe("plan 349: Needs a look", () => {
  it("lists what's wrong, each with its own case, and not the healthy accounts beside them", async () => {
    const healthy = await proAccount(h, "healthy-349@example.com");
    const refunded = await proAccount(h, "charged-no-pro-349@example.com");
    refund(refunded.subscriptionId);
    await resync(refunded.accountId);
    const twice = await proAccount(h, "twice-349@example.com");
    const extra = await paidAtCreem();
    const signed = await signIn(h, extra.ins, "twice-349@example.com");
    expect((await h.post("/v1/claims/redeem", { claimId: extra.p.claimId, claimSecret: extra.p.claimSecret }, `Session ${signed.session}`)).status).toBe(200);
    const noAddress = await startedPro();
    const shadowed = await startedPro("shadow-349@example.com");
    const shadowing = await startedPro("shadow-349@example.com");
    expect((await deliver(h, { id: "evt_349", eventType: "subscription.update", object: { id: healthy.subscriptionId } })).status).toBe(200);

    // Codex code review #9: a refunded duplicate Creem still charges shows though the account has Pro from the other
    const keeps = await proAccount(h, "keeps-pro-349@example.com");
    const dup = await paidAtCreem();
    const keepsSigned = await signIn(h, dup.ins, "keeps-pro-349@example.com");
    expect((await h.post("/v1/claims/redeem", { claimId: dup.p.claimId, claimSecret: dup.p.claimSecret }, `Session ${keepsSigned.session}`)).status).toBe(200);
    refund(dup.subId);
    await resync(keeps.accountId);
    expect(await pro(keeps.session)).toMatchObject({ status: "active" });
    // Codex code review #12: paid, past its 30 days, its stored eligibility behind (no renewal read): still listed
    const stale = await paidAtCreem();
    await h.post("/v1/claims/status", { claimId: stale.p.claimId, claimSecret: stale.p.claimSecret }, stale.ins.auth);
    await h.db.prepare("UPDATE claims SET expires_at = ? WHERE id = ?").bind(Date.now() - 1, stale.p.claimId).run();
    await h.db.prepare("UPDATE subscriptions SET eligible_until = ? WHERE id = ?").bind(Date.now() - 1, stale.subId).run();

    const html = await page("/admin");
    const look = html.slice(html.indexOf("<h2>Needs a look</h2>"), html.indexOf("<h2>Paid, not redeemed</h2>"));
    expect(look).toContain("Charged, no Pro");
    expect(look).toContain(refunded.subscriptionId);
    expect(look).toContain("Billed twice");
    expect(look).toContain(twice.accountId);
    expect(look).toContain(dup.subId);
    expect(look).toContain(stale.subId);
    expect(look).toContain("Can't be restored");
    expect(look).toContain(noAddress.accountId);
    // a code adopts the older of two with Pro: the younger is shadowed, the older isn't
    expect(look).toContain(shadowing.accountId);
    expect(look).not.toContain(`id=${shadowed.accountId}`);
    expect(look).not.toContain(healthy.accountId);
    expect(html).not.toContain("Last Creem event processed: none yet");
    expect(html).toContain("Last Creem event processed:");
  });
});
