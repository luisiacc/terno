import { folderRows } from "@terno/client/folder-tree";
import { folderRef, inAllInbox, viewRef, type Account, type Category, type CountedView, type Counts, type Folder } from "@terno/core";
import { t } from "@terno/i18n";
import type { IconName } from "../ui/icon";
import type { MailboxParams } from "../routes";

/**
 * Plan 377 §2: Mailboxes (design 03) as rows, apart from their drawing so a test reads them: the Inbox (all accounts' when
 * there are several, then each one's), the standard places, Drafts, the categories, then each account's own folders. An
 * account's mark is a diamond, a category's a dot, as on the desktop (plan 194). A box that `open`s nothing (null) is a
 * folder that only groups others.
 *
 * Plan 385 §1: the places used less (Sent, Drafts, Archive, Spam, Trash) are one group after Starred and the AI's rows,
 * `folded` under a "Show more" row (`more`); the screen shows them as the choice it remembers says (`shownRows`). Unread
 * mail in one never unfolds it (Spam's count least of all: spam triggers nothing).
 */
export type MailboxRow =
  | { kind: "header"; key: string; label: string }
  | { kind: "more"; key: "more" }
  | { kind: "box"; key: string; label: string; icon: IconName | null; mark: { color: string; shape: "diamond" | "dot" } | null; count: number; open: MailboxParams | Page | null; depth: number; folded?: true };

/** a Mail tab page that isn't a mailbox's list: Drafts, and (plan 380 §7) Follow-ups and To sort */
export type Page = "drafts" | "followups" | "toSort";

/**
 * Plan 380 §7: the AI's two places, each shown only where it's offered: Follow-ups with the conversations late (null: not
 * offered), To sort with the suggestions waiting (shown only when there are some). Plan 385 §1 (Astra's review, 8):
 * Follow-ups shows only while its list has conversations (`listed`, the current space's), and returns when one arrives.
 */
export interface AiPlaces {
  followups: { late: number; listed: number } | null;
  toSort: number;
}

/** the places folded under Show more, in their order; Starred stays out */
const FOLDED = [
  ["sent", "view.sent", "sent"],
  ["drafts", "mobile.drafts", "drafts"],
  ["archive", "view.archive", "archive"],
  ["spam", "view.spam", "spam"],
  ["trash", "view.trash", "trash"],
] as const;

/** The Inbox the Mail tab opens on: all accounts' when any is in it, else the one account's own (Astra's step 2 review, 11) */
export function firstInbox(accounts: readonly Account[]): MailboxParams {
  const lone = accounts.length === 1 && !inAllInbox(accounts[0]!) ? accounts[0]! : null;
  return lone ? { view: "inbox", title: t("view.inbox"), accountId: String(lone.id) } : { view: "inbox", title: t("view.inbox") };
}

export function mailboxRows(boot: { accounts: readonly Account[]; categories: readonly Category[]; folders: readonly Folder[]; counts: Counts }, ai: AiPlaces = { followups: null, toSort: 0 }): MailboxRow[] {
  const rows: MailboxRow[] = [];
  const { accounts, counts } = boot;
  const several = accounts.length > 1;
  // all accounts' Inbox leaves out those kept out of it (plan 356): with one account, kept out, its own is the Inbox
  const first = firstInbox(accounts);
  const own = first.accountId !== undefined ? Number(first.accountId) : null;
  rows.push({ kind: "box", key: "inbox", label: t(several ? "mobile.allInboxes" : "view.inbox"), icon: several ? "inboxes" : "inbox", mark: null, count: own === null ? counts.inboxUnread : (counts.inboxUnreadByAccount[own] ?? 0), open: first, depth: 0 });
  if (several) {
    for (const a of accounts) {
      rows.push({ kind: "box", key: `inbox:${a.id}`, label: a.displayName || a.email, icon: null, mark: { color: a.color, shape: "diamond" }, count: counts.inboxUnreadByAccount[a.id] ?? 0, open: { view: "inbox", title: a.displayName || a.email, accountId: String(a.id) }, depth: 1 });
    }
  }
  rows.push({ kind: "box", key: "starred", label: t("view.starred"), icon: "starred", mark: null, count: 0, open: { view: "starred", title: t("view.starred") }, depth: 0 });
  if (ai.followups && ai.followups.listed > 0) rows.push({ kind: "box", key: "followups", label: t("followups.title"), icon: "later", mark: null, count: ai.followups.late, open: "followups", depth: 0 });
  if (ai.toSort > 0) rows.push({ kind: "box", key: "toSort", label: t("sidebar.toSort"), icon: "tag", mark: null, count: ai.toSort, open: "toSort", depth: 0 });
  rows.push({ kind: "more", key: "more" });
  // Archive's and Spam's unread, every account's (Astra's step 2 review, 17)
  const unreadIn = (view: CountedView) => accounts.reduce((n, a) => n + (counts.viewUnread?.[viewRef(a.id, view)] ?? 0), 0);
  for (const [view, key, icon] of FOLDED) {
    const open = view === "drafts" ? "drafts" : { view, title: t(key) };
    rows.push({ kind: "box", key: view, label: t(key), icon, mark: null, count: view === "archive" || view === "spam" ? unreadIn(view) : 0, open, depth: 0, folded: true });
  }
  const categories = [...boot.categories].sort((a, b) => a.position - b.position);
  if (categories.length) {
    rows.push({ kind: "header", key: "h:categories", label: t("sidebar.categories") });
    // a category's list is all its mail, archived too, as the desktop's (Astra's step 2 review, 1)
    for (const c of categories) rows.push({ kind: "box", key: `c:${c.id}`, label: c.name, icon: null, mark: { color: c.color, shape: "dot" }, count: counts.categoryUnread[c.id] ?? 0, open: { view: "all", title: c.name, categoryId: String(c.id) }, depth: 0 });
  }
  for (const a of accounts) {
    // the desktop's tree (Astra's step 2 review, 18): a parent that isn't a folder is drawn once, as a heading over its own
    const tree = folderRows(boot.folders, a.id);
    if (!tree.length) continue;
    rows.push({ kind: "header", key: `h:${a.id}`, label: several ? a.displayName || a.email : t("mobile.folders") });
    for (const f of tree) {
      const key = `f:${a.id}:${f.id}`;
      // a folder that only groups others (IMAP's \Noselect, a Gmail parent with no label of its own) is a row you can't open
      if (!f.selectable || f.key === null) {
        rows.push({ kind: "box", key, label: f.name, icon: "folder", mark: null, count: 0, open: null, depth: f.depth });
        continue;
      }
      rows.push({ kind: "box", key, label: f.name, icon: "folder", mark: null, count: counts.folderUnread?.[folderRef(a.id, f.key)] ?? 0, open: { view: "all", title: f.name, accountId: String(a.id), folder: f.key }, depth: f.depth });
    }
  }
  return rows;
}

/** the rows the screen draws: the folded places only while Show more is open */
export const shownRows = (rows: readonly MailboxRow[], more: boolean): MailboxRow[] => (more ? [...rows] : rows.filter((r) => !(r.kind === "box" && r.folded)));
