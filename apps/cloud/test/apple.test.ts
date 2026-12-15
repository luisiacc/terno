/** Plan 372: Pro bought through Apple, on the real Worker with an App Store of our own (apple-kit's chain). */
import { createHash, createHmac } from "node:crypto";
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

const claim = async (ins: Install, interval?: "month" | "year") => {
  const res = await h.post("/v1/apple/claim", interval ? { interval } : {}, ins.auth);
  expect(res.status).toBe(200);
  return appleClaimResponse.parse(await res.json());
};
const submit = async (ins: Install, jws: string, session?: string) => {
  const res = await h.post("/v1/apple/transactions", { jws, ...(session ? { session } : {}) }, ins.auth);
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
};
/** the answer's state alone (a reissued proof aside) */
const sent = async (ins: Install, jws: string, session?: string) => {
  const r = await submit(ins, jws, session);
  return { status: r.status, state: r.body.state ?? r.body.error };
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
  const answer = await submit(ins, jws);
  expect(answer).toMatchObject({ status: 200, body: { state: "active", claim: { claimId: c.claimId } } });
  // the proof the answer gave again (Astra's review, 11) is the one the phone keeps
  const proof = answer.body.claim as { claimId: string; claimSecret: string };
  const started = await start(ins, proof);
  return { ins, c: { ...c, claimSecret: proof.claimSecret }, otx, jws, ...started };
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
    // started: on an account, so no proof is given again
    expect(await submit(ins, jws, session)).toEqual({ status: 200, body: { state: "active" } });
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
    expect(await sent(ins, await store.sign(tx))).toEqual({ status: 200, state: "active" });
    expect((await row(otx))!.claim_id).toBe(c.claimId);
  });

  it("is refused for another bundle, product or environment, or a signature that doesn't verify, and nothing is kept", async () => {
    const ins = await install(h);
    const c = await claim(ins);
    const otx = otxNew();
    const bad = [
      await store.sign(transaction({ otx, token: c.appAccountToken, bundle: "com.example.other" })),
      await store.sign(transaction({ otx, token: c.appAccountToken, product: "app.terno.pro.lifetime" })),
      await store.sign(transaction({ otx, token: c.appAccountToken, env: "Production" })),
      await store.sign(transaction({ otx, token: c.appAccountToken }), { tamper: true }),
      await (await appleStore()).sign(transaction({ otx, token: c.appAccountToken })),
    ];
    for (const jws of bad) expect(await submit(ins, jws)).toEqual({ status: 400, body: { error: "bad_request" } });
    expect(await row(otx)).toBeNull();
    expect(await status(ins, c)).toBe("pending");
  });
});

describe("plan 461: Pro yearly through Apple", () => {
  const YEARLY = "app.terno.pro.yearly";

  it("a yearly claim sells the yearly product; a pending monthly one is never offered for it, nor it for monthly", async () => {
    const ins = await install(h);
    const monthly = await claim(ins);
    const yearly = await claim(ins, "year");
    expect(yearly.productId).toBe(YEARLY);
    expect(yearly.claimId).not.toBe(monthly.claimId);
    expect(await claimRow(yearly.claimId)).toMatchObject({ status: "pending", interval: "year", product: YEARLY });
    expect((await claim(ins, "year")).claimId).toBe(yearly.claimId);
    expect((await claim(ins, "month")).claimId).toBe(monthly.claimId);
  });

  it("a yearly purchase is a yearly row: its token says yearly, the admin says so", async () => {
    const ins = await install(h);
    const c = await claim(ins, "year");
    const otx = otxNew();
    const answer = await submit(ins, await store.sign(transaction({ otx, token: c.appAccountToken, product: YEARLY, expires: Date.now() + 365 * DAY })));
    expect(answer).toMatchObject({ status: 200, body: { state: "active", claim: { claimId: c.claimId } } });
    const { token, accountId } = await start(ins, answer.body.claim as { claimId: string; claimSecret: string });
    expect(await row(otx)).toMatchObject({ source: "apple", interval: "year" });
    expect(await payloadOf(token)).toMatchObject({ store: "apple", interval: "year" });
    const expiry = Date.now() + 60_000;
    const cookie = (await h.fetch(`/admin/login?code=${encodeURIComponent(`${expiry}.${createHmac("sha256", ADMIN).update(`admin-login:${expiry}`).digest("hex")}`)}`, { redirect: "manual" })).headers.get("set-cookie")!.split(";")[0]!;
    expect(await (await h.fetch(`/admin/account?id=${accountId}`, { headers: { cookie } })).text()).toContain("App Store · yearly · Sandbox");
  });

  it("a crossgrade at renewal moves the row to yearly; the old monthly transaction sent late doesn't move it back", async () => {
    const { ins, otx, jws, session } = await bought();
    const end = (await row(otx))!.period_end as number;
    const year = transaction({ otx, tx: `${otx}-2`, purchase: end, expires: end + 365 * DAY, product: YEARLY, signed: Date.now() + 1000 });
    expect((await notify(await notification(store, { type: "DID_RENEW", tx: year, renewal: renewal({ otx }), signed: Date.now() + 1000 }))).status).toBe(200);
    expect(await row(otx)).toMatchObject({ interval: "year", period_end: end + 365 * DAY });
    expect(await submit(ins, await store.sign({ ...JSON.parse(Buffer.from(jws.split(".")[1]!, "base64url").toString()), signedDate: Date.now() + 2000 }), session)).toMatchObject({ status: 200 });
    expect(await row(otx)).toMatchObject({ interval: "year", period_end: end + 365 * DAY });
    expect(await payloadOf(await entitlement(session))).toMatchObject({ interval: "year" });
  });

  it("Codex review #4: a late monthly word about a row already yearly pays this install's yearly claim, not its monthly one", async () => {
    const ins = await install(h);
    const y = await claim(ins, "year");
    const m = await claim(ins, "month");
    const otx = otxNew();
    const start = Date.now() - 40 * DAY;
    // the yearly renewal reaches the server first, by Apple (a notification never links a claim without its token)
    const year = transaction({ otx, tx: `${otx}-2`, purchase: start + 30 * DAY, expires: start + 395 * DAY, product: YEARLY });
    expect((await notify(await notification(store, { type: "DID_RENEW", tx: year, renewal: renewal({ otx, product: YEARLY }) }))).status).toBe(200);
    expect(await row(otx)).toMatchObject({ interval: "year", claim_id: null });
    // then the phone sends the first, monthly, transaction, with no token
    const answer = await submit(ins, await store.sign(transaction({ otx, purchase: start, expires: start + 30 * DAY })));
    expect(answer).toMatchObject({ status: 200, body: { state: "active", claim: { claimId: y.claimId } } });
    expect(await claimRow(y.claimId)).toMatchObject({ status: "paid", interval: "year", product: YEARLY });
    expect(await claimRow(m.claimId)).toMatchObject({ status: "pending" });
  });

  it("Codex critique #6: a tokenless yearly restore pays this install's yearly claim over a newer monthly one, and the claim says yearly", async () => {
    const ins = await install(h);
    const y = await claim(ins, "year");
    const m = await claim(ins, "month");
    const otx = otxNew();
    const answer = await submit(ins, await store.sign(transaction({ otx, product: YEARLY, expires: Date.now() + 365 * DAY })));
    expect(answer).toMatchObject({ status: 200, body: { state: "active", claim: { claimId: y.claimId } } });
    expect(await claimRow(y.claimId)).toMatchObject({ status: "paid", interval: "year", product: YEARLY });
    expect(await claimRow(m.claimId)).toMatchObject({ status: "pending" });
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
    const { accountId: signedTo, session } = await signIn(h, again, `restore-${otx}@example.com`);
    expect(signedTo).toBe(accountId);
    // Astra's review, 4: only with the session it holds, never by the install's sessions on the server
    expect((await submit(again, renewalTx)).status).toBe(409);
    expect(await submit(again, renewalTx, session)).toEqual({ status: 200, body: { state: "active" } });
    // a session that isn't this install's proves nothing here
    expect((await submit(stranger, renewalTx, session)).status).toBe(409);
  });

  it("Astra's review, 1: a paid purchase nobody started yet stays its buyer's: another install, signed in or not, can't take it", async () => {
    const buyer = await install(h);
    const c = await claim(buyer);
    const otx = otxNew();
    const jws = await store.sign(transaction({ otx, token: c.appAccountToken }));
    const first = await submit(buyer, jws);
    expect(first).toMatchObject({ status: 200, body: { state: "active" } });
    const restoring = await install(h);
    const { session } = await signIn(h, restoring, `taker-${otx}@example.com`);
    expect(await submit(restoring, jws, session)).toEqual({ status: 409, body: { error: "already_linked" } });
    expect(await submit(restoring, jws)).toEqual({ status: 409, body: { error: "already_linked" } });
    // with its own pending purchase too: the transaction names the buyer's
    await claim(restoring);
    expect((await submit(restoring, jws, session)).status).toBe(409);
    const sub = (await row(otx))!;
    expect(sub).toMatchObject({ account_id: null, claim_id: c.claimId });
    expect((await claimRow(c.claimId))!.status).toBe("paid");
    // the buyer still starts it
    const proof = first.body.claim as { claimId: string; claimSecret: string };
    const started = await start(buyer, proof);
    expect(await payloadOf(started.token)).toMatchObject({ store: "apple" });
  });

  it("Astra's review, 1 and 4: on a new install, the account that has it restores it with its session; a session signed out of doesn't", async () => {
    const { otx, jws, accountId } = await bought();
    await h.db.prepare("UPDATE accounts SET email = ?, started_by = NULL WHERE id = ?").bind(`owner-${otx}@example.com`, accountId).run();
    const fresh = await install(h);
    const { session } = await signIn(h, fresh, `owner-${otx}@example.com`);
    expect(await sent(fresh, jws, session)).toEqual({ status: 200, state: "active" });
    // signed out (the server's session ended): the install's past sessions prove nothing
    expect((await h.post("/v1/auth/signout", {}, `Session ${session}`)).status).toBeLessThan(300);
    expect((await submit(fresh, jws, session)).status).toBe(409);
    expect((await row(otx))!.account_id).toBe(accountId);
  });

  it("Astra's review, 4: a purchase with no claim of its own binds only to the session the install sends, never one it held on the server", async () => {
    const ins = await install(h);
    const { session, accountId } = await signIn(h, ins, `orphan-${seq}@example.com`);
    const otx = otxNew();
    // no appAccountToken (bought outside Get Pro), and no pending purchase on this install
    const jws = await store.sign(transaction({ otx }));
    expect(await submit(ins, jws)).toEqual({ status: 404, body: { error: "not_found" } });
    expect(await row(otx)).toMatchObject({ account_id: null });
    expect(await sent(ins, jws, session)).toEqual({ status: 200, state: "active" });
    expect((await row(otx))!.account_id).toBe(accountId);
  });
});

describe("plan 372, Astra's review 5: one subscription, whichever store", () => {
  it("an account paying on terno.app gets no App Store purchase; one paying through the App Store gets no terno.app checkout", async () => {
    const creem = await proAccount(h, `web-${otxNew()}@example.com`);
    const refused = await h.post("/v1/apple/claim", { session: creem.session }, creem.ins.auth);
    expect([refused.status, await refused.json()]).toEqual([409, { error: "already_subscribed" }]);
    // the same install without a session (signed out) isn't an account the server knows
    expect((await h.post("/v1/apple/claim", {}, creem.ins.auth)).status).toBe(200);

    const { ins, session } = await bought();
    const checkout = await h.post("/v1/checkout", { session }, ins.auth);
    expect([checkout.status, await checkout.json()]).toEqual([409, { error: "already_subscribed" }]);
    // a second App Store purchase for the same account is refused too
    expect((await h.post("/v1/apple/claim", { session }, ins.auth)).status).toBe(409);
  });
});

describe("plan 372, Astra's review 10 and 11: a paid claim means Pro now", () => {
  it("an expired transaction leaves its purchase pending (Get Pro and Restore stay); a current one pays it, an expiry puts it back", async () => {
    const ins = await install(h);
    const c = await claim(ins);
    const otx = otxNew();
    const lapsed = await store.sign(transaction({ otx, token: c.appAccountToken, purchase: Date.now() - 90 * DAY, expires: Date.now() - 60 * DAY }));
    expect(await submit(ins, lapsed)).toEqual({ status: 200, body: { state: "ended" } });
    expect(await claimRow(c.claimId)).toMatchObject({ status: "pending" });
    expect((await row(otx))!.claim_id).toBe(c.claimId);
    // a resubscription pays the same purchase
    const back = await store.sign(transaction({ otx, tx: `${otx}-2`, token: c.appAccountToken, signed: Date.now() + 1000 }));
    const paid = await submit(ins, back);
    expect(paid).toMatchObject({ status: 200, body: { state: "active", claim: { claimId: c.claimId } } });
    expect((await claimRow(c.claimId))!.status).toBe("paid");
    // Apple says it expired (refunded nothing) before anyone started it: pending again, never a paid purchase that can't start
    const end = (await row(otx))!.period_end as number;
    expect((await notify(await notification(store, { type: "EXPIRED", subtype: "VOLUNTARY", tx: transaction({ otx, tx: `${otx}-2`, expires: end }), signed: Date.now() + 5000 }))).status).toBe(200);
    expect((await row(otx))!.status).toBe("expired");
    expect((await claimRow(c.claimId))!.status).toBe("pending");
    const proof = paid.body.claim as { claimId: string; claimSecret: string };
    expect(await status(ins, proof)).toBe("pending");
  });

  it("a subscription that outlives its purchase's 30 days gets its proof and window again on the buying install, and starts", async () => {
    const ins = await install(h);
    const c = await claim(ins);
    const otx = otxNew();
    const jws = await store.sign(transaction({ otx, token: c.appAccountToken }));
    const first = await submit(ins, jws);
    const kept = first.body.claim as { claimId: string; claimSecret: string };
    await h.db.prepare("UPDATE claims SET expires_at = ? WHERE id = ?").bind(Date.now() - 1000, c.claimId).run();
    expect(await status(ins, kept)).toBe("none");
    // the renewal (or Restore) from the install that bought it
    const renewed = await submit(ins, await store.sign(transaction({ otx, tx: `${otx}-2`, purchase: Date.now() + 1000, expires: Date.now() + 31 * DAY, signed: Date.now() + 2000 })));
    expect(renewed).toMatchObject({ status: 200, body: { state: "active", claim: { claimId: c.claimId } } });
    const proof = renewed.body.claim as { claimId: string; claimSecret: string };
    expect((await claimRow(c.claimId))!.expires_at as number).toBeGreaterThan(Date.now() + 29 * DAY);
    // the old proof is gone, the new one starts Pro
    expect((await h.post("/v1/claims/status", kept, ins.auth)).status).toBe(404);
    expect(await payloadOf((await start(ins, proof)).token)).toMatchObject({ store: "apple" });
    // another install gets nothing of it
    expect((await submit(await install(h), jws)).body).toEqual({ error: "already_linked" });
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
    expect(await submit(ins, await store.sign({ ...next, signedDate: Date.now() + 9000 }), session)).toEqual({ status: 200, body: { state: "ended" } });
    expect(await submit(ins, jws, session)).toEqual({ status: 200, body: { state: "ended" } });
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
    // a row kept before migration 0012 (no apple_facts): an older notice is still marked, and the row gets its facts
    await h.db.prepare("UPDATE subscriptions SET apple_facts = NULL WHERE apple_original_tx = ?").bind(otx).run();
    const older = crypto.randomUUID();
    expect((await notify(await notification(store, { type: "DID_RENEW", uuid: older, tx: transaction({ otx }), signed: Date.now() - 120_000 }))).status).toBe(200);
    expect(await h.db.prepare("SELECT 1 AS x FROM webhook_events WHERE id = ?").bind(`apple:${older}`).first()).toEqual({ x: 1 });
    expect((await row(otx))!.apple_facts).toEqual(expect.stringContaining('"txAt"'));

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

  it("Astra's review, 13: Undo End Pro gives back Apple's billing grace, which the row keeps apart from the suspension", async () => {
    const { otx, accountId, session } = await bought({ expires: Date.now() + 2 * DAY });
    const end = (await row(otx))!.period_end as number;
    const grace = end + 16 * DAY;
    await notify(await notification(store, { type: "DID_FAIL_TO_RENEW", subtype: "GRACE_PERIOD", tx: transaction({ otx, expires: end }), renewal: renewal({ otx, grace }), signed: Date.now() + 1000 }));
    expect(await row(otx)).toMatchObject({ status: "past_due", eligible_until: grace });
    const c = await cookie();
    const act = (action: string) =>
      h.fetch("/admin/action", { method: "POST", redirect: "manual", headers: { cookie: c, "content-type": "application/x-www-form-urlencoded", origin: "http://localhost:8789" }, body: new URLSearchParams({ action, subscription: `apl_${otx}`, back: `account:${accountId}`, reason: "testing the admin" }).toString() });
    expect((await act("end")).status).toBe(303);
    expect((await row(otx))!.eligible_until).toBe(0);
    expect((await act("undo_end")).status).toBe(303);
    expect((await row(otx))!.eligible_until).toBe(grace);
    expect(await payloadOf(await entitlement(session))).toMatchObject({ status: "past_due", graceUntil: grace });
  });
});

describe("plan 372, Astra's review 9: Sandbox follows the flag when rows are read", () => {
  let p: Harness;
  beforeAll(async () => {
    p = await startWorker({ production: true });
  });
  afterAll(() => p.dispose());

  it("on production without APPLE_ALLOW_SANDBOX, a Sandbox App Store row gives no entitlement and no Terno AI", async () => {
    // a TestFlight purchase kept while Sandbox was taken, on an account signed in here; the flag since turned off
    const now = Date.now();
    const session = "s".repeat(48);
    await p.db.batch([
      p.db.prepare("INSERT INTO installs (id, secret_hash, created_at) VALUES ('ins_sandbox_left', 'x', ?)").bind(now),
      p.db.prepare("INSERT INTO accounts (id, email, created_at) VALUES ('acct_sandbox_left', 'tester@terno.app', ?)").bind(now),
      p.db.prepare("INSERT INTO sessions (token_hash, account_id, install_id, created_at, used_at, expires_at) VALUES (?, 'acct_sandbox_left', 'ins_sandbox_left', ?, ?, ?)").bind(createHash("sha256").update(session).digest("hex"), now, now, now + DAY),
      p.db
        .prepare(
          `INSERT INTO subscriptions (id, claim_id, account_id, customer_id, status, period_start, period_end, creem_updated_at, eligible_until, revoked, synced_at, source, interval, tier, apple_original_tx, store_env)
           VALUES ('apl_77', NULL, 'acct_sandbox_left', NULL, 'active', ?, ?, ?, ?, NULL, ?, 'apple', 'month', 'pro', '77', 'sandbox')`,
        )
        .bind(now - DAY, now + 29 * DAY, now, now + 43 * DAY, now),
    ]);
    const token = async () => entitlementResponse.parse(await (await p.post("/v1/entitlement", {}, `Session ${session}`)).json()).token;
    expect(await token()).toBeNull();
    expect((await p.post("/v1/ai/credential", {}, `Session ${session}`)).status).toBe(403);
    // the same row, sold in Production: Pro
    await p.db.prepare("UPDATE subscriptions SET store_env = 'production' WHERE id = 'apl_77'").run();
    expect(await token()).not.toBeNull();
  });
});
