// @vitest-environment jsdom
/** Plan 297: the sidebar's Pro box: shown only where the offer applies, gone for good once dismissed, in every window. */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
const call = vi.fn(async () => ({ ok: true }));
vi.mock("~/rpc/connection", () => ({ client: { call, on: () => () => {}, connectionVersion: 1 } }));
const openSettings = vi.fn();
vi.mock("~/lib/settings-place", async (orig) => ({ ...(await orig<object>()), openSettings }));

const { ProOfferCard } = await import("./pro-offer-card");
const { PRO_BOX_KEY, useProBox } = await import("~/lib/pro-offer");
const { useApp } = await import("~/state/app");

const host = document.createElement("div");
document.body.append(host);
const rules = document.createElement("button");
rules.dataset.testid = "open-filters";
document.body.append(rules);
const root = createRoot(host);
const card = () => host.querySelector<HTMLElement>("[data-testid=pro-offer]");
const OWNER = { email: "ana@example.com" } as never;
const OFFER = { plan: { tier: "free" as const }, offer: { available: true, monthly: { amount: 15, currency: "USD" }, yearly: null } };

async function show(state: Record<string, unknown> = {}) {
  await act(async () => {
    useApp.setState({ plan: OFFER, owner: OWNER, demo: false, devAi: null, settings: { devAi: false } as never, ...state });
    root.render(<ProOfferCard />);
  });
}

beforeEach(() => {
  localStorage.clear();
  useProBox.setState({ dismissed: false });
  call.mockClear();
});

describe("ProOfferCard", () => {
  it("asks the question and offers Pro at its price, opening the checkout on a click", async () => {
    await show();
    expect(card()!.textContent).toContain("Who’s still waiting on you?");
    const get = host.querySelector<HTMLButtonElement>("[data-testid=pro-offer-get]")!;
    expect(get.textContent).toContain("Get Pro · $15 a month");
    await act(async () => get.click());
    expect(call).toHaveBeenCalledWith("plan.checkout", {});
  });

  it("plan 307 (Codex review #1): a checkout for another interval asked while one opens waits for it, then opens its own", async () => {
    const { checkout } = await import("~/lib/pro-offer");
    let release!: () => void;
    call.mockImplementationOnce(() => new Promise((r) => (release = () => r({ ok: true }))));
    const yearly = checkout("year");
    const monthly = checkout("month");
    await act(async () => {});
    expect(call.mock.calls).toEqual([["plan.checkout", { interval: "year" }]]);
    release();
    await act(async () => {
      await yearly;
      await monthly;
    });
    expect(call.mock.calls).toEqual([
      ["plan.checkout", { interval: "year" }],
      ["plan.checkout", { interval: "month" }],
    ]);
  });

  it("plan 307: with a yearly price too, it says the lowest a month and opens My Account, where the two are chosen", async () => {
    openSettings.mockClear();
    await show({ plan: { ...OFFER, offer: { ...OFFER.offer, yearly: { amount: 144, currency: "USD" } } } });
    const get = host.querySelector<HTMLButtonElement>("[data-testid=pro-offer-get]")!;
    expect(get.textContent).toContain("Get Pro · from $12 a month");
    await act(async () => get.click());
    expect(openSettings).toHaveBeenCalledWith("account");
    expect(call).not.toHaveBeenCalledWith("plan.checkout", expect.anything());
  });

  it("isn't there with no offer, on Pro, under Dev mode's Pro AI or in a demo", async () => {
    for (const state of [
      { plan: { ...OFFER, offer: { available: false, monthly: null, yearly: null } } },
      { plan: { ...OFFER, plan: { tier: "pro", renews: true, periodEnd: null } } },
      { devAi: { anthropic: true, openai: false, jev: false }, settings: { devAi: true } },
      { demo: true },
    ]) {
      await show(state);
      expect(card(), JSON.stringify(state)).toBeNull();
    }
  });

  it("dismissed, it goes at once and stays gone; focus that was in it moves to Rules", async () => {
    await show();
    const close = host.querySelector<HTMLButtonElement>("[data-testid=pro-offer-dismiss]")!;
    close.focus();
    await act(async () => close.click());
    expect(card()).toBeNull();
    expect(localStorage.getItem(PRO_BOX_KEY)).toBe("dismissed");
    expect(document.activeElement).toBe(rules);
  });

  it("another window's dismissal reaches this one", async () => {
    await show();
    await act(async () => {
      localStorage.setItem(PRO_BOX_KEY, "dismissed");
      window.dispatchEvent(new StorageEvent("storage", { key: PRO_BOX_KEY }));
    });
    expect(card()).toBeNull();
  });
});
