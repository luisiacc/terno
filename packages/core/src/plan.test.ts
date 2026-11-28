import { describe, expect, it } from "vitest";
import { checkoutUrlAllowed, FREE_PLAN, proOfferEligible, PRO_MONTHLY, type PlanState } from "./plan";

const OFFERED: PlanState = { plan: { tier: "free" }, offer: { available: true, monthly: PRO_MONTHLY } };
const base = { state: OFFERED, simulated: false, demo: false, hasOwner: true };

describe("plan 297", () => {
  it("allows checkout only over HTTPS on Terno's site or the merchant of record, or loopback", () => {
    for (const ok of ["https://terno.app/pro", "https://pay.terno.app/x", "https://checkout.creem.io/p/1", "http://127.0.0.1:4100/checkout", "http://localhost:9/x"]) expect(checkoutUrlAllowed(ok), ok).toBe(true);
    for (const no of ["http://terno.app/pro", "https://terno.app.evil.com/", "https://evilcreem.io/", "https://user:pw@terno.app/", "javascript:alert(1)", "file:///etc/passwd", "not a url", ""]) expect(checkoutUrlAllowed(no), no).toBe(false);
  });

  it("offers Pro only on Free, with an offer, an owner, outside a demo and Dev mode's Pro AI", () => {
    expect(proOfferEligible(base)).toBe(true);
    expect(proOfferEligible({ ...base, state: FREE_PLAN })).toBe(false);
    expect(proOfferEligible({ ...base, state: { ...OFFERED, plan: { tier: "pro", renews: true, periodEnd: null } } })).toBe(false);
    expect(proOfferEligible({ ...base, simulated: true })).toBe(false);
    expect(proOfferEligible({ ...base, demo: true })).toBe(false);
    expect(proOfferEligible({ ...base, hasOwner: false })).toBe(false);
  });
});
