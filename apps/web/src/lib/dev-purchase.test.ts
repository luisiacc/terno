// @vitest-environment jsdom
/** Plan 345: Dev Stuff → Simulate a Pro Purchase, in the window: My Account, Get Pro clicked, paid a few seconds later. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlanState } from "@terno/core";

const calls: { method: string; params: unknown }[] = [];
let standIn = true;
let paid: PlanState | Error = new Error("unset");
vi.mock("~/rpc/connection", () => ({
  client: {
    call: async (method: string, params: unknown) => {
      calls.push({ method, params });
      if (method === "dev.standIn") return { on: standIn };
      if (method === "settings.update") return { devAi: false };
      if (method === "dev.simulatePayment") {
        if (paid instanceof Error) throw paid;
        return paid;
      }
      return {};
    },
    on: () => () => {},
  },
}));
const snacks: string[] = [];
vi.mock("~/lib/snack", () => ({ snack: (message: string) => (snacks.push(message), "id"), withdrawSnack: () => {} }));
vi.mock("~/lib/appearance", () => ({ reconcileSettings: (s: unknown) => s }));
vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));

const { simulatePurchase, PAY_AFTER_MS } = await import("./dev-purchase");
const { getApp, setApp } = await import("~/state/app");

const free: PlanState = { plan: { tier: "free" }, offer: { available: true, tiers: [], revision: null }, purchase: { claim: "none", account: null, signInAgain: false, aiConsent: false } };
const pending: PlanState = { ...free, purchase: { ...free.purchase!, claim: "pending" } };
const pro: PlanState = { ...free, plan: { tier: "pro", renews: true, periodEnd: null, tierId: "pro", name: null, interval: "month" }, purchase: { claim: "none", account: "dev@example.com", signInAgain: false, aiConsent: true, welcome: 1 } };

/** My Account's Get Pro, as Settings would draw it: its click makes the checkout (the purchase pending) */
function getProButton(onClick: () => void = () => setApp({ plan: pending })) {
  const button = document.createElement("button");
  button.dataset.testid = "plan-get-pro";
  button.addEventListener("click", onClick);
  document.body.append(button);
  return button;
}

beforeEach(() => {
  vi.useFakeTimers();
  calls.length = 0;
  snacks.length = 0;
  standIn = true;
  paid = pro;
  setApp({ plan: free, dialog: null, devAi: null, settings: null as never });
});
afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = "";
});

describe("plan 345: a simulated Pro purchase", () => {
  it("opens My Account, clicks Get Pro, and only after a few seconds pays: Pro, with its welcome", async () => {
    let clicked = 0;
    const done = simulatePurchase();
    await vi.advanceTimersByTimeAsync(0);
    expect(getApp()).toMatchObject({ dialog: "settings", settingsTab: "account" });
    getProButton(() => (clicked++, setApp({ plan: pending })));
    await vi.advanceTimersByTimeAsync(100);
    expect(clicked).toBe(1);
    await vi.advanceTimersByTimeAsync(PAY_AFTER_MS - 200);
    expect(calls.map((c) => c.method)).not.toContain("dev.simulatePayment");
    await vi.advanceTimersByTimeAsync(300);
    await done;
    expect(calls.map((c) => c.method)).toContain("dev.simulatePayment");
    expect(getApp().plan.plan.tier).toBe("pro");
    expect(snacks).toEqual([]);
  });

  it("a checkout already open (Get Pro from Ask's offer, plan 432) is paid as it is: no Get Pro to wait for (the Codex code review)", async () => {
    setApp({ plan: pending });
    const done = simulatePurchase();
    await vi.advanceTimersByTimeAsync(PAY_AFTER_MS + 100);
    await done;
    expect(calls.map((c) => c.method)).toContain("dev.simulatePayment");
    expect(getApp().plan.plan.tier).toBe("pro");
    expect(snacks).toEqual([]);
  });

  it("turns Dev mode's own Pro AI off first (it hides Get Pro)", async () => {
    setApp({ devAi: { anthropic: true, openai: true, jev: false }, settings: { devAi: true } as never });
    getProButton();
    const done = simulatePurchase();
    await vi.advanceTimersByTimeAsync(PAY_AFTER_MS + 500);
    await done;
    expect(calls.find((c) => c.method === "settings.update")?.params).toEqual({ devAi: false });
  });

  it("says why it can't: no local Pro server, Pro already on, no Get Pro, the payment refused; and runs once at a time", async () => {
    standIn = false;
    await simulatePurchase();
    expect(snacks.at(-1)).toContain("no local Pro server");
    standIn = true;
    setApp({ plan: pro });
    await simulatePurchase();
    expect(snacks.at(-1)).toContain("already on");
    setApp({ plan: free });
    const none = simulatePurchase();
    await vi.advanceTimersByTimeAsync(5100);
    await none;
    expect(snacks.at(-1)).toContain("isn’t offered here");
    paid = new Error("There’s no checkout open to pay.");
    getProButton();
    const first = simulatePurchase();
    const second = simulatePurchase();
    await vi.advanceTimersByTimeAsync(PAY_AFTER_MS + 500);
    await Promise.all([first, second]);
    expect(calls.filter((c) => c.method === "dev.simulatePayment")).toHaveLength(1);
    expect(snacks.at(-1)).toContain("no checkout open");
  });
});
