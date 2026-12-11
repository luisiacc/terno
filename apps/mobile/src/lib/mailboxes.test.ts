import type { Account, Category, Counts, Folder } from "@terno/core";
import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import { beforeAll, describe, expect, it } from "vitest";
import { mailboxRows } from "./mailboxes";

const counts = { inboxUnread: 5, inboxUnreadByAccount: { 1: 2, 2: 3 }, categoryUnread: { 9: 4 }, categoryTotal: {}, categorySuggestions: {}, folderUnread: { "2:Label_1": 1 } } as unknown as Counts;
const account = (id: number, email: string) => ({ id, email, displayName: "", color: "rose" }) as unknown as Account;

describe("Mailboxes (plan 377)", () => {
  beforeAll(() => setLocale("en", en));

  it("one account: its Inbox, the places with Drafts after Sent, categories, its folders", () => {
    const rows = mailboxRows({ accounts: [account(1, "a@x.example")], categories: [{ id: 9, name: "Bills", position: 0, color: "lime" } as Category], folders: [], counts });
    expect(rows.map((r) => r.label)).toEqual(["Inbox", "Starred", "Sent", "Drafts", "Archive", "Spam", "Trash", "Categories", "Bills"]);
    expect(rows[0]).toMatchObject({ count: 5, open: { view: "inbox" } });
    expect(rows.at(-1)).toMatchObject({ count: 4, open: { view: "inbox", categoryId: "9" } });
  });

  it("several accounts: All Inboxes, then each one's, and each one's folders under its name", () => {
    const folders = [
      { accountId: 2, key: "Label_1", path: ["Work"], selectable: true },
      { accountId: 2, key: "Group", path: ["Clients"], selectable: false },
      { accountId: 2, key: "Label_2", path: ["Clients", "Acme"], selectable: true },
    ] as Folder[];
    const rows = mailboxRows({ accounts: [account(1, "a@x.example"), account(2, "b@x.example")], categories: [], folders, counts });
    expect(rows.slice(0, 3).map((r) => r.label)).toEqual(["All Inboxes", "a@x.example", "b@x.example"]);
    expect(rows[4]!.label).toBe("Sent");
    expect(rows[5]!.label).toBe("Drafts");
    const tail = rows.slice(-4);
    expect(tail.map((r) => [r.kind, r.label])).toEqual([["header", "b@x.example"], ["header", "Clients"], ["box", "Acme"], ["box", "Work"]]);
    expect(tail[3]).toMatchObject({ count: 1, open: { view: "all", accountId: "2", folder: "Label_1" } });
  });
});
