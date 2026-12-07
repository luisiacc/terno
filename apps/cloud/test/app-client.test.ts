/**
 * Plan 298 (the Astra review): the app's own client against this Worker, so the contract holds end to end and not only
 * against the app's fake: the backend's ProService (packages/backend/src/cloud) registers, buys, asks the purchase's
 * state, signs in with the code from the dev outbox, redeems, and verifies the entitlement with the Worker's key.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ProService } from "../../../packages/backend/src/cloud/pro";
import { SecretAccess } from "../../../packages/backend/src/secret-access";
import { lastCode, startWorker, type Harness } from "./harness";

let h: Harness;
beforeAll(async () => (h = await startWorker()));
afterAll(() => h.dispose());

function app(email: string | null, o: { fetch?: typeof globalThis.fetch } = {}) {
  const who = { email };
  const settings = new Map<string, unknown>();
  const secrets = new Map<string, Uint8Array>();
  const store = {
    settings: {
      get: async <T,>(key: string, fallback: T) => (settings.has(key) ? (structuredClone(settings.get(key)) as T) : fallback),
      set: async (key: string, value: unknown) => void settings.set(key, structuredClone(value)),
    },
    secrets: {
      get: async (name: string) => secrets.get(name) ?? null,
      has: async (name: string) => secrets.has(name),
      put: async (name: string, blob: Uint8Array) => void secrets.set(name, blob),
      delete: async (name: string) => void secrets.delete(name),
    },
    owner: { get: async () => (who.email ? { email: who.email } : null) },
  };
  const cipher = { encrypt: async (s: string) => new TextEncoder().encode(s), decrypt: async (b: Uint8Array) => new TextDecoder().decode(b) };
  const opened: string[] = [];
  const pro = new ProService({
    store: store as never,
    secrets: new SecretAccess(cipher, store as never),
    // the Worker's real address, as the backend's policy fetch would reach it
    fetch: (input, init) => (o.fetch ?? globalThis.fetch)(input, init),
    now: () => Date.now(),
    cloudUrl: h.origin,
    entitlementKeys: [h.publicKey],
    opener: () => async (url) => void opened.push(url),
    emit: () => {},
    log: () => {},
  });
  return { pro, opened, who };
}
/** Creem completes the app's last checkout */
const pay = (opened: string[]) => h.creem.pay(opened.at(-1)!.split("/").pop()!);

describe("plan 298, plan 344: the app's client against the Worker", () => {
  it("install → checkout → paid → status → Pro with no code: Terno AI on, its welcome due once, the relay's credential", async () => {
    const { pro, opened } = app("ana@example.com");
    await pro.checkout();
    expect(opened).toHaveLength(1);
    expect((await pro.claimStatus()).purchase?.claim).toBe("pending");
    // Creem completes the checkout; the Worker reconciles it when asked, and the app starts Pro in the same turn
    pay(opened);
    await expect.poll(async () => (await pro.claimStatus()).plan.tier, { timeout: 15_000, interval: 1000 }).toBe("pro");
    const state = await pro.state();
    expect(state.plan).toMatchObject({ tier: "pro", renews: true });
    expect(state.purchase).toMatchObject({ claim: "none", account: "ana@example.com", signInAgain: false, aiConsent: true, welcome: expect.any(Number) });
    expect(pro.isPro()).toBe(true);
    expect((await pro.aiCredential()).token.length).toBeGreaterThan(31);
    // the welcome is acknowledged by what it showed, never by another
    const at = state.purchase!.welcome!;
    expect((await pro.welcomeSeen(at - 1)).purchase?.welcome).toBe(at);
    expect((await pro.welcomeSeen(at)).purchase?.welcome).toBeUndefined();
  });

  it("a purchase paid before there's an email account waits, and starts when one is connected", async () => {
    const { pro, opened, who } = app(null);
    await pro.checkout();
    pay(opened);
    await expect.poll(async () => (await pro.claimStatus()).purchase?.claim, { timeout: 15_000, interval: 1000 }).toBe("paid");
    expect(pro.isPro()).toBe(false);
    who.email = "later@example.com";
    await pro.ownerChanged();
    expect((await pro.state()).plan.tier).toBe("pro");
  });

  it("Codex critique #7: a start whose answer was lost is asked again, and gets the same account", async () => {
    let drop = 1;
    const lossy: typeof globalThis.fetch = async (input, init) => {
      const res = await globalThis.fetch(input, init);
      if (String(input).endsWith("/v1/claims/start") && drop-- > 0) throw new TypeError("the connection dropped");
      return res;
    };
    const { pro, opened } = app("lossy@example.com", { fetch: lossy });
    await pro.checkout();
    pay(opened);
    await expect.poll(async () => (await pro.claimStatus().catch(() => pro.state())).plan.tier, { timeout: 20_000, interval: 1000 }).toBe("pro");
    expect(drop).toBeLessThan(0);
    expect(await h.db.prepare("SELECT COUNT(*) AS n FROM accounts WHERE claimed_email = 'lossy@example.com'").first("n")).toBe(1);
  });

  it("restored on another Mac with a code: Pro on both Macs at once", async () => {
    const first = app("both@example.com");
    await first.pro.checkout();
    pay(first.opened);
    await expect.poll(async () => (await first.pro.claimStatus()).plan.tier, { timeout: 15_000, interval: 1000 }).toBe("pro");
    const second = app("both@example.com");
    expect(await second.pro.sendCode()).toEqual({ email: "both@example.com" });
    const restored = await second.pro.verifyCode(await lastCode(h, "both@example.com"));
    expect(restored.plan.tier).toBe("pro");
    // Terno AI on with Pro restored; no welcome (nothing was bought here)
    expect(restored.purchase).toMatchObject({ aiConsent: true });
    expect(restored.purchase?.welcome).toBeUndefined();
    // the owner (2026-12-06): the first Mac stays signed in and on Pro
    const after = await first.pro.refresh();
    expect(after.plan.tier).toBe("pro");
    expect(after.purchase?.signInAgain).toBe(false);
    expect((await first.pro.aiCredential()).token.length).toBeGreaterThan(31);
  });

  it("Terno AI turned off stays off when Pro is restored", async () => {
    const first = app("off@example.com");
    await first.pro.checkout();
    pay(first.opened);
    await expect.poll(async () => (await first.pro.claimStatus()).plan.tier, { timeout: 15_000, interval: 1000 }).toBe("pro");
    expect((await first.pro.consentAi(false)).purchase?.aiConsent).toBe(false);
    // the first Mac proves its address itself (a code): its own choice holds
    await first.pro.sendCode();
    const again = await first.pro.verifyCode(await lastCode(h, "off@example.com"));
    expect(again.plan.tier).toBe("pro");
    expect(again.purchase?.aiConsent).toBe(false);
  });

  it("Codex code review #4: a signed-in redemption whose answer was lost is asked again, and ends with Terno AI on and its welcome", async () => {
    let drop = 1;
    const lossy: typeof globalThis.fetch = async (input, init) => {
      const res = await globalThis.fetch(input, init);
      if (String(input).endsWith("/v1/claims/redeem") && drop-- > 0) throw new TypeError("the connection dropped");
      return res;
    };
    const { pro, opened } = app("signed-344@example.com", { fetch: lossy });
    // signed in first (an account with no Pro yet), then bought
    await pro.sendCode();
    await pro.verifyCode(await lastCode(h, "signed-344@example.com")).catch(() => null);
    await pro.checkout();
    pay(opened);
    await expect.poll(async () => (await pro.claimStatus().catch(() => pro.state())).plan.tier, { timeout: 20_000, interval: 1000 }).toBe("pro");
    expect(drop).toBeLessThan(0);
    expect((await pro.state()).purchase).toMatchObject({ aiConsent: true, welcome: expect.any(Number) });
  });

  it("Codex code review #7: a purchase the server won't start just now says why, with the paid state shown", async () => {
    const { pro, opened } = app("notpro-344@example.com");
    await pro.checkout();
    const sub = pay(opened);
    await h.db.prepare("UPDATE claims SET checked_at = NULL").run();
    // Creem shows no Pro on it any more, read before the start
    h.creem.update(sub.id, { status: "canceled", current_period_end_date: new Date(Date.now() - 86_400_000).toISOString() } as never);
    await h.db.prepare("UPDATE subscriptions SET eligible_until = 0 WHERE id = ?").bind(sub.id).run();
    await h.db.prepare("UPDATE claims SET status = 'paid', subscription_id = ? WHERE checkout_id = ?").bind(sub.id, opened.at(-1)!.split("/").pop()).run();
    const error = await pro.claimStatus().then(() => null, (e: { message: string; details?: { state?: { purchase?: { claim: string } } } }) => e);
    expect(error?.message).toContain("doesn’t show as Pro just yet");
    expect(error?.details?.state?.purchase?.claim).toBe("paid");
  });
});
