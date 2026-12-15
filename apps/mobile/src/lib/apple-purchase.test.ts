import { createApplePurchase, type AppleStore, type ApplePurchaseState, type StorePurchase } from "@terno/client/apple-purchase";
import type { AppleSubmitResult } from "@terno/core";
import { describe, expect, it, vi } from "vitest";
import { appleAct } from "./apple-purchase";

/** Plan 386 §3 (Astra's review, 3): an App Store action's result goes to the screen that started it, once, as it ends */

const held = () => {
  let release: (v: AppleSubmitResult) => void = () => {};
  const answer = new Promise<AppleSubmitResult>((r) => (release = r));
  return { answer, release };
};

function setup(o: { purchase?: StorePurchase; submit?: () => Promise<AppleSubmitResult>; prepare?: () => Promise<{ appAccountToken: string; productId: string }> } = {}) {
  const store: AppleStore = {
    products: async (ids) => ids.filter((id) => id === "app.terno.pro.monthly").map((id) => ({ id, displayPrice: "$11.99", periodUnit: "month", periodValue: 1 })),
    purchase: async () => o.purchase ?? { kind: "purchased", transaction: { id: "1", jws: "h.1.s" } },
    unfinished: async () => [],
    current: async () => [],
    sync: async () => {},
    finish: vi.fn(async () => {}),
    onTransaction: () => () => {},
  };
  const via = { prepare: o.prepare ?? (async () => ({ appAccountToken: "t", productId: "app.terno.pro.monthly" })), submit: o.submit ?? (async () => ({ finish: true, state: "active" as const })) };
  const published: ApplePurchaseState[] = [];
  return { flow: createApplePurchase(store, via, (s) => published.push(s)), published, store };
}

describe("plan 386 §3: appleAct", () => {
  it("gives what Get Pro came to: Pro, pending, a closed sheet (neither outcome nor error), a failure in words", async () => {
    expect(await appleAct(setup().flow, "buy")).toEqual({ outcome: "pro", error: null });
    expect(await appleAct(setup({ purchase: { kind: "pending" } }).flow, "buy")).toEqual({ outcome: "pending", error: null });
    expect(await appleAct(setup({ purchase: { kind: "cancelled" } }).flow, "buy")).toEqual({ outcome: null, error: null });
    const failed = setup({
      prepare: async () => {
        throw new Error("Terno’s server can’t be reached.");
      },
    });
    expect(await appleAct(failed.flow, "buy")).toEqual({ outcome: null, error: "Terno’s server can’t be reached." });
    expect(await appleAct(setup().flow, "restore")).toEqual({ outcome: "none", error: null });
  });

  it("a second tap while one runs starts nothing and answers nothing: the first answers once", async () => {
    const { answer, release } = held();
    const { flow } = setup({ submit: () => answer });
    const first = appleAct(flow, "buy");
    expect(await appleAct(flow, "buy")).toBeNull();
    expect(await appleAct(flow, "restore")).toBeNull();
    release({ finish: true, state: "later" });
    expect(await first).toEqual({ outcome: "later", error: null });
  });

  it("the offer going mid-purchase (the plan turned, the flow disposed) still delivers the outcome, once", async () => {
    const { answer, release } = held();
    const { flow, published, store } = setup({ submit: () => answer });
    const result = appleAct(flow, "buy");
    await vi.waitFor(() => expect(published.at(-1)?.busy).toBe("buy"));
    // what My Account's effect does as the plan stops offering Pro: the flow goes, nothing more is published
    flow.dispose();
    release({ finish: true, state: "active" });
    expect(await result).toEqual({ outcome: "pro", error: null });
    expect(published.at(-1)?.busy).toBe("buy");
    expect(store.finish).toHaveBeenCalledWith("1");
    // a disposed flow starts nothing more
    expect(await appleAct(flow, "buy")).toBeNull();
  });
});
