import type { Space } from "@terno/core";
import { describe, expect, it } from "vitest";
import { spacePeopleFilter, spaceReadParams } from "./space-scope";

const work = { id: "w", name: "Work", accounts: [2, 9] } as Space;
const accounts = [{ id: 1 }, { id: 2 }, { id: 3, unified: false }];
const on = { settings: { useSpaces: true }, spaces: [work], accounts };

describe("a space's reads (plan 382)", () => {
  it("name the space's accounts here, or none for every account", () => {
    expect(spaceReadParams({ ...on, spaceId: "w" })).toEqual({ accounts: [2] });
    expect(spaceReadParams({ ...on, spaceId: null })).toEqual({});
    // spaces turned off: every account, whatever was chosen
    expect(spaceReadParams({ ...on, settings: { useSpaces: false }, spaceId: "w" })).toEqual({});
  });

  it("People's bound: the space's accounts, else the all-accounts Inbox's (Neon's review, 3)", () => {
    expect(spacePeopleFilter({ ...on, spaceId: "w" })).toEqual({ accounts: [2] });
    expect(spacePeopleFilter({ ...on, spaceId: null })).toEqual({ accounts: [1, 2] });
    expect(spacePeopleFilter({ ...on, accounts: [{ id: 1 }], spaceId: null })).toEqual({});
  });
});
