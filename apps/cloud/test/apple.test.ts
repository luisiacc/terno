/** Plan 372: Pro bought through Apple, on the real Worker with an App Store of our own (apple-kit's chain). */
import { createHmac } from "node:crypto";
import { appleClaimResponse, claimStartResponse, claimStatusResponse, entitlementResponse, verifyEntitlement } from "@terno/cloud-protocol";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appleStore, notification, renewal, transaction, type Store } from "./apple-kit";
import { install, proAccount, signIn, startWorker, type Harness, type Install } from "./harness";

const DAY = 86_400_000;
const ADMIN = "admin-token-for-tests-0123456789abcdefghij";
let h: Harness;
let store: Store;
beforeAll(async () => {
  store = await appleStore();
  h = await startWorker({ vars: { APPLE_TEST_ROOT: store.root, ADMIN_TOKEN: ADMIN } });
});
afterAll(() => h.dispose());

let seq = 1000;
const otxNew = () => String(2_000_000_000 + ++seq);

const claim = async (ins: Install) => {
  const res = await h.post("/v1/apple/claim", {}, ins.auth);
  expect(res.status).toBe(200);
  return appleClaimResponse.parse(await res.json());
};
const submit = async (ins: Install, jws: string) => {
  const res = await h.post("/v1/apple/transactions", { jws }, ins.auth);
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
};
const notify = (signedPayload: string) => h.fetch("/v1/apple/notifications", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ signedPayload }) });
const row = (otx: string) => h.db.prepare("SELECT * FROM subscriptions WHERE apple_original_tx = ?").bind(otx).first<Record<string, unknown>>();
const claimRow = (id: string) => h.db.prepare("SELECT * FROM claims WHERE id = ?").bind(id).first<Record<string, unknown>>();
const status = async (ins: Install, c: { claimId: string; claimSecret: string }) => claimStatusResponse.parse(await (await h.post("/v1/claims/status", { claimId: c.claimId, claimSecret: c.claimSecret }, ins.auth)).json()).state;
const start = async (ins: Install, c: { claimId: string; claimSecret: string }) => {
  const res = await h.post("/v1/claims/start", { claimId: c.claimId, claimSecret: c.claimSecret, email: "owner@example.com" }, ins.auth);
  expect(res.status).toBe(200);
  return claimStartResponse.parse(await res.json());
};
const payloadOf = async (token: string | null) => {
  const v = await verifyEntitlement(token!, [h.publicKey], Date.now());
  if (!v.ok) throw new Error(v.reason);
  return v.payload;
};
const entitlement = async (session: string) => entitlementResponse.parse(await (await h.post("/v1/entitlement", {}, `Session ${session}`)).json()).token;

/** a purchase made on a phone: its claim, then StoreKit's transaction sent, then Pro started with no code */
async function bought(o: { otx?: string; expires?: number } = {}) {
  const ins = await install(h);
  const c = await claim(ins);
  const otx = o.otx ?? otxNew();
  const jws = await store.sign(transaction({ otx, token: c.appAccountToken, ...(o.expires ? { expires: o.expires } : {}) }));
  const sent = await submit(ins, jws);
  expect(sent).toEqual({ status: 200, body: { state: "active" } });
  const started = await start(ins, c);
  return { ins, c, otx, jws, ...started };
}

describe("plan 372: the claim", () => {
  it("is a claim with an appAccountToken for StoreKit; a pending one is offered again (same token, a new proof)", async () => {
    const ins = await install(h);
    const first = await claim(ins);
    expect(first.productId).toBe("app.terno.pro.monthly");
    expect(await claimRow(first.claimId)).toMatchObject({ install_id: ins.id, status: "pending", checkout_id: null, product: "app.terno.pro.monthly" });
    const again = await claim(ins);
    expect(again.claimId).toBe(first.claimId);
    expect(again.appAccountToken).toBe(first.appAccountToken);
    expect(again.claimSecret).not.toBe(first.claimSecret);
    // one proof at a time
    expect((await h.post("/v1/claims/status", { claimId: first.claimId, claimSecret: first.claimSecret }, ins.auth)).status).toBe(404);
    expect(await status(ins, again)).toBe("pending");
  });

  it("revision 7: is throttled per install", async () => {
    const ins = await install(h);
    for (let i = 0; i < 10; i++) expect((await h.post("/v1/apple/claim", {}, ins.auth)).status).toBe(200);
    const refused = await h.post("/v1/apple/claim", {}, ins.auth);
    expect(refused.status).toBe(429);
    expect(((await refused.json()) as { error: string }).error).toBe("too_many_tries");
  });

  it("needs the install's credential", async () => {
    expect((await h.post("/v1/apple/claim", {})).status).toBe(401);
    expect((await h.post("/v1/apple/transactions", { jws: "a.b.c".repeat(5) })).status).toBe(401);
  });
});

describe("plan 372: a purchase", () => {
  it("pays its claim once; Pro starts with no code, its token saying it was bought through Apple, monthly", async () => {
    const { ins, c, otx, jws, session, token } = await bought();
    const sub = await row(otx);
    expect(sub).toMatchObject({ id: `apl_${otx}`, source: "apple", store_env: "sandbox", status: "active", interval: "month", tier: "pro", claim_id: c.claimId, customer_id: null });
    const payload = await payloadOf(token);
    expect(payload).toMatchObject({ store: "apple", interval: "month", status: "active", renews: true });
    expect(payload.periodEnd).toBe(sub!.period_end);
    // the same transaction again: nothing moves twice
    const paidAt = (await claimRow(c.claimId))!.paid_at;
    expect(await submit(ins, jws)).toEqual({ status: 200, body: { state: "active" } });
    expect((await claimRow(c.claimId))!.paid_at).toBe(paidAt);
    expect((await h.db.prepare("SELECT COUNT(*) AS n FROM subscriptions WHERE apple_original_tx = ?").bind(otx).first<{ n: number }>())!.n).toBe(1);
    expect(await payloadOf(await entitlement(session))).toMatchObject({ store: "apple" });
  });

  it("Apple's SUBSCRIBED before the phone's transaction pays the claim by its token", async () => {
    const ins = await install(h);
    const c = await claim(ins);
    const otx = otxNew();
    const tx = transaction({ otx, token: c.appAccountToken });
    expect((await notify(await notification(store, { type: "SUBSCRIBED", subtype: "INITIAL_BUY", tx, renewal: renewal({ otx }) }))).status).toBe(200);
    expect(await status(ins, c)).toBe("paid");
    expect(await submit(ins, await store.sign(tx))).toEqual({ status: 200, body: { state: "active" } });
    expect((await row(otx))!.claim_id).toBe(c.claimId);
  });

  it("is refused for another bundle, product or environment, or a signature that doesn't verify, and nothing is kept", async () => {
    const ins = await install(h);
    const c = await claim(ins);
    const otx = otxNew();
    const bad = [
      await store.sign(transaction({ otx, token: c.appAccountToken, bundle: "com.example.other" })),
      await store.sign(transaction({ otx, token: c.appAccountToken, product: "app.terno.pro.yearly" })),
      await store.sign(transaction({ otx, token: c.appAccountToken, env: "Production" })),
      await store.sign(transaction({ otx, token: c.appAccountToken }), { tamper: true }),
      await (await appleStore()).sign(transaction({ otx, token: c.appAccountToken })),
    ];
    for (const jws of bad) expect(await submit(ins, jws)).toEqual({ status: 400, body: { error: "bad_request" } });
    expect(await row(otx)).toBeNull();
    expect(await status(ins, c)).toBe("pending");
  });
});

describe("plan 372: one App Store subscription, one Terno account (revision 3)", () => {
  it("a transaction made for another install's claim is refused already_linked and its own claim stays as it was", async () => {
    const buyer = await install(h);
    const theirs = await claim(buyer);
    const other = await install(h);
    const mine = await claim(other);
    const otx = otxNew();
    const jws = await store.sign(transaction({ otx, token: theirs.appAccountToken }));
    expect(await submit(other, jws)).toEqual({ status: 409, body: { error: "already_linked" } });
    // the purchase is the buyer's: its claim is paid, the replaying install's isn't
    expect(await status(buyer, theirs)).toBe("paid");
    expect(await status(other, mine)).toBe("pending");
  });

  it("once an account has it: another install or account is refused, the renewal still updates the row; the account's own install restores it", async () => {
    const { otx, accountId } = await bought();
    const before = (await row(otx))!;
    const stranger = await install(h);
    await signIn(h, stranger, "someone-else@example.com");
    const renewalTx = await store.sign(transaction({ otx, tx: `${otx}-2`, purchase: (before.period_end as number) - 1000, expires: (before.period_end as number) + 30 * DAY, signed: Date.now() + 5000 }));
    expect(await submit(stranger, renewalTx)).toEqual({ status: 409, body: { error: "already_linked" } });
    expect(await row(otx)).toMatchObject({ account_id: accountId, period_end: (before.period_end as number) + 30 * DAY });
    // not signed in at all: the same
    expect((await submit(await install(h), renewalTx)).status).toBe(409);
    // a new install signed in to that account: restored
    const again = await install(h);
    await h.db.prepare("UPDATE accounts SET email = ?, started_by = NULL WHERE id = ?").bind(`restore-${otx}@example.com`, accountId).run();
    const { accountId: signedTo } = await signIn(h, again, `restore-${otx}@example.com`);
    expect(signedTo).toBe(accountId);
    expect(await submit(again, renewalTx)).toEqual({ status: 200, body: { state: "active" } });
  });

  it("a purchase nobody took up goes to the account a restoring install is signed in to", async () => {
    const buyer = await install(h);
    const c = await claim(buyer);
    const otx = otxNew();
    const jws = await store.sign(transaction({ otx, token: c.appAccountToken }));
    expect((await submit(buyer, jws)).status).toBe(200);
    const restoring = await install(h);
    const { accountId, session } = await signIn(h, restoring, `taker-${otx}@example.com`);
    expect(await submit(restoring, jws)).toEqual({ status: 200, body: { state: "active" } });
    expect((await row(otx))!.account_id).toBe(accountId);
    // the buyer's claim can no longer start it elsewhere
    expect((await claimRow(c.claimId))!.status).toBe("void");
    expect(await payloadOf(await entitlement(session))).toMatchObject({ store: "apple" });
  });
});

describe("plan 372: Apple's notifications (revision 5)", () => {
  it("a renewal extends Pro; auto-renew off says it won't renew; a refund ends it, and a replay of the refunded transaction doesn't bring it back", async () => {
    const { ins, otx, jws, session } = await bought();
    const first = (await row(otx))!;
    const end = first.period_end as number;
    const next = transaction({ otx, tx: `${otx}-2`, purchase: end, expires: end + 30 * DAY, signed: Date.now() + 1000 });
    expect((await notify(await notification(store, { type: "DID_RENEW", tx: next, renewal: renewal({ otx }), signed: Date.now() + 1000 }))).status).toBe(200);
    expect(await row(otx)).toMatchObject({ period_end: end + 30 * DAY, eligible_until: end + 30 * DAY + 14 * DAY });
    expect((await payloadOf(await entitlement(session))).periodEnd).toBe(end + 30 * DAY);

    await notify(await notification(store, { type: "DID_CHANGE_RENEWAL_STATUS", subtype: "AUTO_RENEW_DISABLED", tx: next, renewal: renewal({ otx, autoRenew: false }), signed: Date.now() + 2000 }));
    expect(await payloadOf(await entitlement(session))).toMatchObject({ status: "scheduled_cancel", renews: false });

    await notify(await notification(store, { type: "REFUND", tx: { ...next, revocationDate: Date.now() }, signed: Date.now() + 3000 }));
    expect(await row(otx)).toMatchObject({ revoked: "refund", revoked_tx: `${otx}-2`, eligible_until: 0 });
    expect(await entitlement(session)).toBeNull();
    // the phone sends the refunded transaction again, and the first one: still no Pro
    expect(await submit(ins, await store.sign({ ...next, signedDate: Date.now() + 9000 }))).toEqual({ status: 200, body: { state: "ended" } });
    expect(await submit(ins, jws)).toEqual({ status: 200, body: { state: "ended" } });
    expect(await entitlement(session)).toBeNull();

    // revision 12: a resubscription (a transaction newer than the refunded one) clears it
    const back = transaction({ otx, tx: `${otx}-3`, purchase: end + 1000, expires: end + 60 * DAY, signed: Date.now() + 10_000 });
    await notify(await notification(store, { type: "SUBSCRIBED", subtype: "RESUBSCRIBE", tx: back, renewal: renewal({ otx }), signed: Date.now() + 10_000 }));
    expect(await row(otx)).toMatchObject({ revoked: null, status: "active" });
    expect(await payloadOf(await entitlement(session))).toMatchObject({ status: "active", store: "apple" });
  });

  it("revision 12: a duplicate UUID changes nothing; TEST answers 200; out of order, an older notice is marked but changes nothing", async () => {
    const { otx } = await bought();
    const uuid = crypto.randomUUID();
    const expired = await notification(store, { type: "EXPIRED", subtype: "VOLUNTARY", uuid, tx: transaction({ otx }), signed: Date.now() + 5000 });
    expect((await notify(expired)).status).toBe(200);
    expect((await row(otx))!.status).toBe("expired");
    await h.db.prepare("UPDATE subscriptions SET status = 'active' WHERE apple_original_tx = ?").bind(otx).run();
    expect((await notify(expired)).status).toBe(200);
    expect((await row(otx))!.status).toBe("active");
    expect(h.logs.some((l) => l.includes("webhook_duplicate"))).toBe(true);
    await h.db.prepare("UPDATE subscriptions SET status = 'expired' WHERE apple_original_tx = ?").bind(otx).run();

    const late = crypto.randomUUID();
    expect((await notify(await notification(store, { type: "DID_RENEW", uuid: late, tx: transaction({ otx }), signed: Date.now() - 60_000 }))).status).toBe(200);
    expect((await row(otx))!.status).toBe("expired");
    expect(await h.db.prepare("SELECT 1 AS x FROM webhook_events WHERE id = ?").bind(`apple:${late}`).first()).toEqual({ x: 1 });

    expect((await notify(await notification(store, { type: "TEST" }))).status).toBe(200);
  });

  it("a forged or unreadable notification is refused; another app's is let go", async () => {
    expect((await notify(await notification(store, { type: "DID_RENEW", tx: transaction({ otx: otxNew() }) }).then((j) => `${j.slice(0, -4)}AAAA`))).status).toBe(400);
    expect((await notify("not a jws at all")).status).toBe(400);
    const otx = otxNew();
    expect((await notify(await notification(store, { type: "SUBSCRIBED", tx: transaction({ otx }), bundle: "com.example.other" }))).status).toBe(200);
    expect(await row(otx)).toBeNull();
  });
});

describe("plan 372 revision 6: the admin knows the App Store", () => {
  const cookie = async () => {
    const expiry = Date.now() + 60_000;
    const code = `${expiry}.${createHmac("sha256", ADMIN).update(`admin-login:${expiry}`).digest("hex")}`;
    const res = await h.fetch(`/admin/login?code=${encodeURIComponent(code)}`, { redirect: "manual" });
    return res.headers.get("set-cookie")!.split(";")[0]!;
  };

  it("finds a subscription by its original transaction, and shows where it was bought", async () => {
    const { otx, accountId } = await bought();
    const c = await cookie();
    const found = await h.fetch(`/admin?q=${otx}`, { headers: { cookie: c }, redirect: "manual" });
    expect(found.headers.get("location")).toBe(`/admin/account?id=${accountId}`);
    const page = await (await h.fetch(`/admin/account?id=${accountId}`, { headers: { cookie: c } })).text();
    expect(page).toContain("App Store · monthly · Sandbox");
    expect(page).toContain(`original transaction ${otx}`);
    expect(page).toContain("from an App Store subscription");
  });

  it("End Pro and Undo work on an App Store row; a Creem purchase's token says web", async () => {
    const { otx, accountId, session } = await bought();
    const c = await cookie();
    const act = (action: string) =>
      h.fetch("/admin/action", { method: "POST", redirect: "manual", headers: { cookie: c, "content-type": "application/x-www-form-urlencoded", origin: "http://localhost:8789" }, body: new URLSearchParams({ action, subscription: `apl_${otx}`, back: `account:${accountId}`, reason: "testing the admin" }).toString() });
    expect((await act("end")).status).toBe(303);
    expect(await entitlement(session)).toBeNull();
    expect((await act("undo_end")).status).toBe(303);
    expect((await row(otx))!.eligible_until).toBeGreaterThan(Date.now());
    expect(await payloadOf(await entitlement(session))).toMatchObject({ store: "apple" });

    const creem = await proAccount(h, `creem-${otx}@example.com`);
    expect(await payloadOf(await entitlement(creem.session))).toMatchObject({ store: "web", interval: "month" });
  });
});
