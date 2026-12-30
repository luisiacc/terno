import { describe, expect, it } from "vitest";
import { OWN_COUNT_FROM, benefitsThatFit, offerButtons, offerTitle, setupWayOn } from "./pro-offer";

describe("plan 421: the offer's title", () => {
  it("names your own unread from 20 (the desktop box's threshold), else the sample's", () => {
    expect(offerTitle(OWN_COUNT_FROM)).toEqual({ kind: "own", count: 20 });
    expect(offerTitle(43)).toEqual({ kind: "own", count: 43 });
    expect(offerTitle(19)).toEqual({ kind: "sample" });
    expect(offerTitle(0)).toEqual({ kind: "sample" });
    expect(offerTitle(null)).toEqual({ kind: "sample" });
  });
});

describe("plan 421: the benefits that fit, so the page never scrolls", () => {
  const heights = [40, 40, 40];
  it("as many as the room holds, the gap counted between them, the last giving way first", () => {
    expect(benefitsThatFit(200, heights, 12)).toBe(3);
    expect(benefitsThatFit(144, heights, 12)).toBe(3);
    expect(benefitsThatFit(143, heights, 12)).toBe(2);
    expect(benefitsThatFit(92, heights, 12)).toBe(2);
    expect(benefitsThatFit(91, heights, 12)).toBe(1);
    expect(benefitsThatFit(39, heights, 12)).toBe(0);
    expect(benefitsThatFit(-10, heights, 12)).toBe(0);
  });
  it("one not measured yet doesn't show, nor any after it", () => {
    expect(benefitsThatFit(500, [40, undefined, 40], 12)).toBe(1);
    expect(benefitsThatFit(500, [], 12)).toBe(0);
  });
});

describe("plan 421: what the offer's buttons can do", () => {
  it("Get Pro only with StoreKit's price while it's sold; one running keeps it whatever the plan says", () => {
    expect(offerButtons({ kind: "sell" }, "$11.99", null, "setup")).toEqual({ getPro: true, waiting: false, why: null });
    expect(offerButtons({ kind: "sell" }, null, null, "setup")).toEqual({ getPro: false, waiting: true, why: null });
    expect(offerButtons({ kind: "sell", missing: true }, null, null, "setup")).toEqual({ getPro: false, waiting: false, why: "mobile.pro.apple.missing" });
    expect(offerButtons({ kind: "none" }, "$11.99", "buy", "setup")).toEqual({ getPro: true, waiting: false, why: null });
    expect(offerButtons({ kind: "none" }, "$11.99", null, "setup")).toEqual({ getPro: false, waiting: false, why: null });
    // plan 461 (Neon's review, 7): Get Pro stays (not pressable) while Restore runs, so the page doesn't change under it
    expect(offerButtons({ kind: "sell" }, "$11.99", "restore", "setup", true)).toEqual({ getPro: true, waiting: false, why: null });
    // Codex review #9: and when the plan changes under it (Pro restored, a purchase being confirmed) before it ends
    expect(offerButtons({ kind: "confirming" }, "$11.99", "restore", "setup", true).getPro).toBe(true);
    expect(offerButtons({ kind: "none" }, "$11.99", "restore", "settings", true).getPro).toBe(true);
    // one that wasn't showing as Restore started doesn't appear for it
    expect(offerButtons({ kind: "sell" }, "$11.99", "restore", "setup", false).getPro).toBe(false);
  });
  it("says why there's nothing to buy: a closed catalog, a purchase being confirmed, the sample mail", () => {
    expect(offerButtons({ kind: "closed" }, null, null, "setup").why).toBe("mobile.pro.closed");
    expect(offerButtons({ kind: "confirming" }, null, null, "setup").why).toBe("mobile.onboarding.pro.received");
    // Settings has mail already: never "Add your mail to start Pro" there (Astra's code review, 6)
    expect(offerButtons({ kind: "confirming" }, null, null, "settings").why).toBe("mobile.pro.apple.later");
    expect(offerButtons({ kind: "sample" }, "$11.99", null, "setup")).toEqual({ getPro: false, waiting: false, why: "mobile.pro.sample.note" });
  });
});

describe("plan 584: setup's step always has one filled button", () => {
  const way = (kind: string, price: string | null, isPro = false, missing = false) => setupWayOn({ kind }, isPro, offerButtons({ kind, missing }, price, null, "setup"));
  it("quiet under Get Pro and while its price is read; filled where there's nothing to buy", () => {
    expect(way("sell", "$11.99")).toEqual({ label: "mobile.onboarding.pro.skip", filled: false });
    expect(way("sell", null)).toEqual({ label: "mobile.onboarding.pro.skip", filled: false });
    expect(way("sell", null, false, true)).toEqual({ label: "mobile.onboarding.pro.skip", filled: true });
    for (const kind of ["closed", "noStore", "sample", "none"]) expect(way(kind, "$11.99")).toEqual({ label: "mobile.onboarding.pro.skip", filled: true });
  });
  it("never \"without Pro\" to someone who has it, or whose purchase is being confirmed", () => {
    expect(way("none", "$11.99", true)).toEqual({ label: "common.continue", filled: true });
    expect(way("confirming", "$11.99")).toEqual({ label: "common.continue", filled: true });
  });
});
