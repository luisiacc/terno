import { describe, expect, it } from "vitest";
import { accountScope, inAccountScope, sameSpaceName, scopeParams } from "./spaces";

describe("accountScope (plan 326)", () => {
  it("is every account with neither, one with accountId alone", () => {
    expect(accountScope({})).toEqual({ kind: "all" });
    expect(accountScope({ accountId: 4 })).toEqual({ kind: "one", id: 4 });
  });

  it("makes a set canonical: unique and sorted; one member is one account", () => {
    expect(accountScope({ accounts: [3, 1, 3] })).toEqual({ kind: "set", ids: [1, 3] });
    expect(accountScope({ accounts: [2, 2] })).toEqual({ kind: "one", id: 2 });
  });

  it("is none for an empty set, never every account", () => {
    expect(accountScope({ accounts: [] })).toEqual({ kind: "none" });
  });

  it("intersects accountId with the set", () => {
    expect(accountScope({ accountId: 2, accounts: [1, 2] })).toEqual({ kind: "one", id: 2 });
    expect(accountScope({ accountId: 5, accounts: [1, 2] })).toEqual({ kind: "none" });
  });

  it("answers membership and goes back to parameters", () => {
    const set = accountScope({ accounts: [1, 2] });
    expect(inAccountScope(set, 2)).toBe(true);
    expect(inAccountScope(set, 3)).toBe(false);
    expect(inAccountScope({ kind: "none" }, 1)).toBe(false);
    expect(inAccountScope({ kind: "all" }, 9)).toBe(true);
    expect(scopeParams(set)).toEqual({ accounts: [1, 2] });
    expect(scopeParams({ kind: "none" })).toEqual({ accounts: [] });
    expect(accountScope(scopeParams({ kind: "none" }))).toEqual({ kind: "none" });
    expect(scopeParams({ kind: "one", id: 7 })).toEqual({ accountId: 7 });
  });

  it("compares names whatever their case and edges", () => {
    expect(sameSpaceName(" Work", "work ")).toBe(true);
    expect(sameSpaceName("Work", "Home")).toBe(false);
  });
});
