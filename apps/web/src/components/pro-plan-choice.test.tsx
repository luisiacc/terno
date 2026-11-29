// @vitest-environment jsdom
/** Plan 307: Pro bought monthly or yearly, one choice where it's bought; the guarantee said beside it. */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
vi.mock("~/rpc/connection", () => ({ client: { call: async () => ({}), on: () => () => {}, connectionVersion: 1 } }));

const { ProBuy } = await import("./first-run-pro");
const { useApp } = await import("~/state/app");

const MONTHLY = { amount: 15, currency: "USD" };
const YEARLY = { amount: 144, currency: "USD" };

async function mounted(offer: { monthly: typeof MONTHLY | null; yearly: typeof YEARLY | null }) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const onBuy = vi.fn(async () => null);
  await act(async () => {
    useApp.setState({ plan: { plan: { tier: "free" }, offer: { available: true, ...offer } } });
    root.render(<ProBuy onBuy={onBuy} />);
  });
  const q = (id: string) => host.querySelector<HTMLElement>(`[data-testid=${id}]`);
  return { host, root, onBuy, q };
}

describe("plan 307: setup's Get Pro", () => {
  it("monthly first; yearly changes the button, says a month of it, and is what's bought; the guarantee is beside it", async () => {
    const { root, onBuy, q, host } = await mounted({ monthly: MONTHLY, yearly: YEARLY });
    expect(q("first-run-get-pro")!.textContent).toBe("Get Pro · $15 a month");
    expect(q("pro-interval-year")!.textContent).toBe("YearlySave 20%");
    expect(q("first-run-pro-per-month")).toBeNull();
    expect(host.textContent).toContain("14-day money-back guarantee · Cancel anytime · Secure checkout in your browser");
    await act(async () => q("pro-interval-year")!.click());
    expect(q("first-run-get-pro")!.textContent).toBe("Get Pro · $144 a year");
    expect(q("first-run-pro-per-month")!.textContent).toBe("$12 a month, billed yearly");
    await act(async () => q("first-run-get-pro")!.click());
    expect(onBuy).toHaveBeenCalledWith("year");
    await act(async () => q("pro-interval-month")!.click());
    await act(async () => q("first-run-get-pro")!.click());
    expect(onBuy).toHaveBeenLastCalledWith("month");
    await act(async () => root.unmount());
  });

  it("where only monthly is sold, there's no choice to make", async () => {
    const { root, q } = await mounted({ monthly: MONTHLY, yearly: null });
    expect(q("pro-interval")).toBeNull();
    expect(q("first-run-get-pro")!.textContent).toBe("Get Pro · $15 a month");
    await act(async () => root.unmount());
  });
});
