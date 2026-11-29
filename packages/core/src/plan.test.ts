import { describe, expect, it } from "vitest";
import { BUILT_IN_PRO, checkoutUrlAllowed, FREE_PLAN, proOfferEligible, type PlanState } from "./plan";

const OFFERED: PlanState = { plan: { tier: "free" }, offer: { available: true, tiers: [BUILT_IN_PRO], revision: null } };
const base = { state: OFFERED, simulated: false, demo: false };

describe("plan 297", () => {
  it("allows checkout only over HTTPS on Terno's site or the merchant of record, or loopback", () => {
    for (const ok of ["https://terno.app/pro", "https://pay.terno.app/x", "https://checkout.creem.io/p/1", "http://127.0.0.1:4100/checkout", "http://localhost:9/x"]) expect(checkoutUrlAllowed(ok), ok).toBe(true);
    for (const no of ["http://terno.app/pro", "https://terno.app.evil.com/", "https://evilcreem.io/", "https://user:pw@terno.app/", "javascript:alert(1)", "file:///etc/passwd", "not a url", ""]) expect(checkoutUrlAllowed(no), no).toBe(false);
  });

  it("offers Pro only on Free, with an offer, outside a demo and Dev mode's Pro AI (no Terno account needed: the setup offers it first)", () => {
    expect(proOfferEligible(base)).toBe(true);
    expect(proOfferEligible({ ...base, state: FREE_PLAN })).toBe(false);
    expect(proOfferEligible({ ...base, state: { ...OFFERED, plan: { tier: "pro", renews: true, periodEnd: null, tierId: "pro", name: null, interval: null } } })).toBe(false);
    expect(proOfferEligible({ ...base, simulated: true })).toBe(false);
    // plan 308: a catalog that sells nothing (every tier taken off sale) offers nothing
    expect(proOfferEligible({ ...base, state: { ...OFFERED, offer: { available: true, tiers: [], revision: 3 } } })).toBe(false);
    expect(proOfferEligible({ ...base, demo: true })).toBe(false);
  });

  it("plan 298: a paid purchase isn't offered again (it's confirmed instead); a pending one may reopen its checkout", () => {
    const purchase = (claim: "none" | "pending" | "paid") => ({ ...base, state: { ...OFFERED, purchase: { claim, account: null, signInAgain: false, aiConsent: false } } });
    expect(proOfferEligible(purchase("paid"))).toBe(false);
    expect(proOfferEligible(purchase("pending"))).toBe(true);
    expect(proOfferEligible(purchase("none"))).toBe(true);
  });
});
