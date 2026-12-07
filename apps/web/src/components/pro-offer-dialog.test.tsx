// @vitest-environment jsdom
/** Plan 348: Pro's offer dialog: when it closes by itself, and when it must stay to say why. */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// narrow: no preview, which this doesn't test
vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
const call = vi.fn(async (..._args: unknown[]): Promise<unknown> => ({}));
vi.mock("~/rpc/connection", () => ({ client: { call, on: () => () => {}, connectionVersion: 1 } }));

const { ProOfferDialog } = await import("./pro-offer-dialog");
const { useApp, getApp } = await import("~/state/app");

const PRO = { id: "pro", rank: 10, name: null, tagline: null, benefits: null, monthly: { amount: 15, currency: "USD" }, yearly: null };
const NONE: { claim: "none" | "pending" | "paid"; account: string | null; signInAgain: boolean; aiConsent: boolean } = { claim: "none", account: null, signInAgain: false, aiConsent: false };
const OFFER = { plan: { tier: "free" as const }, offer: { available: true, tiers: [PRO], revision: 1 }, purchase: NONE };
const host = document.createElement("div");
document.body.append(host);
const root = createRoot(host);
const q = (id: string) => document.querySelector<HTMLElement>(`[data-testid=${id}]`);

async function open() {
  await act(async () => {
    useApp.setState({ plan: OFFER, dialog: "proOffer", settings: getApp().settings ?? ({ design: "lumen", designFonts: {}, theme: "system", lightTheme: null, darkTheme: null, customThemes: [] } as never) });
    root.render(<ProOfferDialog />);
  });
}
const purchase = (p: Partial<typeof NONE>) => act(async () => useApp.setState({ plan: { ...OFFER, purchase: { ...NONE, ...p } } }));

// the plans as the backend answers them: the ones shown
const plans = async (method: unknown) => (method === "plan.catalog" ? getApp().plan : {});
beforeEach(() => {
  call.mockReset();
  call.mockImplementation(plans);
});

describe("ProOfferDialog", () => {
  it("closes when a purchase starts elsewhere, or a sign-in is asked again (the Codex code review #3)", async () => {
    await open();
    await purchase({ claim: "pending" });
    expect(getApp().dialog).toBeNull();
    await open();
    await purchase({ signInAgain: true });
    expect(getApp().dialog).toBeNull();
  });

  it("its own checkout's pending isn't a close: a browser that fails to open says why beside Get Pro (Codex #1)", async () => {
    await open();
    // the backend publishes the claim, then the browser fails to open
    call.mockImplementation(async (method) => {
      if (method !== "plan.checkout") return plans(method);
      useApp.setState({ plan: { ...OFFER, purchase: { ...NONE, claim: "pending" } } });
      throw new Error("Terno couldn’t open the checkout in your browser. Try again.");
    });
    await act(async () => q("first-run-get-pro")!.click());
    expect(getApp().dialog).toBe("proOffer");
    expect(q("first-run-pro-error")!.textContent).toBe("Terno couldn’t open the checkout in your browser. Try again.");
  });

  it("a late answer closes only its own opening, never one opened since (Codex #2)", async () => {
    await open();
    let answer!: () => void;
    call.mockImplementation(async (method) => (method === "plan.checkout" ? new Promise((r) => (answer = () => r({}))) : plans(method)));
    await act(async () => q("first-run-get-pro")!.click());
    // closed by hand meanwhile, and opened again
    await act(async () => root.render(<></>));
    await open();
    await act(async () => answer());
    expect(getApp().dialog).toBe("proOffer");
  });
});
