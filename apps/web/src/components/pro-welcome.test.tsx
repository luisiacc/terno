// @vitest-environment jsdom
/** Plan 344: the welcome after buying Pro: once, in the window in front, after the setup, over Settings. */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlanState } from "@terno/core";

const calls: { method: string; params: unknown }[] = [];
let answer: (method: string, params: unknown) => Promise<unknown> = async () => ({});
vi.mock("~/rpc/connection", () => ({
  client: {
    call: (method: string, params: unknown) => (calls.push({ method, params }), answer(method, params)),
    on: () => () => {},
  },
}));
let offered = false;
vi.mock("~/lib/ai", async (real) => ({ ...(await real<typeof import("~/lib/ai")>()), todayOffered: () => offered }));
vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));

const { ProWelcome } = await import("./pro-welcome");
const { getApp, setApp } = await import("~/state/app");

const pro = (welcome?: number): PlanState => ({
  plan: { tier: "pro", renews: true, periodEnd: null, tierId: "pro", name: null, interval: "month" },
  offer: { available: true, tiers: [], revision: null },
  purchase: { claim: "none", account: "ana@example.com", signInAgain: false, aiConsent: true, ...(welcome ? { welcome } : {}) },
});
let front = true;
const shown = () => document.querySelector('[data-testid="pro-welcome"]');

async function mount(held = false) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<ProWelcome held={held} />));
  return { root, rerender: (h: boolean) => act(async () => root.render(<ProWelcome held={h} />)) };
}

beforeEach(() => {
  calls.length = 0;
  answer = async () => ({});
  front = true;
  offered = false;
  vi.spyOn(document, "hasFocus").mockImplementation(() => front);
  setApp({ ready: true, dialog: null, menuOpen: false, plan: pro(1000) });
});
afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("plan 344: Pro's welcome", () => {
  it("says the purchase worked, that Terno AI is on, and what Pro does in plain words; closing acknowledges that one welcome", async () => {
    const { root } = await mount();
    expect(shown()).not.toBeNull();
    const text = shown()!.textContent!;
    expect(text).toContain("You’re on Terno Pro");
    expect(text).toContain("Terno AI is on");
    expect(document.querySelectorAll('[data-testid="pro-welcome-list"] li')).toHaveLength(6);
    expect(text).toContain("Know who’s waiting for your reply");
    // what's sent, and how to turn it off
    expect(text).toContain("Terno’s relay");
    answer = async () => pro();
    await act(async () => (document.querySelector('[data-testid="pro-welcome-start"]') as HTMLButtonElement).click());
    expect(calls).toEqual([{ method: "plan.welcomeSeen", params: { at: 1000 } }]);
    expect(shown()).toBeNull();
    // the backend's answer clears it everywhere
    expect(getApp().plan.purchase?.welcome).toBeUndefined();
    await act(async () => root.unmount());
  });

  it("plan 501: bought in setup, after trying “What matters”: closing it opens there; otherwise it stays where it is", async () => {
    const start = async () => act(async () => (document.querySelector('[data-testid="pro-welcome-start"]') as HTMLButtonElement).click());
    const on = { ai: { provider: "terno" }, features: {} };
    setApp({ settings: { ...on, firstScreen: "inbox" } as never, today: false });
    offered = true;
    answer = () => new Promise(() => {});
    const { root } = await mount();
    await start();
    expect(getApp().today).toBe(false);
    await act(async () => setApp({ settings: { ...on, firstScreen: "whatMatters" } as never, plan: pro(2000) }));
    await start();
    expect(getApp().today).toBe(true);
    await act(async () => root.unmount());
  });

  it("never opens again for a welcome closed here while its acknowledgement is on its way; a newer purchase's does", async () => {
    answer = () => new Promise(() => {});
    const { root } = await mount();
    await act(async () => (document.querySelector('[data-testid="pro-welcome-start"]') as HTMLButtonElement).click());
    await act(async () => setApp({ plan: pro(1000) }));
    expect(shown()).toBeNull();
    await act(async () => setApp({ plan: pro(2000) }));
    expect(shown()).not.toBeNull();
    await act(async () => root.unmount());
  });

  it("waits for the setup, another dialog, a menu, and the window being in front; opens over Settings", async () => {
    const { root, rerender } = await mount(true);
    expect(shown()).toBeNull();
    await act(async () => setApp({ dialog: "addAccount" }));
    await rerender(false);
    expect(shown()).toBeNull();
    await act(async () => setApp({ dialog: null, menuOpen: true }));
    expect(shown()).toBeNull();
    front = false;
    await act(async () => void window.dispatchEvent(new Event("blur")));
    await act(async () => setApp({ menuOpen: false }));
    expect(shown()).toBeNull();
    front = true;
    await act(async () => void window.dispatchEvent(new Event("focus")));
    expect(shown()).not.toBeNull();
    await act(async () => root.unmount());

    // over Settings (where Pro is usually bought), at once
    document.body.innerHTML = "";
    setApp({ dialog: "settings" });
    const again = await mount();
    expect(shown()).not.toBeNull();
    await act(async () => again.root.unmount());
  });

  it("shows nothing without Pro, or with Pro and no welcome due", async () => {
    setApp({ plan: { ...pro(1000), plan: { tier: "free" } } });
    const { root } = await mount();
    expect(shown()).toBeNull();
    await act(async () => setApp({ plan: pro() }));
    expect(shown()).toBeNull();
    await act(async () => root.unmount());
  });

  it("Codex code review #8: closes when it's seen in another window; with Terno AI off, the lead says where to turn it on", async () => {
    const { root } = await mount();
    expect(shown()).not.toBeNull();
    await act(async () => setApp({ plan: pro() }));
    expect(shown()).toBeNull();
    await act(async () => root.unmount());
    const off = pro(3000);
    setApp({ plan: { ...off, purchase: { ...off.purchase!, aiConsent: false } } });
    const again = await mount();
    expect(shown()!.textContent).toContain("once you turn it on in Settings → My Account");
    await act(async () => again.root.unmount());
  });
});
