import type { Account, Space } from "@terno/core";
import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("./space", () => ({ useSpace: () => ({}) }));
vi.mock("./mailbox-context", () => ({ useMailbox: () => ({ which: "mail" }) }));
const { chooseIn, mailAccount, mailScopeOf, namedReads } = await import("./mail-scope");

const account = (id: number, unified = true) => ({ id, email: `a${id}@x.example`, displayName: id === 2 ? "Studio" : "", unified }) as unknown as Account;
const work = { id: "w", name: "Work", accounts: [1, 2] } as Space;
const all = { space: null, ids: null, accounts: [account(1), account(2), account(3)] };
const inWork = { space: work, ids: [1, 2], accounts: [account(1), account(2)] };

describe("plan 419 §1: the Mail tab's scope", () => {
  beforeAll(() => setLocale("en", en));

  it("opens on all accounts, or the Space shown; an account chosen narrows every read to it", () => {
    expect(mailScopeOf(all, null)).toMatchObject({ accountId: null, ids: null, reads: {}, label: "All accounts", choice: { kind: "all" } });
    expect(mailScopeOf(inWork, null)).toMatchObject({ accountId: null, ids: [1, 2], reads: { accounts: [1, 2] }, label: "Work", choice: { kind: "space", id: "w" } });
    expect(mailScopeOf(all, 2)).toMatchObject({ accountId: 2, ids: [2], reads: { accountId: 2 }, label: "Studio", choice: { kind: "account", id: 2 } });
  });

  it("an account gone, or outside the Space now, is no choice", () => {
    expect(mailScopeOf(all, 9).choice).toEqual({ kind: "all" });
    expect(mailScopeOf(inWork, 3).choice).toEqual({ kind: "space", id: "w" });
  });

  it("a lone account kept out of all accounts' Inbox opens on its own (Astra's step 2 review, 11)", () => {
    expect(mailScopeOf({ space: null, ids: null, accounts: [account(4, false)] }, null)).toMatchObject({ accountId: 4, reads: { accountId: 4 } });
  });

  it("All accounts leaves the Space; an account outside it leaves it first; a Space shows its accounts", () => {
    expect(chooseIn(inWork, { kind: "all" })).toEqual({ space: null, account: null });
    expect(chooseIn(all, { kind: "all" })).toEqual({ account: null });
    expect(chooseIn(inWork, { kind: "account", id: 3 })).toEqual({ space: null, account: 3 });
    expect(chooseIn(inWork, { kind: "account", id: 2 })).toEqual({ account: 2 });
    expect(chooseIn(all, { kind: "space", id: "w" })).toEqual({ space: "w", account: null });
    expect(chooseIn(inWork, { kind: "space", id: "w" })).toEqual({ account: null });
  });

  it("a choice is the mailbox's it was made in: the sample mail's account 2 isn't yours", () => {
    mailAccount.set("demo", 2);
    expect(mailAccount.of("demo")).toBe(2);
    expect(mailAccount.of("mail")).toBeNull();
    mailAccount.set("mail", null);
    expect(mailAccount.of("demo")).toBeNull();
  });

  it("Back from Ask selects Inbox again without changing the account", () => {
    mailAccount.set("demo", 2);
    const before = mailAccount.opens();
    mailAccount.open("demo");
    expect(mailAccount.of("demo")).toBe(2);
    expect(mailAccount.opens()).toBe(before + 1);
    // Back in the other mailbox has no account of its own and must leave this choice alone.
    mailAccount.open("mail");
    expect(mailAccount.of("demo")).toBe(2);
    expect(mailAccount.of("mail")).toBeNull();
    mailAccount.open("mail", null);
    expect(mailAccount.of("demo")).toBeNull();
    mailAccount.set("demo", null);
  });

  it("a page naming its account reads it only while it's in the scope (Astra's review, 2)", () => {
    expect(namedReads(mailScopeOf(all, null), null)).toEqual({});
    expect(namedReads(mailScopeOf(all, null), 3)).toEqual({ accountId: 3 });
    expect(namedReads(mailScopeOf(inWork, null), 2)).toEqual({ accountId: 2 });
    // account 3 left the Space shown (or was removed): the folder's page reads nothing of it
    expect(namedReads(mailScopeOf(inWork, null), 3)).toBeNull();
  });
});

describe("every Mail page's Compose writes from the scope's account (Astra's review of plan 419, 3)", () => {
  it("none opens the composer on the default account", async () => {
    const { readdirSync, readFileSync } = await import("node:fs");
    const dir = new URL("../app/(tabs)/mail/", import.meta.url);
    const pages = readdirSync(dir).filter((f) => f.endsWith(".tsx") && !f.startsWith("_"));
    expect(pages.length).toBeGreaterThan(4);
    for (const f of pages) {
      const source = readFileSync(new URL(f, dir), "utf8");
      for (const m of source.matchAll(/<HeaderActions\s+compose=\{([^}]*\})\}/g)) expect([f, m[1]]).toEqual([f, expect.stringContaining("accountId")]);
    }
  });
});
