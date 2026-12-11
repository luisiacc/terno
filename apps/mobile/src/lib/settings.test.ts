import { describe, expect, it } from "vitest";
import { whoAmI } from "./settings";

const account = (email: string, displayName = "", senderName = "") => ({ email, displayName, senderName }) as never;

describe("whoAmI", () => {
  it("the owner, else the first account's sending name, else nobody", () => {
    expect(whoAmI({ owner: { displayName: "Luis A", email: "l@x.test" } as never, accounts: [account("a@x.test", "Work")] })).toEqual({ name: "Luis A", email: "l@x.test" });
    expect(whoAmI({ owner: null, accounts: [account("a@x.test", "Work", "Ana Ruiz")] })).toEqual({ name: "Ana Ruiz", email: "a@x.test" });
    expect(whoAmI({ owner: null, accounts: [account("a@x.test")] })).toEqual({ name: "a@x.test", email: "a@x.test" });
    expect(whoAmI({ owner: null, accounts: [] })).toBeNull();
  });
});
