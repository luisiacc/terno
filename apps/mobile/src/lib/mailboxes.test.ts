import type { Account, Category, Counts, Folder } from "@terno/core";
import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import { beforeAll, describe, expect, it } from "vitest";
import { firstInbox, mailboxRows } from "./mailboxes";

const counts = { inboxUnread: 5, inboxUnreadByAccount: { 1: 2, 2: 3 }, categoryUnread: { 9: 4 }, categoryTotal: {}, categorySuggestions: {}, folderUnread: { "2:Label_1": 1 } } as unknown as Counts;
const account = (id: number, email: string, unified = true) => ({ id, email, displayName: "", color: "rose", unified }) as unknown as Account;

describe("Mailboxes (plan 377)", () => {
  beforeAll(() => setLocale("en", en));

  it("one account: its Inbox, the places with Drafts after Sent, categories, its folders", () => {
    const rows = mailboxRows({ accounts: [account(1, "a@x.example")], categories: [{ id: 9, name: "Bills", position: 0, color: "lime" } as Category], folders: [], counts });
    expect(rows.map((r) => r.label)).toEqual(["Inbox", "Starred", "Sent", "Drafts", "Archive", "Spam", "Trash", "Categories", "Bills"]);
    expect(rows[0]).toMatchObject({ count: 5, open: { view: "inbox" } });
    // a category's list is all its mail, archived too (Astra's step 2 review, 1)
    expect(rows.at(-1)).toMatchObject({ count: 4, open: { view: "all", categoryId: "9" } });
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
    expect(tail.map((r) => [r.kind, r.label])).toEqual([["header", "b@x.example"], ["box", "Clients"], ["box", "Acme"], ["box", "Work"]]);
    expect(tail[1]).toMatchObject({ open: null, depth: 0 });
    expect(tail[2]).toMatchObject({ depth: 1 });
    expect(tail[3]).toMatchObject({ count: 1, open: { view: "all", accountId: "2", folder: "Label_1" } });
  });

  it("plan 380 §7: Follow-ups and To sort before Archive, each only where it's offered; To sort only with some waiting", () => {
    const one = { accounts: [account(1, "a@x.example")], categories: [], folders: [], counts };
    expect(mailboxRows(one, { followups: 3, toSort: 8 }).map((r) => r.key).slice(0, 7)).toEqual(["inbox", "starred", "sent", "drafts", "followups", "toSort", "archive"]);
    expect(mailboxRows(one, { followups: 3, toSort: 8 }).find((r) => r.key === "toSort")).toMatchObject({ count: 8, open: "toSort" });
    expect(mailboxRows(one, { followups: null, toSort: 0 }).some((r) => r.key === "followups" || r.key === "toSort")).toBe(false);
    expect(mailboxRows(one, { followups: 0, toSort: 0 }).find((r) => r.key === "followups")).toMatchObject({ count: 0, open: "followups" });
  });

  describe("Astra's step 2 review", () => {
    it("11: one account, kept out of all accounts' Inbox, has its own as the Inbox, with its own count", () => {
      const solo = [account(2, "b@x.example", false)];
      expect(firstInbox(solo)).toMatchObject({ view: "inbox", accountId: "2" });
      expect(mailboxRows({ accounts: solo, categories: [], folders: [], counts })[0]).toMatchObject({ label: "Inbox", count: 3, open: { accountId: "2" } });
      expect(firstInbox([account(1, "a@x.example")]).accountId).toBeUndefined();
    });

    it("17: Archive and Spam count every account's unread", () => {
      const withViews = { ...counts, viewUnread: { "1:archive": 2, "2:archive": 5, "2:spam": 1 } } as Counts;
      const rows = mailboxRows({ accounts: [account(1, "a@x.example"), account(2, "b@x.example")], categories: [], folders: [], counts: withViews });
      expect(rows.find((r) => r.key === "archive")).toMatchObject({ count: 7 });
      expect(rows.find((r) => r.key === "spam")).toMatchObject({ count: 1 });
    });

    it("18: nested labels whose parents aren't labels sit under their own parents, drawn once", () => {
      const folders = [
        { accountId: 1, key: "L1", path: ["Clients", "Receipts"], selectable: true },
        { accountId: 1, key: "L2", path: ["Personal", "Receipts"], selectable: true },
      ] as Folder[];
      const rows = mailboxRows({ accounts: [account(1, "a@x.example")], categories: [], folders, counts }).slice(-5);
      expect(rows.map((r) => (r.kind === "box" ? [r.label, r.depth, r.open === null] : [r.label]))).toEqual([["Folders"], ["Clients", 0, true], ["Receipts", 1, false], ["Personal", 0, true], ["Receipts", 1, false]]);
    });
  });
});
