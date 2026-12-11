/**
 * Where a conversation opens: in the stack of the tab whose list it was tapped in, so Back returns to that list (the
 * Search tab's results, not the Inbox; What matters' feed, plan 375).
 */
export type ListTab = "mail" | "search" | "matters";

/** each tab's folder under app/: What matters' is a group, so its screens keep the root's URL */
export const TAB_DIRS = { mail: "mail", search: "search", matters: "(matters)" } as const satisfies Record<ListTab, string>;

export const READER_ROUTES = { mail: "/mail/[id]", search: "/search/[id]", matters: "/(matters)/[id]" } as const satisfies Record<ListTab, string>;

/** What matters' newsletters page (the digest), in its own stack */
export const NEWSLETTERS_ROUTE = "/(matters)/newsletters";

export function readerHref(tab: ListTab, id: string) {
  return { pathname: READER_ROUTES[tab], params: { id } };
}

/** Plan 377: one mailbox's list in the Mail tab (a view, an account's, a category's, a folder's) */
export const MAILBOX_ROUTE = "/mail/list";

export interface MailboxParams {
  view: "inbox" | "starred" | "sent" | "archive" | "spam" | "trash" | "all";
  title: string;
  accountId?: string;
  categoryId?: string;
  folder?: string;
  /** shown without the push's motion: the Inbox put over Mailboxes as the tab opens */
  instant?: "1";
}

export function mailboxHref(params: MailboxParams) {
  return { pathname: MAILBOX_ROUTE, params: { ...params } };
}

/** Plan 377: the Mail tab's drafts */
export const DRAFTS_ROUTE = "/mail/drafts";
