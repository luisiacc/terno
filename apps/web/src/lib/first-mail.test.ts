import type { Account } from "@terno/core";
import { describe, expect, it } from "vitest";
import { mailAwaited } from "./first-mail";

const account = (id: number, lastSyncAt: number | null, unified = true) => ({ id, unified, syncState: { status: lastSyncAt === null ? "syncing" : "idle", lastSyncAt } }) as unknown as Account;
const at = (accounts: Account[], patch: object = {}) => mailAwaited({ accounts, accountId: null, view: "inbox", settings: null, spaces: [], spaceId: null, ...patch } as never);

describe("plan 498: what an empty mailbox waits for", () => {
  it("no account, or the mail of the accounts its list reads", () => {
    expect(at([])).toBe("noAccount");
    expect(at([account(1, null)])).toBe("arriving");
    expect(at([account(1, 5)])).toBeNull();
    expect([at([account(1, 5), account(2, null)], { accountId: 1 }), at([account(1, 5), account(2, null)], { accountId: 2 })]).toEqual([null, "arriving"]);
  });

  it("an account kept out of the all-accounts Inbox: not waited for there or in Sent, and it is in Archive (Codex's code review 5)", () => {
    const accounts = [account(1, 5), account(2, null, false)];
    expect((["inbox", "sent", "archive", "trash"] as const).map((view) => at(accounts, { view }))).toEqual([null, null, "arriving", "arriving"]);
    // every account kept out: an empty Inbox by choice, not a fresh install's
    expect(at([account(2, null, false)])).toBeNull();
  });

  it("a space waits for its own accounts", () => {
    const space = { spaces: [{ id: "work", name: "Work", accounts: [1] }, { id: "home", name: "Home", accounts: [2] }], settings: { useSpaces: true } };
    const accounts = [account(1, 5), account(2, null)];
    expect([at(accounts, { ...space, spaceId: "work" }), at(accounts, { ...space, spaceId: "home" })]).toEqual([null, "arriving"]);
  });
});
