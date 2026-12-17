import { describe, expect, it } from "vitest";
import { accountPrefs, type AccountPrefs } from "./types";

describe("stored Gmail identities", () => {
  const alias = { email: "desk@brand.test", name: "Team", isDefault: true };
  it("drops invalid cached identities as a set, including duplicate or conflicting defaults", () => {
    for (const invalid of [null, { ...alias, email: "bad" }, { ...alias, name: "a\r\nb" }, { ...alias, email: alias.email.toUpperCase(), isDefault: false }, { ...alias, email: "other@brand.test" }, { ...alias, replyTo: 1 }]) {
      const prefs = accountPrefs({ sendAs: [alias, invalid] } as AccountPrefs, "Me");
      expect(prefs.sendAs).toBeUndefined();
    }
    expect(accountPrefs({ sendAs: [alias] }, "Me").sendAs).toEqual([alias]);
    const broken = { sendAs: {}, aliasSignatures: true, defaultSender: 42 } as unknown as AccountPrefs;
    const prefs = accountPrefs(broken, "Me");
    expect(prefs.sendAs ?? prefs.aliasSignatures ?? prefs.defaultSender).toBeUndefined();
  });
});
