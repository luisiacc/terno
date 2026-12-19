// @vitest-environment jsdom
/** Plan 307: Pro bought monthly or yearly, one choice where it's bought; the guarantee said beside it. */
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { OfferTier } from "@terno/core";
import { describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
const call = vi.fn(async (..._args: unknown[]) => ({}));
vi.mock("~/rpc/connection", () => ({ client: { call, on: () => () => {}, connectionVersion: 1 } }));

const { ProBuy } = await import("./first-run-pro");
const { pricesOf } = await import("./pro-plan-choice");
const { useApp } = await import("~/state/app");
// the plans as the backend answers them: the same as shown
call.mockImplementation(async (method: unknown) => (method === "plan.catalog" ? useApp.getState().plan : {}));

const MONTHLY = { amount: 11.99, currency: "USD" };
const YEARLY = { amount: 94.99, currency: "USD" };
const tier = (prices: { monthly: typeof MONTHLY | null; yearly: typeof YEARLY | null }) => ({ id: "pro", rank: 10, name: null, tagline: null, benefits: null, ...prices });

async function mounted(prices: { monthly: typeof MONTHLY | null; yearly: typeof YEARLY | null }, more: OfferTier[] = []) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const onBuy = vi.fn(async () => null);
  await act(async () => {
    useApp.setState({ plan: { plan: { tier: "free" }, offer: { available: true, tiers: [tier(prices), ...more], revision: 1 } } });
    root.render(<ProBuy onBuy={onBuy} />);
  });
  const q = (id: string) => host.querySelector<HTMLElement>(`[data-testid=${id}]`);
  return { host, root, onBuy, q };
}

describe("plan 307: setup's Get Pro", () => {
  it("monthly first; yearly changes the button, says a month of it, and is what's bought; the guarantee is beside it", async () => {
    const { root, onBuy, q, host } = await mounted({ monthly: MONTHLY, yearly: YEARLY });
    expect(q("first-run-get-pro")!.textContent).toBe("Get Pro · $11.99 a month");
    expect(q("pro-interval-year")!.textContent).toBe("YearlySave $48.89");
    // monthly keeps the line's room, unseen: choosing yearly moves nothing
    expect(q("first-run-pro-per-month")!.classList.contains("invisible")).toBe(true);
    expect(host.textContent).toContain("Full refund on request within 14 days · Cancel anytime");
    expect(q("first-run-pro-checkout")!.textContent).toBe("You pay in your browser · What the AI reads, and who runs it");
    await act(async () => q("pro-interval-year")!.click());
    expect(q("first-run-get-pro")!.textContent).toBe("Get Pro · $94.99 a year");
    expect(q("first-run-pro-per-month")!.textContent).toBe("$7.92 a month, billed yearly");
    expect(q("first-run-pro-per-month")!.classList.contains("invisible")).toBe(false);
    await act(async () => q("first-run-get-pro")!.click());
    expect(onBuy).toHaveBeenCalledWith("year", "pro", 1, { amount: 94.99, currency: "USD" });
    await act(async () => q("pro-interval-month")!.click());
    await act(async () => q("first-run-get-pro")!.click());
    expect(onBuy).toHaveBeenLastCalledWith("month", "pro", 1, { amount: 11.99, currency: "USD" });
    await act(async () => root.unmount());
  });

  it("where only monthly is sold, there's no choice to make", async () => {
    const { root, q } = await mounted({ monthly: MONTHLY, yearly: null });
    expect(q("pro-interval")).toBeNull();
    expect(q("first-run-get-pro")!.textContent).toBe("Get Pro · $11.99 a month");
    await act(async () => root.unmount());
  });

  it("plan 308: one plan sold draws no plan choice; two do, and the one chosen names the button, its prices and what's bought", async () => {
    const one = await mounted({ monthly: MONTHLY, yearly: YEARLY });
    expect(one.q("pro-tier")).toBeNull();
    await act(async () => one.root.unmount());
    const plus = { id: "pro_plus", rank: 20, name: "Pro+", tagline: "For heavy use", benefits: null, monthly: { amount: 30, currency: "USD" }, yearly: null };
    const { root, q, onBuy } = await mounted({ monthly: MONTHLY, yearly: YEARLY }, [plus]);
    expect(q("pro-tier")!.textContent).toBe("ProTerno AI, nothing to set upPro+For heavy use");
    await act(async () => q("pro-interval-year")!.click());
    await act(async () => q("pro-tier-pro_plus")!.click());
    // Pro+ is sold monthly only: no interval choice, and the year chosen for Pro falls back to its month
    expect(q("pro-interval")).toBeNull();
    expect(q("first-run-get-pro")!.textContent).toBe("Get Pro+ · $30 a month");
    await act(async () => q("first-run-get-pro")!.click());
    expect(onBuy).toHaveBeenLastCalledWith("month", "pro_plus", 1, { amount: 30, currency: "USD" });
    await act(async () => root.unmount());
  });

  it("plan 308: the step asks for Terno's plans as it opens", async () => {
    const { root } = await mounted({ monthly: MONTHLY, yearly: null });
    expect(call).toHaveBeenCalledWith("plan.catalog", {});
    await act(async () => root.unmount());
  });
});

describe("Yearly's saving, said in money (plan 297)", () => {
  const of = (monthly: { amount: number; currency: string } | null, yearly: { amount: number; currency: string } | null) => pricesOf(tier({ monthly, yearly }) as OfferTier).save;
  it("twelve months less a year, to the cent; nothing when a year isn't cheaper, when either is missing, or in two currencies", () => {
    expect(of(MONTHLY, YEARLY)).toBe(48.89);
    expect(of({ amount: 9.99, currency: "EUR" }, { amount: 99.5, currency: "EUR" })).toBe(20.38);
    expect(of(MONTHLY, { amount: 180, currency: "USD" })).toBe(0);
    expect(of(MONTHLY, { amount: 200, currency: "USD" })).toBe(0);
    expect(of(MONTHLY, { amount: 144, currency: "EUR" })).toBe(0);
    expect(of(null, YEARLY)).toBe(0);
  });
});
