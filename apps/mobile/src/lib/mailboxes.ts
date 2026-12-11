import { folderRef, type Account, type Category, type Counts, type Folder } from "@terno/core";
import { t } from "@terno/i18n";
import type { IconName } from "../ui/icon";
import type { MailboxParams } from "../routes";

/**
 * Plan 377 §2: Mailboxes (design 03) as rows, apart from their drawing so a test reads them: the Inbox (all accounts' when
 * there are several, then each one's), the standard places, Drafts, the categories, then each account's own folders. An
 * account's mark is a diamond, a category's a dot, as on the desktop (plan 194).
 */
export type MailboxRow =
  | { kind: "header"; key: string; label: string }
  | { kind: "box"; key: string; label: string; icon: IconName | null; mark: { color: string; shape: "diamond" | "dot" } | null; count: number; open: MailboxParams | "drafts"; depth: number };

const PLACES = [
  ["starred", "view.starred", "starred"],
  ["sent", "view.sent", "sent"],
  ["archive", "view.archive", "archive"],
  ["spam", "view.spam", "spam"],
  ["trash", "view.trash", "trash"],
] as const;

export function mailboxRows(boot: { accounts: readonly Account[]; categories: readonly Category[]; folders: readonly Folder[]; counts: Counts }): MailboxRow[] {
  const rows: MailboxRow[] = [];
  const { accounts, counts } = boot;
  const several = accounts.length > 1;
  rows.push({ kind: "box", key: "inbox", label: t(several ? "mobile.allInboxes" : "view.inbox"), icon: several ? "inboxes" : "inbox", mark: null, count: counts.inboxUnread, open: { view: "inbox", title: t("view.inbox") }, depth: 0 });
  if (several) {
    for (const a of accounts) {
      rows.push({ kind: "box", key: `inbox:${a.id}`, label: a.displayName || a.email, icon: null, mark: { color: a.color, shape: "diamond" }, count: counts.inboxUnreadByAccount[a.id] ?? 0, open: { view: "inbox", title: a.displayName || a.email, accountId: String(a.id) }, depth: 1 });
    }
  }
  for (const [view, key, icon] of PLACES) rows.push({ kind: "box", key: view, label: t(key), icon, mark: null, count: 0, open: { view, title: t(key) }, depth: 0 });
  rows.splice(several ? accounts.length + 3 : 3, 0, { kind: "box", key: "drafts", label: t("mobile.drafts"), icon: "drafts", mark: null, count: 0, open: "drafts", depth: 0 });
  const categories = [...boot.categories].sort((a, b) => a.position - b.position);
  if (categories.length) {
    rows.push({ kind: "header", key: "h:categories", label: t("sidebar.categories") });
    for (const c of categories) rows.push({ kind: "box", key: `c:${c.id}`, label: c.name, icon: null, mark: { color: c.color, shape: "dot" }, count: counts.categoryUnread[c.id] ?? 0, open: { view: "inbox", title: c.name, categoryId: String(c.id) }, depth: 0 });
  }
  for (const a of accounts) {
    const own = boot.folders.filter((f) => f.accountId === a.id).sort((x, y) => x.path.join("/").localeCompare(y.path.join("/")));
    if (!own.length) continue;
    rows.push({ kind: "header", key: `h:${a.id}`, label: several ? a.displayName || a.email : t("mobile.folders") });
    for (const f of own) {
      const name = f.path.at(-1) ?? f.key;
      const box: MailboxRow = { kind: "box", key: `f:${a.id}:${f.key}`, label: name, icon: "folder", mark: null, count: counts.folderUnread?.[folderRef(a.id, f.key)] ?? 0, open: { view: "all", title: name, accountId: String(a.id), folder: f.key }, depth: f.path.length - 1 };
      // a folder that only groups others (IMAP's \Noselect) is a heading of its own rows, never a list
      rows.push(f.selectable ? box : { kind: "header", key: box.key, label: name });
    }
  }
  return rows;
}
