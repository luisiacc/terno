// @vitest-environment jsdom
/** Plan 298: the "Pro is paid for" note leads to the confirmation, and goes once there's nothing left to confirm. */
import { describe, expect, it, vi } from "vitest";

vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
vi.mock("~/rpc/connection", () => ({ client: { call: async () => ({}), on: () => () => {}, connectionVersion: 1 } }));

const { applyPlan } = await import("./pro-account");
const { useSetup } = await import("./first-run");
const { useSnack } = await import("./snack");

const purchase = (claim: "none" | "pending" | "paid") => ({ claim, account: null, signInAgain: false, aiConsent: false });
const offer = { available: true, tiers: [], revision: null };

describe("the paid note", () => {
  it("shows when a purchase is paid, and goes once Pro is confirmed", () => {
    applyPlan({ plan: { tier: "free" }, offer, purchase: purchase("pending") });
    applyPlan({ plan: { tier: "free" }, offer, purchase: purchase("paid") });
    expect(useSnack.getState().current?.id).toBe("pro-paid");
    applyPlan({ plan: { tier: "pro", renews: true, periodEnd: null, tierId: "pro", name: null, interval: "month" }, offer, purchase: purchase("none") });
    expect(useSnack.getState().current).toBeNull();
  });

  it("plan 498: paid while the setup is up, which says it itself; left without an account, the note does", () => {
    useSetup.setState({ open: true });
    applyPlan({ plan: { tier: "free" }, offer, purchase: purchase("pending") });
    applyPlan({ plan: { tier: "free" }, offer, purchase: purchase("paid") });
    expect(useSnack.getState().current).toBeNull();
    useSetup.setState({ open: false });
    expect(useSnack.getState().current?.id).toBe("pro-paid");
    applyPlan({ plan: { tier: "free" }, offer, purchase: purchase("none") });
    expect(useSnack.getState().current).toBeNull();
  });
});
