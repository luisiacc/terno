/**
 * Plan 419: the Inbox's parts are the inbox view's alone (with no folder or category; plan 439: a tab only with the main
 * part), in the list and every scope; a tab no longer needs its account (the backend resolves the accounts that have it).
 */
import { describe, expect, it } from "vitest";
import { contract } from "./contract";

describe("the Inbox's parts at the RPC boundary", () => {
  const list = contract["threads.list"].params;
  const scope = contract["threads.scopeCount"].params;
  const both = (p: object) => [list.safeParse(p).success, scope.safeParse({ scope: { kind: "view", ...p } }).success];

  it("a part on the inbox view, of all accounts, one or a space: accepted", () => {
    for (const part of ["main", "newsletters", "all"]) {
      expect(both({ view: "inbox", part }), part).toEqual([true, true]);
      expect(both({ view: "inbox", part, accountId: 2 }), part).toEqual([true, true]);
      expect(both({ view: "inbox", part, accounts: [2, 3] }), part).toEqual([true, true]);
    }
  });

  it("refused with another view, a folder or a category, and an unknown part; with a tab, Newsletters and All", () => {
    for (const bad of [{ view: "all", part: "main" }, { view: "inbox", part: "newsletters", tab: "promotions" }, { view: "inbox", part: "all", tab: "promotions", accountId: 2 }, { view: "all", accountId: 2, folder: "Label_1", part: "all" }, { view: "inbox", part: "newsletters", categoryId: 3 }, { view: "inbox", part: "promotions" }]) {
      expect(both(bad), JSON.stringify(bad)).toEqual([false, false]);
    }
    expect(list.safeParse({ view: "inbox", part: "newsletters", tab: "promotions" }).error?.issues[0]?.message).toBeTruthy();
  });

  it("plan 439: a tab with the main part (the phone's Promotions, less its newsletters)", () => {
    expect(both({ view: "inbox", part: "main", tab: "promotions" })).toEqual([true, true]);
    expect(both({ view: "inbox", part: "main", tab: "promotions", accounts: [1, 2] })).toEqual([true, true]);
    expect(both({ view: "inbox", part: "main", tab: "promotions", accountId: 2 })).toEqual([true, true]);
  });

  it("Astra's code review 10: a scope refuses what it doesn't know, never dropping a narrowing (Archive in a search acted on every match)", () => {
    const act = contract["threads.actScope"].params;
    const add = contract["categories.addScope"].params;
    const search = { kind: "search", query: "shop" };
    expect(act.safeParse({ scope: search, action: "archive" }).success).toBe(true);
    for (const extra of [{ part: "newsletters" }, { tab: "promotions" }, { folder: "Label_1" }, { view: "inbox" }, { categry: 3 }]) {
      const bad = { ...search, ...extra };
      expect(act.safeParse({ scope: bad, action: "archive" }).success, JSON.stringify(bad)).toBe(false);
      expect(add.safeParse({ categoryId: 1, scope: bad }).success, JSON.stringify(bad)).toBe(false);
      expect(scope.safeParse({ scope: bad }).success, JSON.stringify(bad)).toBe(false);
    }
    // a view's too, and the request around it
    expect(act.safeParse({ scope: { kind: "view", view: "inbox", parts: "main" }, action: "archive" }).success).toBe(false);
    expect(act.safeParse({ scope: { kind: "view", view: "inbox" }, action: "archive", threadIds: [1] }).success).toBe(false);
    expect(add.safeParse({ categoryId: 1, scope: { kind: "view", view: "inbox" }, part: "main" }).success).toBe(false);
  });

  it("a tab without its account: every account's", () => {
    expect(both({ view: "inbox", tab: "promotions" })).toEqual([true, true]);
    expect(both({ view: "inbox", tab: "promotions", accounts: [1, 2] })).toEqual([true, true]);
  });

  it("the pills' counts and Not a newsletter by conversation", () => {
    const counts = contract["counts.inboxParts"].params;
    expect(counts.parse(undefined)).toEqual({});
    expect(counts.safeParse({ accountId: 2 }).success).toBe(true);
    expect(counts.safeParse({ accounts: [2, 3] }).success).toBe(true);
    const not = contract["today.notNewsletterThreads"].params;
    expect(not.safeParse({ threadIds: [4] }).success).toBe(true);
    expect(not.safeParse({ threadIds: [] }).success).toBe(false);
  });
});
