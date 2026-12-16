import type { Account, Category, Counts, Folder, Space } from "@terno/core";
import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("./space", () => ({ useSpace: () => ({}) }));
vi.mock("./mailbox-context", () => ({ useMailbox: () => ({ which: "mail" }) }));
const { mailScopeOf } = await import("./mail-scope");
const { firstInbox, folderPageRows, menuSections, tabbedAccounts } = await import("./mailboxes");

const counts = { inboxUnread: 5, inboxUnreadByAccount: { 1: 2, 2: 3 }, categoryUnread: { 9: 4 }, categoryTotal: {}, categorySuggestions: {}, folderUnread: { "2:Label_1": 1 }, viewUnread: { "1:archive": 2, "2:spam": 6 }, tabUnread: { "2:social": 3, "2:promotions": 8 } } as unknown as Counts;
const account = (id: number, o: Partial<Account> = {}) => ({ id, email: `a${id}@x.example`, displayName: "", color: "rose", kind: "imap", unified: true, ...o }) as unknown as Account;
const gmail = account(2, { kind: "gmail" });
const accounts = [account(1), gmail];
const bills = { id: 9, name: "Bills", position: 0, color: "lime" } as Category;
const work = { id: "w", name: "Work", accounts: [1, 2] } as Space;
const scopeAll = { space: null, ids: null, accounts };
const input = (o: Partial<Parameters<typeof menuSections>[0]> = {}) => ({ accounts, spaces: [], categories: [bills], folders: [], allCounts: counts, counts, scope: mailScopeOf(scopeAll, null), ai: { followups: null, toSort: 0, people: false }, ...o });
const keys = (o?: Partial<Parameters<typeof menuSections>[0]>) => menuSections(input(o)).map((s) => [s.key, s.rows.map((r) => r.key)]);

describe("plan 419 §3: the Mail menu", () => {
  beforeAll(() => setLocale("en", en));

  it("the accounts and Spaces with their Inbox's unread, the scope ticked; the mailboxes; Social; the categories", () => {
    const sections = menuSections(input({ spaces: [work] }));
    expect(sections.map((s) => s.key)).toEqual(["scopes", "boxes", "labels", "categories"]);
    expect(sections[0]!.rows).toMatchObject([
      { key: "all", label: "All accounts", count: 5, chosen: true },
      { key: "s:w", label: "Work", icon: "spaces", count: 5, chosen: false, choice: { kind: "space", id: "w" } },
      { key: "a:1", label: "a1@x.example", mark: "rose", count: 2, chosen: false },
      { key: "a:2", count: 3, choice: { kind: "account", id: 2 } },
    ]);
    expect(sections[1]!.rows.map((r) => r.key)).toEqual(["inbox", "sent", "drafts", "starred", "archive", "spam", "trash"]);
    expect(sections[1]!.rows.find((r) => r.key === "spam")).toMatchObject({ count: 6, open: { view: "spam" } });
    expect(sections[2]!.rows).toMatchObject([{ key: "tab:social", label: "Social", count: 3, open: { view: "inbox", tab: "social" } }]);
    // plan 483: a category's list is its Inbox, as the desktop's (archived mail leaves it)
    expect(sections[3]!.rows).toMatchObject([{ label: "Bills", mark: "lime", count: 4, open: { view: "inbox", categoryId: "9" } }]);
  });

  it("one account chosen: it's ticked, its numbers, no Social for an account without the tab", () => {
    const scope = mailScopeOf(scopeAll, 1);
    const sections = menuSections(input({ scope }));
    expect(sections[0]!.rows.find((r) => r.kind === "scope" && r.chosen)?.key).toBe("a:1");
    expect(sections[1]!.rows.find((r) => r.key === "inbox")).toMatchObject({ count: 2 });
    expect(sections[1]!.rows.find((r) => r.key === "archive")).toMatchObject({ count: 2 });
    expect(sections.some((s) => s.key === "labels")).toBe(false);
  });

  it("Social only while its account separates its tabs (else its mail is in the Inbox)", () => {
    const off = [account(1), account(2, { kind: "gmail", separateTabs: false })];
    expect(keys({ accounts: off, scope: mailScopeOf({ space: null, ids: null, accounts: off }, null) }).some(([k]) => k === "labels")).toBe(false);
  });

  it("all accounts' labels and Promotions leave out an account kept out of that Inbox; chosen, it has them (Astra's review of plan 419, 8)", () => {
    const kept = [account(1), account(2, { kind: "gmail", unified: false }), account(3)];
    const all = mailScopeOf({ space: null, ids: null, accounts: kept }, null);
    expect(keys({ accounts: kept, scope: all }).some(([k]) => k === "labels")).toBe(false);
    expect(tabbedAccounts(all, "promotions")).toEqual([]);
    expect(tabbedAccounts(mailScopeOf({ space: null, ids: null, accounts: kept }, 2), "promotions").map((a) => a.id)).toEqual([2]);
  });

  it("one account and no Spaces: no choice of scope to make", () => {
    const one = [account(1)];
    expect(keys({ accounts: one, scope: mailScopeOf({ space: null, ids: null, accounts: one }, null) })[0]![0]).toBe("boxes");
  });

  it("plan 380 §7: Follow-ups while it lists something, with those late; To sort with suggestions waiting", () => {
    const boxes = (ai: { followups: { late: number; listed: number } | null; toSort: number }) => menuSections(input({ ai: { ...ai, people: false } }))[1]!.rows;
    expect(boxes({ followups: { late: 3, listed: 4 }, toSort: 8 }).map((r) => r.key)).toEqual(["inbox", "sent", "drafts", "followups", "starred", "archive", "toSort", "spam", "trash"]);
    expect(boxes({ followups: { late: 3, listed: 4 }, toSort: 8 }).find((r) => r.key === "followups")).toMatchObject({ count: 3, unread: false, open: "followups" });
    expect(boxes({ followups: { late: 0, listed: 0 }, toSort: 0 }).some((r) => r.key === "followups" || r.key === "toSort")).toBe(false);
  });

  it("plan 431: People after Follow-ups where AI features are offered, with no number; none where not", () => {
    const boxes = (people: boolean) => menuSections(input({ ai: { followups: { late: 1, listed: 2 }, toSort: 0, people } }))[1]!.rows;
    expect(boxes(true).map((r) => r.key)).toEqual(["inbox", "sent", "drafts", "followups", "people", "starred", "archive", "spam", "trash"]);
    expect(boxes(true).find((r) => r.key === "people")).toMatchObject({ kind: "box", label: "People", icon: "people", count: 0, unread: false, open: "people" });
    expect(boxes(false).some((r) => r.key === "people")).toBe(false);
  });

  it("Folders, last, when an account in scope has folders", () => {
    const folders = [{ accountId: 2, key: "Label_1", path: ["Work"], selectable: true }] as Folder[];
    expect(keys({ folders }).at(-1)).toEqual(["folders", ["folders"]]);
    expect(keys({ folders, scope: mailScopeOf(scopeAll, 1) }).some(([k]) => k === "folders")).toBe(false);
  });
});

describe("plan 419 §3: the Folders page", () => {
  it("each account's tree under its name; a folder that only groups others opens nothing", () => {
    const folders = [
      { accountId: 2, key: "Label_1", path: ["Work"], selectable: true },
      { accountId: 2, key: "Group", path: ["Clients"], selectable: false },
      { accountId: 2, key: "Label_2", path: ["Clients", "Acme"], selectable: true },
    ] as Folder[];
    const rows = folderPageRows(accounts, folders, counts);
    expect(rows.map((r) => [r.kind, r.label])).toEqual([["header", "a2@x.example"], ["folder", "Clients"], ["folder", "Acme"], ["folder", "Work"]]);
    expect(rows[1]).toMatchObject({ open: null, depth: 0 });
    expect(rows[2]).toMatchObject({ depth: 1 });
    expect(rows[3]).toMatchObject({ count: 1, open: { view: "all", accountId: "2", folder: "Label_1" } });
    expect(folderPageRows([gmail], folders, counts)[0]!.kind).toBe("folder");
  });

  it("the Inbox the Mail tab opens on: one account kept out of all accounts' has its own (Astra's step 2 review, 11)", () => {
    expect(firstInbox([account(2, { unified: false })])).toMatchObject({ view: "inbox", accountId: "2" });
    expect(firstInbox([account(1)]).accountId).toBeUndefined();
  });
});
