/**
 * Where a conversation opens: in the stack of the tab whose list it was tapped in, so Back returns to that list (the
 * Search tab's results, not the Inbox).
 */
export type ListTab = "mail" | "search";

export const READER_ROUTES = { mail: "/mail/[id]", search: "/search/[id]" } as const satisfies Record<ListTab, string>;

export function readerHref(tab: ListTab, id: string) {
  return { pathname: READER_ROUTES[tab], params: { id } };
}
