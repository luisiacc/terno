import type { Account, Category, Counts, Folder } from "@terno/core";
import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import { beforeAll, describe, expect, it } from "vitest";
import { firstInbox, mailboxRows, shownRows, type MailboxRow } from "./mailboxes";

const labelOf = (r: MailboxRow) => (r.kind === "more" ? "(more)" : r.label);

const counts = { inboxUnread: 5, inboxUnreadByAccount: { 1: 2, 2: 3 }, categoryUnread: { 9: 4 }, categoryTotal: {}, categorySuggestions: {}, folderUnread: { "2:Label_1": 1 } } as unknown as Counts;
const account = (id: number, email: string, unified = true) => ({ id, email, displayName: "", color: "rose", unified }) as unknown as Account;

describe("Mailboxes (plan 377)", () => {
  beforeAll(() => setLocale("en", en));

  it("one account: its Inbox, Starred, Show more over Sent, Drafts, Archive, Spam and Trash, categories, its folders", () => {
    const rows = mailboxRows({ accounts: [account(1, "a@x.example")], categories: [{ id: 9, name: "Bills", position: 0, color: "lime" } as Category], folders: [], counts });
    expect(rows.map(labelOf)).toEqual(["Inbox", "Starred", "(more)", "Sent", "Drafts", "Archive", "Spam", "Trash", "Categories", "Bills"]);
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
    expect(rows.slice(0, 8).map(labelOf)).toEqual(["All Inboxes", "a@x.example", "b@x.example", "Starred", "(more)", "Sent", "Drafts", "Archive"]);
    const tail = rows.slice(-4);
    expect(tail.map((r) => [r.kind, labelOf(r)])).toEqual([["header", "b@x.example"], ["box", "Clients"], ["box", "Acme"], ["box", "Work"]]);
    expect(tail[1]).toMatchObject({ open: null, depth: 0 });
    expect(tail[2]).toMatchObject({ depth: 1 });
    expect(tail[3]).toMatchObject({ count: 1, open: { view: "all", accountId: "2", folder: "Label_1" } });
  });

  it("plan 380 §7: Follow-ups and To sort, each only where it's offered; To sort only with some waiting", () => {
    const one = { accounts: [account(1, "a@x.example")], categories: [], folders: [], counts };
    expect(mailboxRows(one, { followups: { late: 3, listed: 4 }, toSort: 8 }).find((r) => r.key === "followups")).toMatchObject({ count: 3, open: "followups" });
    expect(mailboxRows(one, { followups: { late: 3, listed: 4 }, toSort: 8 }).find((r) => r.key === "toSort")).toMatchObject({ count: 8, open: "toSort" });
    expect(mailboxRows(one, { followups: null, toSort: 0 }).some((r) => r.key === "followups" || r.key === "toSort")).toBe(false);
    expect(mailboxRows(one, { followups: { late: 0, listed: 2 }, toSort: 0 }).find((r) => r.key === "followups")).toMatchObject({ count: 0, open: "followups" });
  });

  describe("plan 385 §1: Show more", () => {
    const one = { accounts: [account(1, "a@x.example")], categories: [{ id: 9, name: "Bills", position: 0, color: "lime" } as Category], folders: [], counts };

    it("is one group after Inbox, Starred, Follow-ups and To sort, before the categories, with both AI rows shown", () => {
      const rows = mailboxRows(one, { followups: { late: 1, listed: 2 }, toSort: 3 });
      expect(rows.map((r) => r.key)).toEqual(["inbox", "starred", "followups", "toSort", "more", "sent", "drafts", "archive", "spam", "trash", "h:categories", "c:9"]);
      expect(rows.filter((r) => r.kind === "box" && r.folded).map((r) => r.key)).toEqual(["sent", "drafts", "archive", "spam", "trash"]);
      expect(rows.find((r) => r.key === "drafts")).toMatchObject({ open: "drafts", icon: "drafts" });
    });

    it("folds its places, unread mail in them too, and shows them while open", () => {
      const withViews = { ...counts, viewUnread: { "1:archive": 2, "1:spam": 6 } } as Counts;
      const rows = mailboxRows({ ...one, counts: withViews }, { followups: null, toSort: 0 });
      expect(shownRows(rows, false).map((r) => r.key)).toEqual(["inbox", "starred", "more", "h:categories", "c:9"]);
      expect(shownRows(rows, true)).toEqual(rows);
      expect(rows.find((r) => r.key === "spam")).toMatchObject({ count: 6, folded: true });
    });

    it("Follow-ups hides while its list has no conversations, and comes back when one arrives (Astra's review, 8)", () => {
      expect(mailboxRows(one, { followups: { late: 0, listed: 0 }, toSort: 0 }).some((r) => r.key === "followups")).toBe(false);
      expect(mailboxRows(one, { followups: { late: 0, listed: 1 }, toSort: 0 }).some((r) => r.key === "followups")).toBe(true);
    });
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
      expect(rows.map((r) => (r.kind === "box" ? [r.label, r.depth, r.open === null] : [labelOf(r)]))).toEqual([["Folders"], ["Clients", 0, true], ["Receipts", 1, false], ["Personal", 0, true], ["Receipts", 1, false]]);
    });
  });
});
