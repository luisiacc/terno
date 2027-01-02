import { local } from "~/lib/storage";

/**
 * The list's quick filter (plan 12's unread filter, generalized in plan 15
 * to unread, with attachments and starred), like Mail's message filter: per
 * mailbox (a view, an account, a category), remembered across launches. A
 * search inherits the filter of the mailbox it searches in. The filter is
 * derived from the mailbox, never set by navigation, so every way of changing
 * mailbox (the sidebar, a sender search, boot) gets the right one.
 */
import type { InboxPill } from "@terno/client/inbox-pills";
import { inPlainInbox } from "@terno/client/thread-actions";
import { isListFilter, LIST_FILTERS, type ListFilter, type View } from "@terno/core";
import type { AppSettings } from "@terno/core/rpc";
import { designById } from "@terno/ui/designs/index";

export const STORAGE_KEY = "terno:list-filter";
/** plan 12's: the keys whose unread filter was on */
export const LEGACY_KEY = "terno:unread-filter";
/** keys kept, newest last (old mailboxes fall off) */
export const MAX_KEYS = 200;

export type ListFilters = ReadonlyMap<string, ListFilter>;

export interface Mailbox {
  view: View;
  accountId: number | null;
  categoryId: number | null;
  reviewCategoryId: number | null;
  /** plan 68: one of the account's own folders */
  folder?: string | null;
  /** plan 87: the Reminders list (never filtered) */
  reminders?: boolean;
  followups?: boolean;
  /** plan 282 */
  putAway?: boolean;
  /** plan 86: a Gmail account's Promotions or Social */
  gmailTab?: string | null;
}

/**
 * "inbox||", "inbox||7", "inbox|2|", a folder's "all|2||Work" (plan 68) and a Gmail tab's "inbox|2||~promotions" (plan 86).
 * Plan 483: a category's Archived is its Inbox's key: one mailbox shown two ways, so a filter holds across the switch.
 */
export const mailboxKey = (m: Mailbox): string => `${archivable(m) && m.view === "archive" ? "inbox" : m.view}|${m.accountId ?? ""}|${m.categoryId ?? ""}${m.folder ? `|${m.folder}` : m.gmailTab ? `|~${m.gmailTab}` : ""}`;

/** Plan 15's filters: what a backend that doesn't say (older than plan 17) knows. */
export const LEGACY_FILTERS: readonly ListFilter[] = ["unread", "attachments", "starred"];

/** The filters a backend says it knows, in the renderer's order; nothing said: plan 15's (Codex R12). */
export function supportedFilters(said: readonly unknown[] | undefined): readonly ListFilter[] {
  return said ? LIST_FILTERS.filter((f) => said.includes(f)) : LEGACY_FILTERS;
}

/**
 * Does a filter mean anything in this mailbox? Unread doesn't in Sent (plan 395: what you sent was never unread to you),
 * nor Starred in Starred. A search from there follows the same rule: it inherits the mailbox's filter (plan 12), and a
 * hidden one coming back in a search would filter what nothing on screen says is filtered.
 */
export function offersFilter(m: Pick<Mailbox, "view" | "folder">, filter: ListFilter): boolean {
  const view = m.folder ? null : m.view;
  return !(filter === "unread" && view === "sent") && !(filter === "starred" && view === "starred");
}

/** The filters this mailbox's controls offer, of those the backend knows, in their order (the header's, the palette's). */
export function offeredFilters(m: Pick<Mailbox, "view" | "folder">, supported: readonly ListFilter[]): ListFilter[] {
  return supported.filter((f) => offersFilter(m, f));
}

/** Plan 483: a category's list is its Inbox; can it show its Archived instead (a category, not its Review), its filter kept? */
export const archivable = (m: Partial<Pick<Mailbox, "categoryId" | "reviewCategoryId">>): boolean => m.categoryId != null && m.reviewCategoryId == null;

/** Plan 483: the list is a category's Archived (not a search from it: that looks everywhere in the category). */
export const inCategoryArchive = (m: Pick<Mailbox, "view"> & Partial<Pick<Mailbox, "categoryId" | "reviewCategoryId">> & { query?: string }): boolean =>
  archivable(m) && m.view === "archive" && !m.query?.trim();

/** Plan 591: From people is one of the Inbox's pills where the design's filters are chips (Lumen), and the backend knows it. */
export const offersPeoplePill = (s: { settings?: Pick<AppSettings, "design"> | null; supportedFilters?: readonly ListFilter[] }): boolean =>
  designById(s.settings?.design).variants.quickFilters === "chips" && (s.supportedFilters ?? LIST_FILTERS).includes("people");

/** The Inbox's pills are this list's (among the lists `activeFilter` filters at all), From people one of them. */
const byPeoplePill = (m: Mailbox & { query?: string } & Parameters<typeof offersPeoplePill>[0]): boolean =>
  inPlainInbox({ ...m, folder: m.folder ?? null, query: m.query ?? "" } as Parameters<typeof inPlainInbox>[0]) && offersPeoplePill(m);

/**
 * The current list's filter, if any. "Revisar" (a category's suggestions) and
 * Reminders are never filtered, and a remembered filter the backend doesn't
 * know reads as none (it would be refused), as does one the mailbox doesn't
 * offer (plan 395: an Unread remembered in Sent stops filtering with its switch). Plan 591: the From people pill is that filter,
 * and where there is one the filter is never on beside another pill (remembered from another style, or from before it).
 */
export function activeFilter(m: Mailbox & { listFilters: ListFilters; supportedFilters?: readonly ListFilter[]; actionPreview?: string | null; today?: boolean; people?: boolean; inboxPill?: InboxPill; query?: string; settings?: Pick<AppSettings, "design"> | null }): ListFilter | undefined {
  // plan 143: a preview shows every row Apply acts on, whatever All Mail's filter is
  const unfiltered = m.reviewCategoryId !== null || m.reminders || m.followups || m.putAway || m.today || m.people || m.actionPreview;
  const f = !unfiltered ? m.listFilters.get(mailboxKey(m)) : undefined;
  if ((m.inboxPill === "people" || f === "people") && !unfiltered && byPeoplePill(m)) return m.inboxPill === "people" ? "people" : undefined;
  return f && (m.supportedFilters ?? LIST_FILTERS).includes(f) && offersFilter(m, f) ? f : undefined;
}

/** Is the current list filtered to unread threads (the unread toggle's state, its "Filtered by" count)? */
export function isUnreadOnly(m: Mailbox & { listFilters: ListFilters }): boolean {
  return activeFilter(m) === "unread";
}

/** a mailbox key: short, or a folder's (plan 68, Codex R1: an IMAP path is up to 1,000 characters) */
const goodKey = (k: unknown): k is string => typeof k === "string" && k.length > 0 && k.length <= 1100;

/** What was stored: [key, filter] pairs, else nothing on (storage may be unavailable or hold anything). */
export function parseStored(raw: string | null): Map<string, ListFilter> {
  try {
    const v: unknown = raw === null ? [] : JSON.parse(raw);
    if (!Array.isArray(v)) return new Map();
    const pairs = v.filter((p): p is [string, ListFilter] => Array.isArray(p) && p.length === 2 && goodKey(p[0]) && isListFilter(p[1]));
    return new Map(pairs.slice(-MAX_KEYS).map(([k, f]) => [categoryInboxKey(k), f]));
  } catch {
    return new Map();
  }
}

/** Plan 483: a category's list was its All Mail ("all|account|category"), and is its Inbox: its filter goes with it. */
const categoryInboxKey = (k: string): string => (/^all\|\d*\|\d+$/.test(k) ? `inbox${k.slice(3)}` : k);

/** plan 12's list of keys whose unread filter was on */
export function parseLegacy(raw: string | null): Map<string, ListFilter> {
  try {
    const v: unknown = raw === null ? [] : JSON.parse(raw);
    if (!Array.isArray(v)) return new Map();
    return new Map(v.filter(goodKey).slice(-MAX_KEYS).map((k) => [categoryInboxKey(k), "unread" as const]));
  } catch {
    return new Map();
  }
}

/** The stored filters; the first time, plan 12's unread ones, carried over. */
export function loadListFilters(storage: Pick<Storage, "getItem"> | null = local()): Map<string, ListFilter> {
  try {
    const raw = storage?.getItem(STORAGE_KEY) ?? null;
    return raw === null ? parseLegacy(storage?.getItem(LEGACY_KEY) ?? null) : parseStored(raw);
  } catch {
    return new Map();
  }
}

/** The filters with `key` set to `filter` (newest last; past MAX_KEYS the oldest fall off), or cleared. */
export function withFilter(filters: ListFilters, key: string, filter: ListFilter | undefined): Map<string, ListFilter> {
  const next = new Map(filters);
  next.delete(key);
  if (filter) next.set(key, filter);
  return new Map([...next].slice(-MAX_KEYS));
}

export function saveListFilters(filters: ListFilters, storage: Pick<Storage, "setItem"> | null = local()): void {
  try {
    storage?.setItem(STORAGE_KEY, JSON.stringify([...filters]));
  } catch {
    // full or unavailable storage: the filter still applies for this session
  }
}
