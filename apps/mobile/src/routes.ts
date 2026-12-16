import type { ListPlace } from "@terno/client/thread-actions";
import { dayStart } from "@terno/client/calendar/view";
import { TABS, VIEWS, type Tab } from "@terno/core";
/**
 * Where a conversation opens: in the stack of the tab whose list it was tapped in, so Back returns to that list (Search's
 * results, not the Inbox; What matters' feed, plan 375; an Ask source, plan 431).
 */
export type ListTab = "mail" | "matters" | "ask";

/** each tab's folder under app/: What matters' is a group, so its screens keep the root's URL */
export const TAB_DIRS = { mail: "mail", matters: "(matters)", ask: "ask" } as const satisfies Record<ListTab, string>;

export const READER_ROUTES = { mail: "/mail/[id]", matters: "/(matters)/[id]", ask: "/ask/[id]" } as const satisfies Record<ListTab, string>;

/** a person's page in each tab's stack (a sender held in a conversation opens there: the owner, 2026-12-12) */
export const PERSON_ROUTES = { mail: "/mail/person", matters: "/(matters)/person", ask: "/ask/person" } as const satisfies Record<ListTab, string>;

/**
 * A person's page (plan 397 §5), in the stack of `tab`: by their address, their name to show while it loads. Both go as
 * hex, as a folder's key does: the router decodes a param twice, so "sales%41@x" came back as
 * "salesA@x", another person (Astra's step 5 review, 1).
 */
export function personHref(email: string, name: string, tab: ListTab) {
  return { pathname: PERSON_ROUTES[tab], params: { email: hexParam(email), name: hexParam(name) } } as const;
}

/** The person a page was opened for, as `personHref` wrote it; null for a route that isn't one */
export function personOfParams(params: { email?: string; name?: string }): { email: string; name: string } | null {
  const email = params.email === undefined ? null : textOfHex(params.email);
  if (!email || email.length > 320) return null;
  return { email, name: (params.name !== undefined ? textOfHex(params.name) : null) ?? "" };
}

/** Plan 382: New Category… for a conversation: Settings' page, which files it there once made */
export const newCategoryHref = (threadId: number) => ({ pathname: "/settings/new-category", params: { thread: String(threadId) } }) as const;

/** What matters' newsletters page (the digest), in its own stack */
export const NEWSLETTERS_ROUTE = "/(matters)/newsletters";

/**
 * A conversation in a tab's stack; `from`: the list it was opened from, so the reader acts as that list does (a move
 * names the folder it leaves, and the reader goes back only when the conversation left the list: Astra's step 3
 * review, 5). `message`: the one to open at (an Ask source's: Astra's review of plan 380 steps 5 and 6, 5).
 */
export function readerHref(tab: ListTab, id: string, from?: ListPlace, message?: number) {
  return { pathname: READER_ROUTES[tab], params: { id, ...(from ? { from: hexParam(JSON.stringify(from)) } : {}), ...(message !== undefined ? { message: String(message) } : {}) } };
}

/** The message a reader was asked to open at, as `readerHref` wrote it; null for none, or a param that isn't one */
export function messageOfParam(param: string | undefined): number | null {
  const id = param === undefined ? NaN : Number(param);
  return Number.isInteger(id) && id > 0 ? id : null;
}

/** The list a reader was opened from, as `readerHref` wrote it; null for a param that isn't one */
export function placeOfParam(param: string | undefined): ListPlace | null {
  const text = param === undefined ? null : textOfHex(param);
  if (text === null) return null;
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof v !== "object" || v === null) return null;
  const o = v as Record<string, unknown>;
  const id = (x: unknown) => x === null || x === undefined || (typeof x === "number" && Number.isInteger(x) && x > 0);
  const str = (x: unknown, max: number) => typeof x === "string" && x.length <= max;
  if (!(VIEWS as readonly unknown[]).includes(o.view) || !str(o.query, 1000) || !(o.folder === null || str(o.folder, 1000)) || !id(o.categoryId) || !id(o.reviewCategoryId) || !id(o.accountId)) return null;
  if (!(o.gmailTab === undefined || o.gmailTab === null || (TABS as readonly unknown[]).includes(o.gmailTab))) return null;
  return {
    view: o.view as ListPlace["view"],
    query: o.query as string,
    folder: (o.folder as string | null) ?? null,
    categoryId: (o.categoryId as number | null | undefined) ?? null,
    reviewCategoryId: (o.reviewCategoryId as number | null | undefined) ?? null,
    ...(o.accountId != null ? { accountId: o.accountId as number } : {}),
    ...(o.gmailTab != null ? { gmailTab: o.gmailTab as ListPlace["gmailTab"] } : {}),
    ...(o.followups === true ? { followups: true } : {}),
    ...(o.putAway === true ? { putAway: true } : {}),
    ...(o.inboxPart === "main" || o.inboxPart === "newsletters" || o.inboxPart === "all" ? { inboxPart: o.inboxPart } : {}),
  };
}

/** Plan 475 stage 5: the Calendar tab (shown while Calendar is on here), on a day */
export const CALENDAR_ROUTE = "/calendar";
/** its event sheet: a new event, or one of its instances (an occurrence of a series by its key) */
export const CALENDAR_EVENT_ROUTE = "/calendar/event";

/** The Calendar tab on the day holding a moment (its local midnight); on today without one */
export function calendarHref(at?: number) {
  return { pathname: CALENDAR_ROUTE, params: at === undefined ? {} : { day: String(dayStart(at)) } } as const;
}

/** The day a Calendar route was asked for, as `calendarHref` wrote it; null for none, or a param that isn't one */
export function dayOfParam(param: string | undefined): number | null {
  const ms = param === undefined ? NaN : Number(param);
  return Number.isSafeInteger(ms) ? dayStart(ms) : null;
}

/** Plan 397: one mailbox's list in the Mail tab (a view, an account's, a category's, a folder's) */
export const MAILBOX_ROUTE = "/mail/list";

export interface MailboxParams {
  view: "inbox" | "starred" | "sent" | "archive" | "spam" | "trash" | "all";
  title: string;
  accountId?: string;
  categoryId?: string;
  folder?: string;
  /** plan 419: a provider's label (Social, Other), of the account named or of the Mail scope's accounts that separate it */
  tab?: Tab;
}

export function mailboxHref(params: MailboxParams) {
  return { pathname: MAILBOX_ROUTE, params: { ...params, ...(params.folder !== undefined ? { folder: folderParam(params.folder) } : {}) } };
}

/**
 * A folder's key as a route param: its UTF-16 units in hex, which no URL decoding changes. The router decodes a param
 * once more as it reads it: an IMAP folder named "Work%2FQ4" came back as "Work/Q4", another folder (Astra's step 2
 * review, 2).
 */
export function folderParam(key: string): string {
  return hexParam(key);
}

/** The folder key a route param names, or null for a param that isn't one */
export function folderOfParam(param: string): string | null {
  return textOfHex(param);
}

function hexParam(text: string): string {
  let out = "";
  for (let i = 0; i < text.length; i++) out += text.charCodeAt(i).toString(16).padStart(4, "0");
  return out;
}

function textOfHex(param: string): string | null {
  if (!/^(?:[0-9a-f]{4})+$/.test(param)) return null;
  let out = "";
  for (let i = 0; i < param.length; i += 4) out += String.fromCharCode(parseInt(param.slice(i, i + 4), 16));
  return out;
}

/** Plan 397: the Mail tab's drafts */
export const DRAFTS_ROUTE = "/mail/drafts";

/** Plan 380 §7: the Mail tab's Follow-ups and To sort */
export const FOLLOWUPS_ROUTE = "/mail/followups";
export const TO_SORT_ROUTE = "/mail/to-sort";

/** Plan 431: the Ask tab's root (the conversation, or the way to Ask), and its past questions in its stack */
export const ASK_ROUTE = "/ask";
export const ASK_HISTORY_ROUTE = "/ask/history";

/** Plan 431: Search and People, pushed on the Mail tab's stack (from the bar's Search, and the Mail menu's People) */
export const SEARCH_ROUTE = "/mail/search";
export const PEOPLE_ROUTE = "/mail/people";

/** Plan 419 §3: the Mail scope's folders, each account's tree */
export const FOLDERS_ROUTE = "/mail/folders";
