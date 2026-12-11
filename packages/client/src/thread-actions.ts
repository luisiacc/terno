import { isCategoryAction, TAB_ACTION, TAB_CODE, type ThreadAction, type ThreadSummary, type Tab, type View } from "@terno/core";
import { t } from "@terno/i18n";

/**
 * Plan 377 (Neon's review, 6): what an act on conversations does to a list, and what it says, for every host: whether a
 * row stays in the list it was in (`staysInView`), how a row that stays looks at once (`patched`), and the snack's words
 * (`said`, the Undo's name). Moved from the web's `lib/actions.ts`, which keeps the stores and the snacks.
 */

/** Where a list is: the view, and what narrows it */
export interface ListPlace {
  view: View;
  gmailTab?: Tab | null;
  categoryId: number | null;
  reviewCategoryId: number | null;
  folder: string | null;
  query: string;
  followups?: boolean;
  putAway?: boolean;
}

/** The plain Inbox: no category, folder, tab or search (plan 86) */
export function inPlainInbox(s: ListPlace): boolean {
  return s.view === "inbox" && s.categoryId === null && s.reviewCategoryId === null && s.folder === null && !s.gmailTab && s.query.trim() === "";
}

/** Does a thread still belong in the current list after an action? */
export function staysInView(s: ListPlace, action: ThreadAction): boolean {
  // plans 218, 277: a deleted or spam conversation's follow-ups go: it leaves the Follow-ups list (archived, they stay)
  if (s.followups && (action === "trash" || action === "spam")) return false;
  // plan 282: back in the Inbox, or somewhere its placement no longer holds (Trash, Spam), it leaves Put away; archived
  // again it's where it was (nothing changed, it stays)
  if (s.putAway) return !(action === "trash" || action === "spam" || action === "moveToInbox" || action === "notSpam" || isCategoryAction(action));
  // plan 86: a Gmail tab holds its own category only; the Inbox none of the tabs (Move to Inbox takes a thread out of them)
  if (isCategoryAction(action)) return s.gmailTab ? action === TAB_ACTION[s.gmailTab] : !(inPlainInbox(s) && (action === "toPromotions" || action === "toSocial" || action === "toOther"));
  if (action === "moveToInbox" && s.gmailTab) return false;
  const view = s.view;
  switch (action) {
    case "archive":
      return view === "all" || view === "archive" || view === "sent" || view === "starred";
    case "trash":
      return view === "trash";
    case "spam":
      return view === "spam";
    case "notSpam":
      return view !== "spam";
    case "moveToInbox":
      return view !== "trash" && view !== "spam" && view !== "archive";
    case "unstar":
      return view !== "starred";
    default:
      return true;
  }
}

/** What a snack says after an action (several threads: "· N conversations"). */
export const ACTION_DONE = {
  archive: "actions.done.archive",
  trash: "actions.done.trash",
  spam: "actions.done.spam",
  notSpam: "actions.done.inbox",
  moveToInbox: "actions.done.inbox",
  markRead: "actions.done.markRead",
  markUnread: "actions.done.markUnread",
  star: "actions.done.star",
  unstar: "actions.done.unstar",
  toPrimary: "actions.done.inbox",
  toPromotions: "actions.done.promotions",
  toSocial: "actions.done.social",
  toOther: "actions.done.other",
  // undo's own (never asked for by the UI)
  toUpdates: "actions.done.inbox",
  toForums: "actions.done.inbox",
  toNoCategory: "actions.done.inbox",
} as const satisfies Record<ThreadAction, string>;
/** In progress, for a scope action's snack ("Archiving 1,234 conversations"). */
export const ACTION_DOING = {
  archive: "actions.doing.archive",
  trash: "actions.doing.trash",
  spam: "actions.doing.spam",
  notSpam: "actions.doing.inbox",
  moveToInbox: "actions.doing.inbox",
  markRead: "actions.doing.markRead",
  markUnread: "actions.doing.markUnread",
  star: "actions.doing.star",
  unstar: "actions.doing.unstar",
  toPrimary: "actions.doing.inbox",
  toPromotions: "actions.doing.promotions",
  toSocial: "actions.doing.social",
  toOther: "actions.doing.other",
  toUpdates: "actions.doing.inbox",
  toForums: "actions.doing.inbox",
  toNoCategory: "actions.doing.inbox",
} as const satisfies Record<ThreadAction, string>;
/** What its Undo takes back, for a screen reader ("Undo archive"). */
export const ACTION_UNDO_NAME = {
  archive: "actions.undo.archive",
  trash: "actions.undo.trash",
  spam: "actions.undo.spam",
  notSpam: "actions.undo.inbox",
  moveToInbox: "actions.undo.inbox",
  markRead: "actions.undo.markRead",
  markUnread: "actions.undo.markUnread",
  star: "actions.undo.star",
  unstar: "actions.undo.unstar",
  toPrimary: "actions.undo.inbox",
  toPromotions: "actions.undo.promotions",
  toSocial: "actions.undo.social",
  toOther: "actions.undo.other",
  toUpdates: "actions.undo.inbox",
  toForums: "actions.undo.inbox",
  toNoCategory: "actions.undo.inbox",
} as const satisfies Record<ThreadAction, string>;
/** One thread's undo snack only for these (reads and stars show in the row itself); several threads always get one. */
export const SNACK_ALWAYS = new Set<ThreadAction>(["archive", "trash", "spam", "notSpam", "moveToInbox", "toPrimary", "toPromotions", "toSocial", "toOther"]);

/** The snack after an action: "Archived", or "Archived · 3 conversations" for several. */
export function said(action: ThreadAction, n: number): string {
  return n > 1 ? t("actions.doneCount", { action: t(ACTION_DONE[action]), count: n }) : t(ACTION_DONE[action]);
}

/** The optimistic row for an action that keeps it in the view. */
export function patched(t: ThreadSummary, action: ThreadAction): ThreadSummary {
  switch (action) {
    case "markRead":
      return { ...t, unread: false };
    case "markUnread":
      return { ...t, unread: true };
    case "star":
      return { ...t, starred: true };
    case "unstar":
      return { ...t, starred: false };
    // plan 64: a row a search keeps says where it went, as the stores will (db/actions.ts): trash keeps the
    // messages' spam flag and spam their trash flag (a thread in Trash stays there, and Trash wins over Spam)
    case "archive":
      return { ...t, inInbox: false };
    case "spam":
      return t.inTrash ? { ...t, hasSpam: true } : { ...t, inSpam: true, inInbox: false, hasSpam: true };
    case "trash":
      return { ...t, inTrash: true, inSpam: false, inInbox: false };
    case "notSpam":
      // still no sender icon until the backend's row says it isn't spam (plan 22)
      return { ...t, inSpam: false, hasSpam: false, inInbox: t.inTrash ? t.inInbox : true, spamHeld: t.inSpam || t.hasSpam || t.spamHeld || undefined };
    case "moveToInbox":
      // plan 86: out of Gmail's tabs too
      return { ...t, inSpam: false, inTrash: false, hasSpam: false, inInbox: true, tab: 0, spamHeld: t.inSpam || t.hasSpam || t.spamHeld || undefined };
    // plan 86: the tab it's in now (the stores decide for a thread with several senders)
    case "toPrimary":
      return { ...t, tab: 0 };
    case "toPromotions":
      return { ...t, tab: TAB_CODE.promotions };
    case "toSocial":
      return { ...t, tab: TAB_CODE.social };
    // plan 275: Outlook's Other
    case "toOther":
      return { ...t, tab: TAB_CODE.other };
    default:
      return t;
  }
}

