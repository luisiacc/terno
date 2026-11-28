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

function app(email: string) {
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
    owner: { get: async () => ({ email }) },
  };
  const cipher = { encrypt: async (s: string) => new TextEncoder().encode(s), decrypt: async (b: Uint8Array) => new TextDecoder().decode(b) };
  const opened: string[] = [];
  const pro = new ProService({
    store: store as never,
    secrets: new SecretAccess(cipher, store as never),
    // the Worker's real address, as the backend's policy fetch would reach it
    fetch: (input, init) => globalThis.fetch(input, init),
    now: () => Date.now(),
    cloudUrl: h.origin,
    entitlementKeys: [h.publicKey],
    opener: () => async (url) => void opened.push(url),
    emit: () => {},
    log: () => {},
  });
  return { pro, opened };
}

describe("plan 298: the app's client against the Worker", () => {
  it("install → checkout → paid → status → code → redeem → a verified entitlement: Pro", async () => {
    const { pro, opened } = app("ana@example.com");
    await pro.checkout();
    expect(opened).toHaveLength(1);
    expect((await pro.claimStatus()).purchase?.claim).toBe("pending");
    // Creem completes the checkout; the Worker reconciles it when asked
    h.creem.pay(opened[0]!.split("/").pop()!);
    await expect.poll(async () => (await pro.claimStatus()).purchase?.claim, { timeout: 15_000, interval: 1000 }).toBe("paid");
    expect(await pro.sendCode()).toEqual({ email: "ana@example.com" });
    const state = await pro.verifyCode(await lastCode(h, "ana@example.com"));
    expect(state.plan).toMatchObject({ tier: "pro", renews: true });
    expect(state.purchase).toMatchObject({ claim: "none", account: "ana@example.com", signInAgain: false });
    expect(pro.isPro()).toBe(true);
    // Terno AI after the yes, with the relay's own credential
    await pro.consentAi(true);
    expect((await pro.aiCredential()).token.length).toBeGreaterThan(31);
  });
});
