/**
 * Plan 419: the phone's Inbox pills. A part of the Inbox (view "inbox", no folder nor category):
 * - `main`: the plain Inbox less its newsletters; with a tab (plan 439), the tab less its newsletters (the Promotions pill);
 * - `newsletters`: the Inbox's newsletters alone, whatever tab they're in (plan 439: a newsletter Gmail files under
 *   Promotions is one), by a thread's `newsletter` fact, less what's starred, answered, Social, or from a sender kept out
 *   of the digest;
 * - `all`: every Inbox thread, Gmail's and Outlook's tabs and the newsletters included; hidden categories (plan 83) and
 *   accounts kept out of all accounts' Inbox (plan 238) still left out.
 * No part is today's plain Inbox, unchanged (the desktop's).
 */
export const INBOX_PARTS = ["main", "newsletters", "all"] as const;
export type InboxPart = (typeof INBOX_PARTS)[number];

/** Plan 419: unread conversations in each pill, with the lists' own predicates. */
export interface InboxPartCounts {
  main: number;
  newsletters: number;
  /** Gmail's Promotions of the scope's accounts that separate tabs, less its newsletters (0 when none does) */
  promotions: number;
  all: number;
}

/** Plan 419: the pills' counts, and whether Promotions is a pill at all (an account in scope has it and separates tabs). */
export interface InboxPartsResult extends InboxPartCounts {
  promotionsShown: boolean;
}
