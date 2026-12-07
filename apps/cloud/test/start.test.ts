/** Plan 344: Pro starts on the install that paid, with no code; a code to its address later restores it elsewhere. */
import { claimStartResponse, entitlementResponse, verifyEntitlement } from "@terno/cloud-protocol";
import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buy, deliver, install, signIn, startWorker, type Harness, type Install, type Purchase } from "./harness";

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
let h: Harness;
beforeAll(async () => (h = await startWorker()));
afterAll(() => h.dispose());

const start = (ins: Install, p: Pick<Purchase, "claimId" | "claimSecret">, email?: string) => h.post("/v1/claims/start", { claimId: p.claimId, claimSecret: p.claimSecret, ...(email !== undefined ? { email } : {}) }, ins.auth);
const started = async (ins: Install, p: Purchase, email?: string) => {
  const res = await start(ins, p, email);
  expect(res.status, await res.clone().text()).toBe(200);
  return claimStartResponse.parse(await res.json());
};
/** a purchase on a new install, paid at Creem */
const paid = async () => {
  const ins = await install(h);
  const p = await buy(h, ins);
  const sub = h.creem.pay(p.checkoutId);
  await h.db.prepare("UPDATE claims SET checked_at = NULL WHERE id = ?").bind(p.claimId).run();
  return { ins, p, sub };
};
const account = (id: string) => h.db.prepare("SELECT * FROM accounts WHERE id = ?").bind(id).first<Record<string, unknown>>();
const entitlement = (session: string) => h.post("/v1/entitlement", {}, `Session ${session}`);
const credential = (session: string) => h.post("/v1/ai/credential", {}, `Session ${session}`);

describe("plan 344: Pro starts with no code", () => {
  it("a paid purchase starts Pro on its install: a new account no address proves yet, a session, a verified entitlement", async () => {
    const { ins, p } = await paid();
    const body = await started(ins, p, "  Owner-344@Example.com ");
    const check = await verifyEntitlement(body.token!, [h.publicKey], Date.now());
    expect(check.ok && check.payload.accountId).toBe(body.accountId);
    expect(await account(body.accountId)).toMatchObject({ email: `${body.accountId}@unproven.invalid`, started_by: p.claimId, claimed_email: "owner-344@example.com", adopted_at: null });
    // the session does what a code's does
    expect(entitlementResponse.parse(await (await entitlement(body.session)).json()).token).not.toBeNull();
    expect((await credential(body.session)).status).toBe(200);
    // a hint that isn't an address is kept as none
    const other = await paid();
    const none = await started(other.ins, other.p, "not an address");
    expect((await account(none.accountId))?.claimed_email).toBeNull();
  });

  it("a retry after a lost answer gets the same account again; once a code has proven it, a code it is", async () => {
    const { ins, p } = await paid();
    const first = await started(ins, p, "retry-344@example.com");
    const again = await started(ins, p, "retry-344@example.com");
    expect(again.accountId).toBe(first.accountId);
    expect(again.session).not.toBe(first.session);
    await signIn(h, await install(h), "retry-344@example.com");
    const after = await start(ins, p);
    expect(after.status).toBe(409);
    expect(await after.json()).toEqual({ error: "claim_used" });
  });

  it("Codex code review #3: once refunded, a retry gets no session for the account it made", async () => {
    const { ins, p, sub } = await paid();
    await started(ins, p, "refund-retry-344@example.com");
    h.creem.update(sub.id, { last_transaction: { ...sub.last_transaction!, status: "refunded" } });
    expect((await deliver(h, { id: "evt_344_retry_refund", eventType: "refund.created", object: { id: "x_344r", subscription: sub.id } })).status).toBe(200);
    const res = await start(ins, p);
    expect(res.status).toBe(409);
  });

  it("refuses what isn't this install's paid purchase: still being paid, another install, refunded, past its window, moved by a code", async () => {
    // still being paid
    const ins = await install(h);
    const pending = await buy(h, ins);
    expect((await start(ins, pending)).status).toBe(409);
    // the right proof from another install
    const a = await paid();
    expect((await start(await install(h), a.p)).status).toBe(404);
    // a wrong secret
    expect((await start(a.ins, { claimId: a.p.claimId, claimSecret: "x".repeat(40) })).status).toBe(404);
    // refunded before it started
    const r = await paid();
    h.creem.update(r.sub.id, { last_transaction: { ...r.sub.last_transaction!, status: "refunded" } });
    expect((await deliver(h, { id: "evt_344_refund", eventType: "refund.created", object: { id: "ref_344", checkout: { id: r.p.checkoutId }, subscription: { id: r.sub.id } } })).status).toBe(200);
    expect((await start(r.ins, r.p)).status).toBe(404);
    // past its window
    const late = await paid();
    await h.db.prepare("UPDATE claims SET status = 'paid', subscription_id = ?, expires_at = ? WHERE id = ?").bind(late.sub.id, Date.now() - 1, late.p.claimId).run();
    expect((await start(late.ins, late.p)).status).toBe(404);
    // moved to an account by a code (plan 298's way): never started again
    const coded = await paid();
    const { session } = await signIn(h, coded.ins, "coded-344@example.com");
    expect((await h.post("/v1/claims/redeem", { claimId: coded.p.claimId, claimSecret: coded.p.claimSecret }, `Session ${session}`)).status).toBe(200);
    expect((await start(coded.ins, coded.p)).status).toBe(409);
    // and nothing was left behind by any of them
    expect(await h.db.prepare("SELECT COUNT(*) AS n FROM accounts a WHERE started_by IS NOT NULL AND NOT EXISTS (SELECT 1 FROM claims k WHERE k.account_id = a.id)").first("n")).toBe(0);
  });

  it("never joins an account that already has the address: only the purchase is trusted", async () => {
    const existing = await signIn(h, await install(h), "taken-344@example.com");
    const { ins, p } = await paid();
    const body = await started(ins, p, "taken-344@example.com");
    expect(body.accountId).not.toBe(existing.accountId);
    // the address's own account gets no Pro from it
    expect(entitlementResponse.parse(await (await entitlement(existing.session)).json()).token).toBeNull();
  });

  it("no code is ever sent to an unproven account's stand-in address", async () => {
    const { ins, p } = await paid();
    const body = await started(ins, p);
    expect((await h.post("/v1/auth/code", { email: `${body.accountId}@unproven.invalid` }, ins.auth)).status).toBe(400);
  });
});

describe("plan 344: a code restores Pro on another Mac", () => {
  it("adopts the account the purchase made for that address: the new Mac has its Pro, and the first Mac keeps it (Pro on every device at once)", async () => {
    const { ins, p } = await paid();
    const first = await started(ins, p, "restore-344@example.com");
    const cred = (await (await credential(first.session)).json()) as { token: string };
    const other = await signIn(h, await install(h), "restore-344@example.com");
    expect(other.accountId).toBe(first.accountId);
    expect(await account(first.accountId)).toMatchObject({ email: "restore-344@example.com", adopted_at: expect.any(Number) });
    expect(entitlementResponse.parse(await (await entitlement(other.session)).json()).token).not.toBeNull();
    // the owner (2026-12-06): every device stays on Pro; the first Mac's session and AI credential still work
    expect(entitlementResponse.parse(await (await entitlement(first.session)).json()).token).not.toBeNull();
    expect(cred.token).toBeTruthy();
    expect(await h.db.prepare("SELECT COUNT(*) AS n FROM ai_credentials WHERE session_hash = ?").bind(sha(first.session)).first("n")).toBe(1);
    expect((await credential(first.session)).status).toBe(200);
    // a second code to the same address changes nothing more
    const again = await signIn(h, await install(h), "restore-344@example.com");
    expect(again.accountId).toBe(first.accountId);
  });

  it("an address that already has an account adopts nothing; of two purchases claiming one address, the oldest is adopted", async () => {
    const owner = await signIn(h, await install(h), "has-344@example.com");
    const a = await paid();
    const started_a = await started(a.ins, a.p, "has-344@example.com");
    expect((await signIn(h, await install(h), "has-344@example.com")).accountId).toBe(owner.accountId);
    // the purchase's own Mac is untouched
    expect((await entitlement(started_a.session)).status).toBe(200);

    const one = await paid();
    const older = await started(one.ins, one.p, "two-344@example.com");
    const two = await paid();
    const newer = await started(two.ins, two.p, "two-344@example.com");
    await h.db.prepare("UPDATE accounts SET created_at = created_at + 1000 WHERE id = ?").bind(newer.accountId).run();
    expect((await signIn(h, await install(h), "two-344@example.com")).accountId).toBe(older.accountId);
    expect((await entitlement(newer.session)).status).toBe(200);
  });
});
