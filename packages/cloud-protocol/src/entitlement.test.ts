import { describe, expect, it } from "vitest";
import { CLOCK_SKEW_MS, newSigningKey, signEntitlement, verifyEntitlement, type EntitlementPayload } from "./entitlement";

const NOW = Date.UTC(2026, 10, 28, 12);
const DAY = 86_400_000;
const payload = (over: Partial<EntitlementPayload> = {}): EntitlementPayload => ({ v: 1, keyId: "dev-1", accountId: "acct_12345678", plan: "pro", status: "active", periodEnd: NOW + 30 * DAY, graceUntil: NOW + 44 * DAY, renews: true, issuedAt: NOW, ...over });

describe("plan 298: the entitlement token", () => {
  it("round-trips, and refuses a tampered token, an unknown or wrong key, one from the future and one past its grace", async () => {
    const a = await newSigningKey();
    const b = await newSigningKey();
    const keys = [{ keyId: "dev-1", publicKey: a.publicKey }];
    const token = await signEntitlement(payload(), a.privateKey);
    expect(await verifyEntitlement(token, keys, NOW)).toEqual({ ok: true, payload: payload() });

    const [body, sig] = token.split(".") as [string, string];
    const forged = Buffer.from(JSON.stringify({ ...payload(), periodEnd: NOW + 900 * DAY, graceUntil: NOW + 999 * DAY })).toString("base64url");
    expect(await verifyEntitlement(`${forged}.${sig}`, keys, NOW)).toEqual({ ok: false, reason: "badSignature" });
    expect(await verifyEntitlement(`${body}.${sig}`, [{ keyId: "dev-1", publicKey: b.publicKey }], NOW)).toEqual({ ok: false, reason: "badSignature" });
    expect(await verifyEntitlement(token, [{ keyId: "other", publicKey: a.publicKey }], NOW)).toEqual({ ok: false, reason: "unknownKey" });
    expect(await verifyEntitlement("nope", keys, NOW)).toEqual({ ok: false, reason: "malformed" });
    expect(await verifyEntitlement(await signEntitlement(payload({ issuedAt: NOW + CLOCK_SKEW_MS + 1 }), a.privateKey), keys, NOW)).toEqual({ ok: false, reason: "fromTheFuture" });
    expect(await verifyEntitlement(token, keys, NOW + 44 * DAY)).toEqual({ ok: false, reason: "expired" });
  });
});
