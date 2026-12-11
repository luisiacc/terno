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
