import type { AppSettings } from "@terno/core/rpc";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// node: a Map-backed localStorage
vi.hoisted(() => {
  const store = new Map<string, string>();
  (globalThis as Record<string, unknown>).localStorage = { setItem: (k: string, v: string) => void store.set(k, v), getItem: (k: string) => store.get(k) ?? null, removeItem: (k: string) => void store.delete(k), clear: () => store.clear() };
});
import { setApp } from "~/state/app";
import { admit, dayFree, dismissTip, markTipShown, offerTip, onTipsReset, resetTips, retireTip, TIP_GAP_MS, tipKey, tipMoment, tipShown, useTips } from "./tips";

const tips = (on: boolean) => setApp({ settings: { tips: on } as AppSettings });

beforeEach(() => tips(true));
afterEach(() => {
  localStorage.clear();
  useTips.setState({ pending: null });
  setApp({ settings: null });
});

describe("education tips (plan 113)", () => {
  it("waits with what it points at; the newest offer wins", () => {
    offerTip("category-inbox", 1);
    offerTip("category-inbox", 2);
    expect(useTips.getState().pending).toEqual({ id: "category-inbox", target: 2 });
  });

  it("once shown, is never offered again", () => {
    expect(tipShown("category-inbox")).toBe(false);
    offerTip("category-inbox", 1);
    markTipShown("category-inbox");
    dismissTip("category-inbox");
    expect(useTips.getState().pending).toBeNull();
    expect(localStorage.getItem(tipKey("category-inbox"))).toBe("shown");
    offerTip("category-inbox", 2);
    expect(useTips.getState().pending).toBeNull();
  });

  it("keeps the key the category tip shipped with", () => {
    expect(tipKey("category-inbox")).toBe("terno:category-inbox-tip");
  });
});

describe("the rules every tip follows (plan 333)", () => {
  it("offers nothing with Tips off, or before settings are known", () => {
    tips(false);
    offerTip("category-inbox", 1);
    tipMoment("category-drag", 1, 1);
    expect(useTips.getState().pending).toBeNull();
    expect(admit()).toBe(false);
    setApp({ settings: null });
    offerTip("category-inbox", 1);
    expect(useTips.getState().pending).toBeNull();
  });

  it("admits one hint a day, in every window (the mark is shared)", () => {
    const now = 1_000_000_000_000;
    expect(admit(now)).toBe(true);
    expect(admit(now + 1000)).toBe(false);
    expect(dayFree(now + TIP_GAP_MS - 1)).toBe(false);
    expect(admit(now + TIP_GAP_MS)).toBe(true);
    // a clock set back frees the day rather than holding it for good
    expect(dayFree(now - 1)).toBe(true);
  });

  it("doesn't keep a tip waiting on a day already used; its moment brings it back", () => {
    admit();
    offerTip("category-inbox", 1);
    expect(useTips.getState().pending).toBeNull();
    expect(tipShown("category-inbox")).toBe(false);
  });

  it("counts a tip's moments and offers it from the n-th on", () => {
    tipMoment("category-drag", 7, 3);
    tipMoment("category-drag", 7, 3);
    expect(useTips.getState().pending).toBeNull();
    tipMoment("category-drag", 8, 3);
    expect(useTips.getState().pending).toEqual({ id: "category-drag", target: 8 });
    dismissTip("category-drag");
    // not shown yet (the stage wasn't clear): the next moment offers it again
    tipMoment("category-drag", 9, 3);
    expect(useTips.getState().pending).toEqual({ id: "category-drag", target: 9 });
  });

  it("retires a tip used another way: gone if it's up, and never offered", () => {
    tipMoment("category-drag", 1, 1);
    retireTip("category-drag");
    expect(useTips.getState().pending).toBeNull();
    expect(tipShown("category-drag")).toBe(true);
    tipMoment("category-drag", 1, 1);
    expect(useTips.getState().pending).toBeNull();
  });

  it("forgets every tip, its moments, the day's mark and the key hints on Show Tips Again", () => {
    const heard = vi.fn();
    const off = onTipsReset(heard);
    markTipShown("category-inbox");
    tipMoment("category-drag", 1, 3);
    admit();
    resetTips();
    off();
    expect(heard).toHaveBeenCalledOnce();
    expect(tipShown("category-inbox")).toBe(false);
    expect(dayFree()).toBe(true);
    // the moments start over: one more isn't the third
    tipMoment("category-drag", 1, 3);
    expect(useTips.getState().pending).toBeNull();
  });
});
