/**
 * Plan 579: the pill each Inbox was left on (every account's, a space's, an account's), on this device and across
 * launches, as each mailbox's quick filter is (`lib/unread-filter`). What's shown is `AppState.inboxPill`; `setApp` takes
 * it from here on the way into an Inbox.
 */
import { isInboxPill, type InboxPill } from "@terno/client/inbox-pills";
import { readStorage, writeStorage } from "~/lib/storage";

export const PILLS_KEY = "terno:inbox-pills";
/** Inboxes kept, newest last */
export const MAX_PILLS = 200;

export type InboxPills = ReadonlyMap<string, InboxPill>;
interface Inbox {
  accountId: number | null;
  spaceId: string | null;
}

/** An account's Inbox is the same one in a space or out of it. */
export const pillKey = (s: Inbox): string => (s.accountId !== null ? `account:${s.accountId}` : s.spaceId !== null ? `space:${s.spaceId}` : "all");

/** The pill an Inbox was left on; one never chosen is Important. */
export const pillAt = (s: Inbox & { inboxPills: InboxPills }): InboxPill => s.inboxPills.get(pillKey(s)) ?? "main";

/** The memory with this Inbox's pill (newest last), or without it. */
export function withPill(pills: InboxPills, s: Inbox, pill: InboxPill | null): InboxPills {
  const key = pillKey(s);
  if (pill === null ? !pills.has(key) : pills.get(key) === pill) return pills;
  const next = new Map(pills);
  next.delete(key);
  if (pill !== null) next.set(key, pill);
  return new Map([...next].slice(-MAX_PILLS));
}

export function loadPills(): InboxPills {
  try {
    const v: unknown = JSON.parse(readStorage(PILLS_KEY) ?? "[]");
    return Array.isArray(v) ? new Map(v.filter((p): p is [string, InboxPill] => Array.isArray(p) && p.length === 2 && typeof p[0] === "string" && p[0].length <= 200 && isInboxPill(p[1])).slice(-MAX_PILLS)) : new Map();
  } catch {
    return new Map();
  }
}

export const savePills = (pills: InboxPills): void => writeStorage(PILLS_KEY, pills.size ? JSON.stringify([...pills]) : null);
