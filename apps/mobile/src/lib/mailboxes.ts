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
 */
export type MailboxRow =
  | { kind: "header"; key: string; label: string }
  | { kind: "box"; key: string; label: string; icon: IconName | null; mark: { color: string; shape: "diamond" | "dot" } | null; count: number; open: MailboxParams | "drafts" | null; depth: number };

const PLACES = [
  ["starred", "view.starred", "starred"],
  ["sent", "view.sent", "sent"],
  ["archive", "view.archive", "archive"],
  ["spam", "view.spam", "spam"],
  ["trash", "view.trash", "trash"],
] as const;

/** The Inbox the Mail tab opens on: all accounts' when any is in it, else the one account's own (Astra's step 2 review, 11) */
export function firstInbox(accounts: readonly Account[]): MailboxParams {
  const lone = accounts.length === 1 && !inAllInbox(accounts[0]!) ? accounts[0]! : null;
  return lone ? { view: "inbox", title: t("view.inbox"), accountId: String(lone.id) } : { view: "inbox", title: t("view.inbox") };
}

export function mailboxRows(boot: { accounts: readonly Account[]; categories: readonly Category[]; folders: readonly Folder[]; counts: Counts }): MailboxRow[] {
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
  // Archive's and Spam's unread, every account's (Astra's step 2 review, 17)
  const unreadIn = (view: CountedView) => accounts.reduce((n, a) => n + (counts.viewUnread?.[viewRef(a.id, view)] ?? 0), 0);
  for (const [view, key, icon] of PLACES) rows.push({ kind: "box", key: view, label: t(key), icon, mark: null, count: view === "archive" || view === "spam" ? unreadIn(view) : 0, open: { view, title: t(key) }, depth: 0 });
  rows.splice(several ? accounts.length + 3 : 3, 0, { kind: "box", key: "drafts", label: t("mobile.drafts"), icon: "drafts", mark: null, count: 0, open: "drafts", depth: 0 });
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
