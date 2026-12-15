/** Plan 372: Terno Pro through StoreKit 2, framework-free (the phone's My Account and its root's transaction listener). */
import type { AppleSubmitResult } from "@terno/core";
import { describe, expect, it, vi } from "vitest";
import { APPLE_PRO_PRODUCT_IDS, appleOffered, appleOfferView, appleVia, appleYearlySums, createApplePurchase, followTransactions, type AppleStore, type ApplePurchaseState, type StoreProduct, type StorePurchase, type StoreTransaction } from "./apple-purchase";

const PRODUCT = APPLE_PRO_PRODUCT_IDS.month;
const YEARLY = APPLE_PRO_PRODUCT_IDS.year;
const MONTHLY_SOLD: StoreProduct = { id: PRODUCT, displayPrice: "$11.99", periodValue: 1, periodUnit: "month", price: "11.99", currency: "USD", locale: "en-US" };
const YEARLY_SOLD: StoreProduct = { id: YEARLY, displayPrice: "$94.99", periodValue: 1, periodUnit: "year", price: "94.99", currency: "USD", locale: "en-US" };
const TOKEN = "6f1c1f4e-4a3e-4c55-9a40-6b1f0e0c9a11";
const tx = (id: string): StoreTransaction => ({ id, jws: `h.${id}.s` });

function fakeStore(o: { purchase?: StorePurchase; current?: StoreTransaction[]; unfinished?: StoreTransaction[]; product?: boolean; sold?: StoreProduct[] } = {}) {
  let listener: ((t: StoreTransaction) => void) | null = null;
  // as StoreKit: a finished transaction is no longer unfinished
  let waiting = [...(o.unfinished ?? [])];
  const store = {
    products: vi.fn(async (ids: string[]) => (o.product === false ? [] : (o.sold ?? [MONTHLY_SOLD, YEARLY_SOLD]).filter((p) => ids.includes(p.id)))),
    purchase: vi.fn(async () => o.purchase ?? { kind: "purchased" as const, transaction: tx("1") }),
    unfinished: vi.fn(async () => waiting),
    current: vi.fn(async () => o.current ?? []),
    sync: vi.fn(async () => {}),
    finish: vi.fn(async (id: string) => {
      waiting = waiting.filter((t) => t.id !== id);
    }),
    onTransaction: vi.fn((l: (t: StoreTransaction) => void) => {
      listener = l;
      return () => (listener = null);
    }),
  } satisfies AppleStore;
  return { store, update: (t: StoreTransaction) => listener?.(t), listening: () => listener !== null };
}

function fakeVia(answer: (jws: string, restore?: boolean) => AppleSubmitResult | Promise<AppleSubmitResult> = () => ({ finish: true, state: "active" })) {
  return {
    prepare: vi.fn(async (interval: "month" | "year") => ({ appAccountToken: TOKEN, productId: APPLE_PRO_PRODUCT_IDS[interval] })),
    submit: vi.fn(async (jws: string, restore?: boolean) => answer(jws, restore)),
  };
}

function flow(store: AppleStore, via: ReturnType<typeof fakeVia>) {
  const seen: ApplePurchaseState[] = [];
  const f = createApplePurchase(store, via, (s) => seen.push(s));
  return { f, seen, last: () => f.state() };
}

describe("plan 372: Get Pro through the App Store", () => {
  it("made ready on Terno's server, bought with its token, sent, finished on the server's word: Pro", async () => {
    const { store } = fakeStore();
    const via = fakeVia();
    const { f, last } = flow(store, via);
    await f.load();
    expect(store.products).toHaveBeenCalledWith([PRODUCT, YEARLY]);
    expect(last().products.month?.displayPrice).toBe("$11.99");
    await f.buy();
    expect(via.prepare).toHaveBeenCalledWith("month");
    expect(store.purchase).toHaveBeenCalledWith(PRODUCT, TOKEN);
    expect(via.submit).toHaveBeenCalledWith("h.1.s", false);
    expect(store.finish).toHaveBeenCalledWith("1");
    expect(last()).toMatchObject({ busy: null, outcome: "pro", error: null });
  });

  it("cancelled says nothing; Ask to Buy waits; nothing is sent or finished for either", async () => {
    for (const [purchase, outcome] of [[{ kind: "cancelled" }, null], [{ kind: "pending" }, "pending"]] as const) {
      const { store } = fakeStore({ purchase });
      const via = fakeVia();
      const { f, last } = flow(store, via);
      await f.buy();
      expect(last()).toMatchObject({ busy: null, outcome, error: null });
      expect(via.submit).not.toHaveBeenCalled();
      expect(store.finish).not.toHaveBeenCalled();
    }
  });

  it("revision 10: unreachable keeps the transaction (later); another account's and a refused one are finished", async () => {
    for (const [answer, outcome, finished] of [
      [{ finish: false, state: "later" }, "later", false],
      [{ finish: true, state: "linked" }, "linked", true],
      [{ finish: true, state: "refused" }, "refused", true],
    ] as const) {
      const { store } = fakeStore();
      const { f, last } = flow(store, fakeVia(() => answer));
      await f.buy();
      expect(last().outcome).toBe(outcome);
      expect(store.finish).toHaveBeenCalledTimes(finished ? 1 : 0);
    }
    // the backend unreachable at all: the purchase is made, its word to come
    const { store } = fakeStore();
    const { f, last } = flow(store, fakeVia(() => Promise.reject(new Error("down"))));
    await f.buy();
    expect(last().outcome).toBe("later");
    expect(store.finish).not.toHaveBeenCalled();
  });

  it("a purchase the backend won't make ready says why, and StoreKit's sheet never opens; two taps make one purchase", async () => {
    const { store } = fakeStore();
    const via = fakeVia();
    via.prepare.mockRejectedValueOnce(new Error("Pro can’t be bought here right now."));
    const { f, last } = flow(store, via);
    await f.buy();
    expect(last()).toMatchObject({ busy: null, outcome: null, error: "Pro can’t be bought here right now." });
    expect(store.purchase).not.toHaveBeenCalled();
    await Promise.all([f.buy(), f.buy()]);
    expect(store.purchase).toHaveBeenCalledTimes(1);
  });

  it("a product the App Store doesn't sell here is missing (no price is ever made up)", async () => {
    const { store } = fakeStore({ product: false });
    const { f, last } = flow(store, fakeVia());
    await f.load();
    expect(last()).toMatchObject({ products: { month: null, year: null }, missing: true });
  });

  it("plan 461: Yearly buys the yearly product; without it (not set up, or set up as another length) monthly alone is sold", async () => {
    const { store } = fakeStore();
    const via = fakeVia();
    const { f, last } = flow(store, via);
    await f.load();
    expect(last().products.year?.displayPrice).toBe("$94.99");
    await f.buy("year");
    expect(via.prepare).toHaveBeenCalledWith("year");
    expect(store.purchase).toHaveBeenCalledWith(YEARLY, TOKEN);
    expect(last().outcome).toBe("pro");

    // Codex review #6: a product StoreKit gives with no period (not a subscription) isn't one
    const { periodUnit: _u, periodValue: _v, ...noPeriod } = YEARLY_SOLD;
    for (const sold of [[MONTHLY_SOLD], [MONTHLY_SOLD, { ...YEARLY_SOLD, periodUnit: "month" }], [MONTHLY_SOLD, { ...YEARLY_SOLD, periodValue: 6 }], [MONTHLY_SOLD, noPeriod]]) {
      const only = fakeStore({ sold });
      const v = fakeVia();
      const one = flow(only.store, v);
      await one.f.load();
      expect(one.last()).toMatchObject({ products: { month: { id: PRODUCT }, year: null }, missing: false });
      // never a yearly purchase StoreKit didn't price
      await one.f.buy("year");
      expect(v.prepare).not.toHaveBeenCalled();
      expect(one.last().error).toBe("Yearly isn’t available yet. Choose monthly, or try again later.");
    }
    // a monthly product set up as a year isn't sold as monthly, and yearly alone isn't sold either (as the offer)
    const wrong = fakeStore({ sold: [{ ...MONTHLY_SOLD, periodUnit: "year" }, YEARLY_SOLD] });
    const wv = fakeVia();
    const w = flow(wrong.store, wv);
    await w.f.load();
    expect(w.last()).toMatchObject({ products: { month: null }, missing: true });
    await w.f.buy("year");
    expect(wv.prepare).not.toHaveBeenCalled();
  });

  it("plan 461: a year's sums in the storefront's own money, to its own minor unit; none where they can't be worked out", () => {
    expect(appleYearlySums({ month: MONTHLY_SOLD, year: YEARLY_SOLD })).toEqual({ perMonth: "$7.92", save: "$48.89" });
    // the storefront's locale, not the app's
    expect(appleYearlySums({ month: { ...MONTHLY_SOLD, price: "12.99", currency: "EUR", locale: "es-ES" }, year: { ...YEARLY_SOLD, price: "99.99", currency: "EUR", locale: "es-ES" } })).toEqual({ perMonth: "8,33\u00a0€", save: "55,89\u00a0€" });
    // a currency with no minor unit
    expect(appleYearlySums({ month: { ...MONTHLY_SOLD, price: "1800", currency: "JPY", locale: "ja-JP" }, year: { ...YEARLY_SOLD, price: "14800", currency: "JPY", locale: "ja-JP" } })).toEqual({ perMonth: "￥1,233", save: "￥6,800" });
    expect(appleYearlySums({ month: MONTHLY_SOLD, year: null })).toBeNull();
    expect(appleYearlySums({ month: MONTHLY_SOLD, year: { ...YEARLY_SOLD, price: undefined } })).toBeNull();
    expect(appleYearlySums({ month: MONTHLY_SOLD, year: { ...YEARLY_SOLD, currency: "EUR" } })).toBeNull();
    expect(appleYearlySums({ month: MONTHLY_SOLD, year: { ...YEARLY_SOLD, price: "200" } })).toBeNull();
    expect(appleYearlySums({ month: MONTHLY_SOLD, year: { ...YEARLY_SOLD, currency: "nope" } })).toBeNull();
  });

  it("Restore syncs the App Store, sends each subscription as a restore, and says the best news; nothing held is none", async () => {
    const { store } = fakeStore({ current: [tx("a"), tx("b")] });
    const via = fakeVia((jws) => (jws === "h.a.s" ? { finish: true, state: "ended" } : { finish: true, state: "linked" }));
    const { f, last } = flow(store, via);
    await f.restore();
    expect(store.sync).toHaveBeenCalledTimes(1);
    expect(via.submit.mock.calls).toEqual([
      ["h.a.s", true],
      ["h.b.s", true],
    ]);
    expect(last().outcome).toBe("linked");

    const empty = fakeStore();
    const none = flow(empty.store, fakeVia());
    await none.f.restore();
    expect(none.last().outcome).toBe("none");
    // a sync the person cancelled (or that failed) says so
    empty.store.sync.mockRejectedValueOnce(new Error("Couldn’t reach the App Store."));
    await none.f.restore();
    expect(none.last()).toMatchObject({ outcome: null, error: "Couldn’t reach the App Store." });
  });

  it("gone from the screen, nothing more is published", async () => {
    const { store } = fakeStore();
    const { f, seen } = flow(store, fakeVia());
    f.dispose();
    await f.buy();
    await f.load();
    expect(seen).toEqual([]);
  });
});

describe("plan 372: the app root's transactions", () => {
  it("sends every unfinished transaction at start and each update, finishing only on a final answer; a kept one goes again on the next drain", async () => {
    const answers: Record<string, AppleSubmitResult> = { "h.1.s": { finish: true, state: "active" }, "h.2.s": { finish: false, state: "later" } };
    const { store, update, listening } = fakeStore({ unfinished: [tx("1"), tx("2")] });
    const via = fakeVia((jws) => answers[jws]!);
    const heard: string[] = [];
    const follow = followTransactions(store, via, { onAnswer: (s) => heard.push(s) });
    expect(listening()).toBe(true);
    await follow.drain();
    expect(store.finish.mock.calls).toEqual([["1"]]);
    expect(heard).toEqual(["active", "later"]);
    // a renewal while the app runs
    answers["h.3.s"] = { finish: true, state: "active" };
    update(tx("3"));
    await follow.drain();
    expect(store.finish.mock.calls).toEqual([["1"], ["3"]]);
    // reachable again: the kept one is taken now
    answers["h.2.s"] = { finish: true, state: "active" };
    await follow.drain();
    expect(store.finish.mock.calls.at(-1)).toEqual(["2"]);
    follow.stop();
    expect(listening()).toBe(false);
  });

  it("the same transaction from the listener and a drain at once is sent once", async () => {
    let release!: () => void;
    const { store, update } = fakeStore({ unfinished: [tx("1")] });
    let sent!: () => void;
    const reached = new Promise<void>((r) => (sent = r));
    const via = fakeVia(() => {
      sent();
      return new Promise<AppleSubmitResult>((r) => (release = () => r({ finish: true, state: "active" })));
    });
    const follow = followTransactions(store, via);
    const drained = follow.drain();
    await reached;
    update(tx("1"));
    release();
    await drained;
    expect(via.submit).toHaveBeenCalledTimes(1);
    expect(store.finish).toHaveBeenCalledWith("1");
    follow.stop();
  });
});

describe("plan 372, Astra's review 12: a Restore that didn't get every answer", () => {
  const memoryMark = (on = false) => {
    let value = on;
    return { get: vi.fn(async () => value), set: vi.fn(async (next: boolean) => void (value = next)), now: () => value };
  };

  it("is marked before anything is sent, kept while the server is out of reach, and sent again on each drain (never syncing) until answered", async () => {
    const { store } = fakeStore({ current: [tx("30"), tx("31")] });
    let reachable = false;
    const via = fakeVia(() => (reachable ? { finish: true, state: "active" } : { finish: false, state: "later" }));
    const mark = memoryMark();
    const f = createApplePurchase(store, via, () => {}, { mark });
    await f.restore();
    expect(f.state().outcome).toBe("later");
    expect(mark.set).toHaveBeenNthCalledWith(1, true);
    expect(mark.now()).toBe(true);

    // the app's root, on the next wake: the subscriptions read again and sent as a restore's, with no App Store sync
    const heard: string[] = [];
    const follow = followTransactions(store, via, { mark, onAnswer: (a) => heard.push(a) });
    await follow.drain();
    expect(mark.now()).toBe(true);
    reachable = true;
    await follow.drain();
    expect(heard.slice(-2)).toEqual(["active", "active"]);
    expect(via.submit).toHaveBeenLastCalledWith("h.31.s", true);
    expect(store.sync).toHaveBeenCalledTimes(1);
    expect(mark.now()).toBe(false);
    // answered: a drain no longer reads them
    const reads = store.current.mock.calls.length;
    await follow.drain();
    expect(store.current.mock.calls.length).toBe(reads);
    follow.stop();
  });

  it("nothing held clears it; a mark that can't be read never stops a drain", async () => {
    const { store } = fakeStore({ current: [] });
    const mark = memoryMark(true);
    const follow = followTransactions(store, fakeVia(), { mark });
    await follow.drain();
    expect(mark.now()).toBe(false);
    const broken = { get: vi.fn(async () => Promise.reject(new Error("keychain locked"))), set: vi.fn(async () => {}) };
    const { store: other } = fakeStore({ unfinished: [tx("40")] });
    const via = fakeVia();
    await followTransactions(other, via, { mark: broken }).drain();
    expect(via.submit).toHaveBeenCalledWith("h.40.s", false);
    expect(other.current).not.toHaveBeenCalled();
  });
});

describe("plan 372: the backend's half", () => {
  it("calls plan.applePrepare and plan.appleSubmit (restore only when asked)", async () => {
    const call = vi.fn(async () => ({}));
    const via = appleVia({ call, on: () => () => {} } as never);
    await via.prepare("year");
    await via.submit("a.b.c");
    await via.submit("a.b.c", true);
    expect(call.mock.calls).toEqual([
      ["plan.applePrepare", { interval: "year" }],
      ["plan.appleSubmit", { jws: "a.b.c" }],
      ["plan.appleSubmit", { jws: "a.b.c", restore: true }],
    ]);
  });
});

describe("plan 372: where the App Store offer shows", () => {
  const free = { plan: { tier: "free" as const }, offer: { available: true, tiers: [{ id: "pro", rank: 10, name: null, tagline: null, benefits: null, monthly: null, yearly: null }], revision: null }, purchase: { claim: "none" as const, account: null, signInAgain: false, aiConsent: false } };
  it("mirrors the desktop's offer: Free with a server, no paid purchase waiting; never in the sample mail, by the stand-in or without StoreKit", () => {
    expect(appleOffered(free, { demo: false, storeKit: true })).toBe(true);
    expect(appleOffered(undefined, { demo: false, storeKit: true })).toBe(false);
    expect(appleOffered(free, { demo: true, storeKit: true })).toBe(false);
    expect(appleOffered(free, { demo: false, storeKit: false })).toBe(false);
    expect(appleOffered({ ...free, offer: { ...free.offer, standIn: true } }, { demo: false, storeKit: true })).toBe(false);
    expect(appleOffered({ ...free, purchase: { ...free.purchase, claim: "paid" } }, { demo: false, storeKit: true })).toBe(false);
    expect(appleOffered({ ...free, offer: { available: false, tiers: [], revision: null } }, { demo: false, storeKit: true })).toBe(false);
    expect(appleOffered({ ...free, plan: { tier: "pro", renews: true, periodEnd: null, tierId: "pro", name: null, interval: "month", store: "apple" } }, { demo: false, storeKit: true })).toBe(false);
  });

  describe("plan 385 §4: what My Account shows of it", () => {
    const ios = { demo: false, storeKit: true };
    const priced = { products: { month: { id: PRODUCT, displayPrice: "$11.99" }, year: null }, missing: false };
    const missing = { products: { month: null, year: null }, missing: true };

    it("the sample mail: shown with StoreKit's price, never sold (plan 347 holds), even with a catalog that sells", () => {
      expect(appleOfferView(free, { demo: true, storeKit: true }, priced)).toEqual({ kind: "sample", price: "$11.99" });
      expect(appleOfferView(undefined, { demo: true, storeKit: true }, null)).toEqual({ kind: "sample", price: null });
      expect(appleOffered(free, { demo: true, storeKit: true })).toBe(false);
    });

    it("eligible: sold with its price; StoreKit without the product says so; still loading is neither", () => {
      expect(appleOfferView(free, ios, priced)).toEqual({ kind: "sell", price: "$11.99", missing: false });
      expect(appleOfferView(free, ios, missing)).toEqual({ kind: "sell", price: null, missing: true });
      expect(appleOfferView(free, ios, null)).toEqual({ kind: "sell", price: null, missing: false });
    });

    it("an empty catalog and a paid purchase being confirmed each have their own state", () => {
      expect(appleOfferView({ ...free, offer: { available: false, tiers: [], revision: null } }, ios, priced)).toEqual({ kind: "closed" });
      expect(appleOfferView({ ...free, offer: { ...free.offer, tiers: [] } }, ios, priced)).toEqual({ kind: "closed" });
      expect(appleOfferView({ ...free, purchase: { ...free.purchase, claim: "paid" } }, ios, priced)).toEqual({ kind: "confirming" });
    });

    it("without StoreKit (Android): the sample mail's card without a price; your own mail, why there's nothing to buy (Astra's review of §1–4, 2)", () => {
      expect(appleOfferView(free, { demo: true, storeKit: false }, null)).toEqual({ kind: "sample", price: null });
      expect(appleOfferView(free, { demo: true, storeKit: false }, priced)).toEqual({ kind: "sample", price: null });
      expect(appleOfferView(free, { demo: false, storeKit: false }, null)).toEqual({ kind: "noStore" });
      expect(appleOfferView({ ...free, offer: { available: false, tiers: [], revision: null } }, { demo: false, storeKit: false }, null)).toEqual({ kind: "closed" });
      expect(appleOfferView({ ...free, offer: { ...free.offer, standIn: true } }, { demo: false, storeKit: false }, null)).toEqual({ kind: "none" });
    });

    it("nothing for Pro already, without a server, or by a dev run's stand-in", () => {
      expect(appleOfferView({ ...free, plan: { tier: "pro", renews: true, periodEnd: null, tierId: "pro", name: null, interval: "month", store: "apple" } }, ios, priced)).toEqual({ kind: "none" });
      expect(appleOfferView({ ...free, plan: { tier: "pro", renews: true, periodEnd: null, tierId: "pro", name: null, interval: "month", store: "apple" } }, { demo: false, storeKit: false }, null)).toEqual({ kind: "none" });
      expect(appleOfferView(undefined, { demo: false, storeKit: false }, null)).toEqual({ kind: "none" });
      expect(appleOfferView({ plan: { tier: "free" }, offer: { available: false, tiers: [], revision: null } }, ios, priced)).toEqual({ kind: "none" });
      expect(appleOfferView({ ...free, offer: { ...free.offer, standIn: true } }, ios, priced)).toEqual({ kind: "none" });
    });
  });
});
