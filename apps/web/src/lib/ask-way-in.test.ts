// @vitest-environment jsdom
/** Plan 432: where Ask's way in (⇧⌘K, the sidebar's row) leads, on every combination the Codex critique named. */
import { describe, expect, it, vi } from "vitest";

vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
vi.mock("~/rpc/connection", () => ({ client: { call: vi.fn(), on: () => () => {}, connectionVersion: 1 } }));
const { askReachable, askWayIn, toggleAsk } = await import("./palette-open");
const { useAskOffer } = await import("./ask-offer");
const { getApp, setApp } = await import("~/state/app");

const PRO = { id: "pro", rank: 10, name: null, tagline: null, benefits: null, monthly: { amount: 15, currency: "USD" }, yearly: null };
const free = (over: Record<string, unknown> = {}) => ({ plan: { tier: "free" }, offer: { available: true, tiers: [PRO], revision: 1 }, ...over });
const noAi = { provider: "none", model: "", keys: {}, profiles: {} };
const localAi = { provider: "ollama", model: "m", keys: {}, profiles: {} };
type S = Parameters<typeof askWayIn>[0];
const state = ({ ai = noAi, ask = true, plan = free(), demo = false, devAi = null as unknown, hideAi = false }: { ai?: object; ask?: boolean; plan?: object; demo?: boolean; devAi?: unknown; hideAi?: boolean } = {}): S =>
  ({ devAi, demo, accounts: [], plan, settings: { devAi: false, hideAi, ai: { ...ai, ...(hideAi ? { hidden: true } : {}) }, ask: { enabled: ask } } }) as unknown as S;

describe("askWayIn", () => {
  it("Ask that can run opens Ask", () => {
    expect(askWayIn(state({ ai: localAi }), false)).toBe("ask");
  });

  it("no AI, Pro on offer: the offer on Ask, whether or not Ask's own switch is on (Codex #2)", () => {
    expect(askWayIn(state(), false)).toBe("offer");
    expect(askWayIn(state({ ask: false }), false)).toBe("offer");
  });

  it("AI there but Ask off: the snack, never an offer", () => {
    expect(askWayIn(state({ ai: localAi, ask: false }), false)).toBe("snack");
  });

  it("a purchase under way goes to My Account: pending, paid and starting, a sign-in asked again (Codex #1)", () => {
    expect(askWayIn(state({ plan: free({ purchase: { claim: "pending" } }) }), false)).toBe("account");
    expect(askWayIn(state({ plan: free({ purchase: { claim: "paid" } }) }), false)).toBe("account");
    expect(askWayIn(state({ plan: free({ purchase: { claim: "none", signInAgain: true } }) }), false)).toBe("account");
  });

  it("nothing sold, or the setup open: the snack (Codex #3)", () => {
    expect(askWayIn(state({ plan: free({ offer: { available: false, tiers: [], revision: 1 } }) }), false)).toBe("snack");
    expect(askWayIn(state(), true)).toBe("snack");
  });

  it("a demo: the offer on its stand-in, as its My Account sells it (the owner: \"show the upsell in the demo\"); none without one", () => {
    expect(askWayIn(state({ demo: true, plan: free({ offer: { available: true, tiers: [PRO], revision: 1, standIn: true } }) }), false)).toBe("offer");
    expect(askWayIn(state({ demo: true }), false)).toBe("snack");
  });

  it("a purchase under way in the setup: still the snack, never My Account behind it (the Codex code review)", () => {
    expect(askWayIn(state({ plan: free({ purchase: { claim: "pending" } }) }), true)).toBe("snack");
  });

  it("a local build with Dev mode's AI off: AI is off, so the offer (the owner), a chosen provider or not; nothing sold, the snack", () => {
    expect(askWayIn(state({ devAi: { on: false } }), false)).toBe("offer");
    expect(askWayIn(state({ devAi: { on: false }, ai: localAi }), false)).toBe("offer");
    expect(askWayIn(state({ devAi: { on: false }, plan: free({ offer: { available: false, tiers: [], revision: 1 } }) }), false)).toBe("snack");
  });

  it("plan 505: AI hidden: never the offer or My Account, and no row, whatever could run it or is being bought", () => {
    for (const over of [{}, { ai: localAi }, { plan: free({ purchase: { claim: "pending" } }) }, { demo: true, plan: free({ offer: { available: true, tiers: [PRO], revision: 1, standIn: true } }) }]) {
      expect(askWayIn(state({ ...over, hideAi: true }), false)).toBe("snack");
      expect(askReachable(state({ ...over, hideAi: true }), false)).toBe(false);
    }
  });

  it("the row shows where AI may run, or where it's off and Ask leads to the offer or My Account", () => {
    expect(askReachable(state({ ai: localAi }), false)).toBe(true);
    expect(askReachable(state({ devAi: { on: false } }), false)).toBe(true);
    expect(askReachable(state({ devAi: { on: false }, plan: free({ purchase: { claim: "pending" } }) }), false)).toBe(true);
    expect(askReachable(state({ devAi: { on: false }, plan: free({ offer: { available: false, tiers: [], revision: 1 } }) }), false)).toBe(false);
    expect(askReachable(state({ devAi: { on: false } }), true)).toBe(false);
  });
});

describe("toggleAsk", () => {
  it("with the offer open closes it, even once the way in leads to My Account (the Codex code review)", () => {
    setApp(state({ plan: free({ purchase: { claim: "pending" } }) }) as never);
    useAskOffer.setState({ open: true });
    toggleAsk();
    expect(useAskOffer.getState().open).toBe(false);
    expect(getApp().dialog).toBe(null);
  });
});
