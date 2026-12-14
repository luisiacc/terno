import { isCategoryAction, separatesTabs, TAB_ACTION, TAB_CODE, type Account, type Category, type ThreadAction, type ThreadSummary, type Tab, type View } from "@terno/core";
import { PHONE_SWIPE_ACTS, RpcError, type PhoneSwipeAct } from "@terno/core/rpc";
import { t } from "@terno/i18n";
import { factsOf, leavesList, listingFolder, refusesFolder, sourceFolder, type FolderDrop } from "./folder-rules";
import { placeActions } from "./places";
import type { RpcLike } from "./rpc";

/**
 * Plan 397 (Neon's review, 6): what an act on conversations does to a list, and what it says, for every host: whether a
 * row stays in the list it was in (`staysInView`), how a row that stays looks at once (`patched`), and the snack's words
 * (`said`, the Undo's name). Moved from the web's `lib/actions.ts`, which keeps the stores and the snacks.
 */

/** Where a list is: the view, and what narrows it */
export interface ListPlace {
  view: View;
  /** one account's list (its Inbox, its folder) */
  accountId?: number | null;
  gmailTab?: Tab | null;
  categoryId: number | null;
  reviewCategoryId: number | null;
  folder: string | null;
  query: string;
  followups?: boolean;
  putAway?: boolean;
  /** plan 419: one of the phone's Inbox pills (absent: the plain Inbox, the desktop's) */
  inboxPart?: InboxPart;
}

/** plan 419: the Inbox without its newsletters, its newsletters (plan 439: in any tab but Social), or all of it (Gmail's tabs included) */
export type InboxPart = "main" | "newsletters" | "all";

/** The plain Inbox: no category, folder, tab or search (plan 86) */
export function inPlainInbox(s: ListPlace): boolean {
  return s.view === "inbox" && s.categoryId === null && s.reviewCategoryId === null && s.folder === null && !s.gmailTab && s.query.trim() === "";
}

/** Whether an act takes its rows out of the list it's done in (a search's results keep them: what they match is still them) */
export const actLeaves = (place: ListPlace, action: ThreadAction): boolean => !place.query.trim() && !staysInView(place, action);

/** Does a thread still belong in the current list after an action? */
export function staysInView(s: ListPlace, action: ThreadAction): boolean {
  // plans 218, 277: a deleted or spam conversation's follow-ups go: it leaves the Follow-ups list (archived, they stay)
  if (s.followups && (action === "trash" || action === "spam")) return false;
  // plan 282: back in the Inbox, or somewhere its placement no longer holds (Trash, Spam), it leaves Put away; archived
  // again it's where it was (nothing changed, it stays)
  if (s.putAway) return !(action === "trash" || action === "spam" || action === "moveToInbox" || action === "notSpam" || isCategoryAction(action));
  // plan 419: All holds every tab; a starred conversation is no newsletter. Plan 439: Newsletters hold every tab but Social
  if (s.inboxPart === "all" && isCategoryAction(action)) return true;
  if (s.inboxPart === "newsletters" && action === "star") return false;
  if (s.inboxPart === "newsletters" && isCategoryAction(action)) return action !== "toSocial";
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


/**
 * The rows an act holds in a list while it runs (`@terno/client/paged`'s holds). A patch's `key` says what it changes:
 * a newer patch with the same key takes its rows from an older one, a different key lays over it (Read, then Star).
 */
export interface ListHolds {
  hide(ids: readonly number[]): { end(): void; done(): void };
  patch(ids: readonly number[], change: (row: ThreadSummary) => ThreadSummary, key: string): { end(): void; done(): void };
}

/** What a host shows after an act: its words and the Undo, or what failed (with the Undo of what was done before it did) */
export interface ActSaid {
  done(text: string, undo: (() => Promise<unknown>) | null): void;
  failed(text: string, undo?: () => Promise<unknown>): void;
}

/** What an act's patch changes, for `ListHolds.patch`: read state, the star, or where the row is */
export function patchKey(action: ThreadAction): "read" | "star" | "place" {
  return action === "markRead" || action === "markUnread" ? "read" : action === "star" || action === "unstar" ? "star" : "place";
}

/** A row in a Gmail tab (or Outlook's Other) its account keeps apart from the Inbox (plan 86) */
export function inSeparateTab(t: { accountId?: number; tab?: number }, accounts: readonly Pick<Account, "id" | "kind" | "separateTabs">[]): boolean {
  if (!t.tab || t.accountId === undefined) return false;
  const account = accounts.find((a) => a.id === t.accountId);
  return !!account && separatesTabs(account);
}

/**
 * One conversation's acts by where it is, in the desktop's order and by its rules (`placeActions`): the way back (Not
 * spam from Spam, Restore from Trash, Move to Inbox from the archive or a tab kept apart), Archive, Delete, Spam. Never
 * both Move to Inbox and Not spam, which are different acts (Astra's step 2 review, 7).
 */
export function placeActionsOf(row: Pick<ThreadSummary, "id" | "inInbox" | "inSpam" | "inTrash"> & Partial<Pick<ThreadSummary, "accountId" | "tab">>, accounts: readonly Pick<Account, "id" | "kind" | "separateTabs">[]): { action: ThreadAction; restore: boolean }[] {
  const p = placeActions([{ ...row, inInbox: row.inInbox ?? true }], (r) => inSeparateTab(r, accounts))!;
  const out: { action: ThreadAction; restore: boolean }[] = [];
  if (p.notSpam.length) out.push({ action: "notSpam", restore: false });
  if (p.toInbox.length) out.push({ action: "moveToInbox", restore: p.restoreOnly });
  if (p.archive.length) out.push({ action: "archive", restore: false });
  if (p.trash.length) out.push({ action: "trash", restore: false });
  if (p.spam.length) out.push({ action: "spam", restore: false });
  return out;
}

/** Whether rows may be moved at all (to a category or a folder): none out of Trash or Spam (plan 127) */
export const movable = (rows: readonly ThreadSummary[]): boolean => rows.length > 0 && !factsOf(rows).disposed;

/**
 * Move to's categories for one conversation: every one but the one it's only in. A conversation in Bills and Travel may
 * move to Bills alone (the move is exclusive, and journals Travel's removal: Astra's step 2 review, 8).
 */
export const categoryTargets = <C extends Pick<Category, "id">>(row: Pick<ThreadSummary, "categoryIds">, categories: readonly C[]): C[] =>
  categories.filter((c) => !(row.categoryIds.length === 1 && row.categoryIds[0] === c.id));

/** Move to's folders: the account's own, not the one listed on screen (a move there would only clear the Inbox flag) */
export function folderTargetOk(rows: readonly ThreadSummary[], place: ListPlace, to: Pick<FolderDrop, "accountId" | "key">): boolean {
  const s = { accountId: place.accountId ?? null, folder: place.folder, query: place.query };
  return movable(rows) && !refusesFolder(factsOf(rows), to.accountId) && !listingFolder(s, to.accountId, to.key);
}

/** What an act did: failed (false), or done, and whether its rows left the list it was done from */
export type Acted = false | "left" | "stayed";

/**
 * Plan 397: an act on conversations as every list does it: the rows change at once (they leave, or change in place where
 * they stay: a search keeps its results), the backend acts, and the host says so with an Undo (one conversation's read
 * and star show in the row itself, as the desktop's). A failure puts the rows back and says why; an Undo puts them back
 * at once, and the backend's answer follows.
 */
export async function actOnThreads(rpc: RpcLike, rows: readonly ThreadSummary[], action: ThreadAction, place: ListPlace, list: ListHolds | null, say: ActSaid): Promise<Acted> {
  const ids = rows.map((r) => r.id);
  if (!ids.length) return false;
  const leaves = actLeaves(place, action);
  const held = list ? (leaves ? list.hide(ids) : list.patch(ids, (r) => patched(r, action), patchKey(action))) : null;
  try {
    const { undoId } = await rpc.call("threads.act", { threadIds: ids, action });
    held?.done();
    // the phone has no keyboard Undo: an act that changed mail always says so with its Undo, read and star too, whose
    // Undo is exact where a toggle isn't (it marks only the newest message unread: Astra's step 2 review, 3)
    if (SNACK_ALWAYS.has(action) || ids.length > 1 || undoId !== null) {
      say.done(said(action, ids.length), undoId === null ? null : async () => {
        held?.end();
        return rpc.call("threads.undo", { undoId });
      });
    }
    return leaves ? "left" : "stayed";
  } catch (error) {
    held?.end();
    say.failed(t("actions.failed", { error: error instanceof Error ? error.message : String(error) }));
    return false;
  }
}

/** plan 455: what each way's swipe was set to (the phone's settings); a side left out is today's */
export interface SwipeChoices {
  right?: string;
  left?: string;
}

const SWIPE_DEFAULT = { right: "read", left: "archive" } as const satisfies Record<"right" | "left", PhoneSwipeAct>;

/** what a way's swipe does as this build reads its setting: a value a newer build wrote, or none, is its default (plan 267) */
export const swipeChoice = (value: string | undefined, way: "right" | "left"): PhoneSwipeAct => ((PHONE_SWIPE_ACTS as readonly string[]).includes(value ?? "") ? (value as PhoneSwipeAct) : SWIPE_DEFAULT[way]);

/**
 * A row's swipe acts, leading (a swipe right) and trailing (left), by what each way was set to and where the row is
 * (plans 397, 455): Read or Unread and Star or Unstar by its state; Archive, or Delete once it's out of the Inbox (today's,
 * plan 399); Delete, as the menu's, in Spam too. Where an act isn't offered it's the way back: in Trash, Restore; in Spam,
 * Archive is Not spam. `none` is no act: that way doesn't swipe.
 */
export function swipeActs(row: Pick<ThreadSummary, "unread" | "starred" | "inInbox" | "inSpam" | "inTrash">, choices: SwipeChoices = {}): { leading: ThreadAction | null; trailing: ThreadAction | null } {
  const where = row.inTrash ? "trash" : row.inSpam ? "spam" : row.inInbox === false ? "archive" : "inbox";
  const act = (choice: PhoneSwipeAct): ThreadAction | null => {
    if (choice === "none") return null;
    if (choice === "read") return row.unread ? "markRead" : "markUnread";
    if (choice === "star") return row.starred ? "unstar" : "star";
    if (where === "trash") return "moveToInbox";
    if (choice === "trash") return "trash";
    if (where === "spam") return "notSpam";
    return where === "inbox" ? "archive" : "trash";
  };
  return { leading: act(swipeChoice(choices.right, "right")), trailing: act(swipeChoice(choices.left, "left")) };
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Plan 397: Move to a category, as the desktop's picker (`categories.moveThreads`, the move's Undo through
 * `categorize.undo`). A row leaves a category's list for another, and the Inbox for a category it hides.
 */
export async function moveToCategory(rpc: RpcLike, rows: readonly ThreadSummary[], to: Pick<Category, "id" | "name" | "showInInbox">, place: ListPlace, list: ListHolds | null, say: ActSaid): Promise<Acted> {
  const ids = rows.map((r) => r.id);
  if (!ids.length) return false;
  const leaves = !place.query.trim() && ((place.categoryId !== null && place.categoryId !== to.id) || (inPlainInbox(place) && !to.showInInbox));
  const held = list ? (leaves ? list.hide(ids) : list.patch(ids, (r) => ({ ...r, categoryIds: [to.id] }), "category")) : null;
  try {
    const { batchId } = await rpc.call("categories.moveThreads", { to: to.id, threadIds: ids, source: "picker" });
    held?.done();
    say.done(t("category.filed.moved", { count: ids.length, category: to.name }), async () => {
      held?.end();
      return rpc.call("categorize.undo", { batchId });
    });
    return leaves ? "left" : "stayed";
  } catch (error) {
    held?.end();
    say.failed(t("category.moveFailed", { error: errorText(error) }));
    return false;
  }
}

/**
 * Plan 397: Move to one of the account's own folders, as the desktop's (`folders.moveThreads`, plan 127): only rows of
 * that account, and not from Trash or Spam (`refusesFolder`, said by the menu that offers it). A row the backend keeps in
 * the Inbox (a category shown there) stays there.
 */
export async function moveToFolder(rpc: RpcLike, rows: readonly ThreadSummary[], to: FolderDrop, place: ListPlace, categories: readonly Pick<Category, "id" | "showInInbox">[], list: ListHolds | null, say: ActSaid): Promise<Acted> {
  const ids = rows.map((r) => r.id);
  if (!ids.length || !folderTargetOk(rows, place, to)) return false;
  const s = { accountId: place.accountId ?? null, folder: place.folder, query: place.query, view: place.view };
  const leaving = rows.filter((r) => leavesList(s, r, categories, to.key)).map((r) => r.id);
  const hidden = list && leaving.length ? list.hide(leaving) : null;
  try {
    const r = await rpc.call("folders.moveThreads", { accountId: to.accountId, folder: to.key, from: sourceFolder(s, to), threadIds: ids });
    hidden?.done();
    const undoId = r.undoId;
    say.done(t("folder.move.done", { count: ids.length, folder: to.name }), undoId === null ? null : async () => {
      hidden?.end();
      return rpc.call("threads.undo", { undoId });
    });
    return leaving.length ? "left" : "stayed";
  } catch (error) {
    hidden?.end();
    // stored, then failed after (its Inbox pin): the backend gives the move's Undo with the error (Astra's step 2 review, 5)
    const partial = error instanceof RpcError ? (error.details as { undoId?: number } | undefined)?.undoId : undefined;
    const text = t("folder.move.failed", { folder: to.name, error: errorText(error) });
    if (typeof partial === "number") say.failed(text, () => rpc.call("threads.undo", { undoId: partial }));
    else say.failed(text);
    return false;
  }
}
