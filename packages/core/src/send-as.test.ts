import { describe, expect, it } from "vitest";
import { accountPrefs, nativePrefs, type AccountPrefs } from "./types";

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

describe("stored SMTP connections", () => {
  const first = { id: "5d884ad2-196f-4640-ad9d-1dbcc685c71e", email: "team@brand.test", name: "Team", preset: "smtp2go" };
  const second = { ...first, id: "5d884ad2-196f-4640-ad9d-1dbcc685c71f", connectionId: first.id, email: "help@brand.test" };
  const read = (...senders: unknown[]) => nativePrefs(JSON.stringify(senders)).nativeSenders;

  it("keeps the original connection after its first address leaves and drops private fields", () => {
    expect(read({ ...second, host: "smtp.example.test", password: "synthetic", user: "team" })).toEqual([second]);
    expect(read(first, second)).toEqual([first, second]);
  });

  it("rejects malformed connections, chained references and conflicting provider metadata", () => {
    expect(read({ ...second, connectionId: "" })).toBeUndefined();
    expect(read({ ...second, preset: "toString" })).toBeUndefined();
    expect(read(first, { ...second, preset: "cloudflare" })).toBeUndefined();
    expect(read({ ...first, connectionId: second.id }, second)).toBeUndefined();
  });
});
