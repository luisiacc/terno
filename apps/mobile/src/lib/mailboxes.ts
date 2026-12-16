import { folderRows } from "@terno/client/folder-tree";
import { folderRef, hasTab, inAllInbox, separatesTabs, tabRef, viewRef, type Account, type Category, type CountedView, type Counts, type Folder, type Space, type Tab } from "@terno/core";
import { t } from "@terno/i18n";
import type { IconName } from "../ui/icon";
import type { MailboxParams } from "../routes";
import { accountName, type MailChoice, type MailScope } from "./mail-scope";

/**
 * Plan 419 §3: the Mail menu (Mailboxes ⌄) as sections of rows, apart from their drawing so a test reads them: the
 * accounts and Spaces to show, the mailboxes, the provider's labels (Social, Other), the categories and Folders, one row
 * to a line (the owner, 2026-12-12: two columns looked busier). An account's mark is a diamond, a category's a dot, as
 * on the desktop (plan 194). Plan 397 §2's Mailboxes screen, which listed the same places, is gone: the Mail tab opens
 * on the Inbox.
 */
export type MenuRow =
  | { kind: "scope"; key: string; label: string; icon: IconName | null; mark: string | null; count: number; chosen: boolean; choice: MailChoice }
  | { kind: "box"; key: string; label: string; icon: IconName | null; mark: string | null; count: number; unread: boolean; open: MailboxParams | Page }
  | { kind: "folders"; key: "folders"; label: string };

export interface MenuSection {
  key: string;
  /** a heading over the section; none for the last row on its own (Folders) */
  title: string | null;
  rows: MenuRow[];
}

/** a Mail tab page that isn't a mailbox's list: Drafts, (plan 380 §7) Follow-ups and To sort, and (plan 431) People */
export type Page = "drafts" | "followups" | "toSort" | "people";

/**
 * Plan 380 §7: the AI's two places, each shown only where it's offered: Follow-ups with the conversations late (null: not
 * offered), To sort with the suggestions waiting (shown only when there are some). Plan 385 §1 (Astra's review, 8):
 * Follow-ups shows only while its list has conversations (`listed`), and returns when one arrives. Plan 431: People where
 * AI features are offered (without them the backend has no page for anyone, plan 422).
 */
export interface AiPlaces {
  followups: { late: number; listed: number } | null;
  toSort: number;
  people: boolean;
}

/** The Inbox the Mail tab opens on: all accounts' when any is in it, else the one account's own (Astra's step 2 review, 11) */
export function firstInbox(accounts: readonly Account[]): MailboxParams {
  const lone = accounts.length === 1 && !inAllInbox(accounts[0]!) ? accounts[0]! : null;
  return lone ? { view: "inbox", title: t("view.inbox"), accountId: String(lone.id) } : { view: "inbox", title: t("view.inbox") };
}

export interface MenuInput {
  /** every account (an account outside the Space shown is still a choice: it leaves the Space) */
  accounts: readonly Account[];
  /** the Spaces a switch may go to (none while Spaces are off) */
  spaces: readonly Space[];
  categories: readonly Category[];
  folders: readonly Folder[];
  /** every account's counts (the accounts' and Spaces' rows) */
  allCounts: Counts;
  /** the scope's (the mailboxes' and categories' numbers) */
  counts: Counts;
  scope: MailScope;
  ai: AiPlaces;
}

/** the mailboxes, in order */
const PLACES = [
  ["inbox", "view.inbox", "inbox"],
  ["sent", "view.sent", "sent"],
  ["drafts", "mobile.drafts", "drafts"],
  ["followups", "followups.title", "later"],
  ["people", "people.title", "people"],
  ["starred", "view.starred", "starred"],
  ["archive", "view.archive", "archive"],
  ["toSort", "sidebar.toSort", "tag"],
  ["spam", "view.spam", "spam"],
  ["trash", "view.trash", "trash"],
] as const;

/** the provider's labels outside the pills (plan 86, 275): Social and Outlook's Other; Promotions is a pill */
const LABELS = [
  ["social", "view.tab.social"],
  ["other", "view.tab.other"],
] as const satisfies readonly (readonly [Tab, string])[];

export function menuSections(m: MenuInput): MenuSection[] {
  const { scope, counts } = m;
  const sections: MenuSection[] = [];
  // the accounts and Spaces: All accounts, each Space, each account, with its Inbox's unread
  const byAccount = m.allCounts.inboxUnreadByAccount;
  const chosen = scope.choice;
  const scopes: MenuRow[] = [];
  if (m.accounts.length > 1 || m.spaces.length) {
    scopes.push({ kind: "scope", key: "all", label: t("space.all"), icon: "inboxes", mark: null, count: m.allCounts.inboxUnread, chosen: chosen.kind === "all", choice: { kind: "all" } });
    for (const s of m.spaces) {
      const count = s.accounts.reduce((n, id) => n + (byAccount[id] ?? 0), 0);
      scopes.push({ kind: "scope", key: `s:${s.id}`, label: s.name, icon: "spaces", mark: null, count, chosen: chosen.kind === "space" && chosen.id === s.id, choice: { kind: "space", id: s.id } });
    }
    for (const a of m.accounts) scopes.push({ kind: "scope", key: `a:${a.id}`, label: accountName(a), icon: null, mark: a.color, count: byAccount[a.id] ?? 0, chosen: chosen.kind === "account" && chosen.id === a.id, choice: { kind: "account", id: a.id } });
    sections.push({ key: "scopes", title: t("mobile.mail.menu.accounts"), rows: scopes });
  }
  // the mailboxes, for the scope: Follow-ups only while it lists something, To sort only with suggestions waiting
  const unreadIn = (view: CountedView) => scope.accounts.reduce((n, a) => n + (counts.viewUnread?.[viewRef(a.id, view)] ?? 0), 0);
  const inboxCount = scope.accountId !== null ? (byAccount[scope.accountId] ?? 0) : counts.inboxUnread;
  const boxes: MenuRow[] = [];
  for (const [key, label, icon] of PLACES) {
    if (key === "followups" && !(m.ai.followups && m.ai.followups.listed > 0)) continue;
    if (key === "toSort" && !(m.ai.toSort > 0)) continue;
    if (key === "people" && !m.ai.people) continue;
    const open: MailboxParams | Page = key === "drafts" || key === "followups" || key === "toSort" || key === "people" ? key : { view: key, title: t(label) };
    const count = key === "inbox" ? inboxCount : key === "archive" || key === "spam" ? unreadIn(key) : key === "followups" ? m.ai.followups!.late : key === "toSort" ? m.ai.toSort : 0;
    // Follow-ups' and To sort's numbers aren't unread mail; People has none
    boxes.push({ kind: "box", key, label: t(label), icon, mark: null, count, unread: key !== "followups" && key !== "toSort" && key !== "people", open });
  }
  sections.push({ key: "boxes", title: t("mobile.mail.menu.mailboxes"), rows: boxes });
  // Social and Other, where an account in scope has it and separates its tabs (else its mail is in the Inbox)
  const labels: MenuRow[] = [];
  for (const [tab, label] of LABELS) {
    const own = tabbedAccounts(scope, tab);
    if (!own.length) continue;
    const count = own.reduce((n, a) => n + (counts.tabUnread?.[tabRef(a.id, tab)] ?? 0), 0);
    labels.push({ kind: "box", key: `tab:${tab}`, label: t(label), icon: tab === "social" ? "social" : "otherMail", mark: null, count, unread: true, open: { view: "inbox", title: t(label), tab } });
  }
  if (labels.length) sections.push({ key: "labels", title: t("mobile.mail.menu.labels"), rows: labels });
  // the categories: a category's list is its Inbox, as the desktop's (plan 483: archived mail leaves it; its count is the Inbox's)
  const categories = [...m.categories].sort((a, b) => a.position - b.position);
  if (categories.length)
    sections.push({
      key: "categories",
      title: t("sidebar.categories"),
      rows: categories.map((c) => ({ kind: "box", key: `c:${c.id}`, label: c.name, icon: null, mark: c.color, count: counts.categoryUnread[c.id] ?? 0, unread: true, open: { view: "inbox", title: c.name, categoryId: String(c.id) } })),
    });
  if (scope.accounts.some((a) => m.folders.some((f) => f.accountId === a.id))) sections.push({ key: "folders", title: null, rows: [{ kind: "folders", key: "folders", label: t("mobile.folders") }] });
  return sections;
}

/**
 * The scope's accounts a provider's tab (Promotions, Social, Other) is a list of: those with it that separate their tabs,
 * and, in all accounts', none kept out of that Inbox (plan 238), as the backend reads the list (Astra's review of plan
 * 419, 8). A Space or an account chosen names its own.
 */
export const tabbedAccounts = (scope: Pick<MailScope, "accounts" | "choice">, tab: Tab): Account[] =>
  scope.accounts.filter((a) => (scope.choice.kind !== "all" || inAllInbox(a)) && hasTab(a.kind, tab) && separatesTabs(a));

/** Plan 419 §3: a row of the Folders page: an account's name over its tree (none with one account), or a folder */
export type FolderRow = { kind: "header"; key: string; label: string } | { kind: "folder"; key: string; label: string; count: number; open: MailboxParams | null; depth: number };

/** The scope's accounts' folders, as Mailboxes drew them: the desktop's tree (Astra's step 2 review, 18) */
export function folderPageRows(accounts: readonly Account[], folders: readonly Folder[], counts: Counts): FolderRow[] {
  const rows: FolderRow[] = [];
  for (const a of accounts) {
    const tree = folderRows(folders, a.id);
    if (!tree.length) continue;
    if (accounts.length > 1) rows.push({ kind: "header", key: `h:${a.id}`, label: accountName(a) });
    for (const f of tree) {
      // a folder that only groups others (IMAP's \Noselect, a Gmail parent with no label of its own) is a row you can't open
      const open = !f.selectable || f.key === null ? null : { view: "all" as const, title: f.name, accountId: String(a.id), folder: f.key };
      rows.push({ kind: "folder", key: `f:${a.id}:${f.id}`, label: f.name, count: f.key !== null && f.selectable ? (counts.folderUnread?.[folderRef(a.id, f.key)] ?? 0) : 0, open, depth: f.depth });
    }
  }
  return rows;
}
