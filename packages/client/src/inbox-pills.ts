import { hasTab, inAllInbox, separatesTabs, type Account, type InboxPart, type Tab } from "@terno/core";

/**
 * Plans 419, 576: the Inbox's pills, the phone's and the desktop's: the Inbox less its newsletters (the phone's Inbox,
 * the desktop's Important), Newsletters, Gmail's Promotions, and all of it (All). Plan 591: the desktop's Lumen has From
 * people too (`people`): all of it, with the quick filter of that name.
 */
export type InboxPill = "main" | "people" | "newsletters" | "promotions" | "all";
export const INBOX_PILLS = ["main", "people", "newsletters", "promotions", "all"] as const satisfies readonly InboxPill[];
export const isInboxPill = (v: unknown): v is InboxPill => (INBOX_PILLS as readonly unknown[]).includes(v);

/** A pill's list, as `threads.list` and a view's `threadScope` take it: Promotions is the tab less its newsletters (plan 439) */
export const pillWhere = (pill: InboxPill): { part: InboxPart; tab?: Tab } => (pill === "promotions" ? { tab: "promotions", part: "main" } : { part: pill === "people" ? "all" : pill });

/** A pill's place, as the shared list rules read it (`staysInView`, `inPlainInbox`): Promotions is the tab's */
export const pillPlace = (pill: InboxPill): { gmailTab?: Tab; inboxPart?: InboxPart } => (pill === "promotions" ? { gmailTab: "promotions" } : { inboxPart: pill === "people" ? "all" : pill });

/**
 * The accounts a provider's tab across accounts covers, as the backend resolves them (`inbox-parts.ts`'s `tabAccounts`):
 * those in scope (`ids`: one account or a space's; null: all accounts', less those kept out of that Inbox, plan 238) that
 * have the tab and separate their tabs. Promotions is a pill only while this isn't empty (Codex's critique of plan 576, 6:
 * an Outlook account separates only Other).
 */
export function tabAccountsIn<A extends Pick<Account, "id" | "kind" | "separateTabs" | "unified">>(accounts: readonly A[], ids: readonly number[] | null, tab: Tab): A[] {
  return accounts.filter((a) => (ids ? ids.includes(a.id) : inAllInbox(a)) && hasTab(a.kind, tab) && separatesTabs(a));
}
