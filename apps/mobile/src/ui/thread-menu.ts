import { addToCategory, inAllOf, removeFromCategory } from "@terno/client/categories";
import { folderRows } from "@terno/client/folder-tree";
import type { PagedThreads } from "@terno/client/paged";
import { actLeaves, actOnThreads, categoryTargets, folderTargetOk, movable, moveToCategory, moveToFolder, placeActionsOf, type ActSaid, type Acted, type ListPlace } from "@terno/client/thread-actions";
import type { RpcLike } from "@terno/client/rpc";
import { notNewsletterThreads } from "@terno/client/today-actions";
import type { Category, Folder, ThreadAction, ThreadSummary } from "@terno/core";
import type { Boot } from "../lib/boot";
import { t } from "@terno/i18n";
import type { MenuEntry } from "./context-row";
import type { IconName } from "./icon";
import { animateNextListChange } from "./list-motion";
import { noteReadAct } from "./read-acts";
import { snack } from "./snack-store";

/**
 * Plan 397: what can be done to one conversation, as a list's row and the reader both offer it: read, star, the acts
 * its place offers by the desktop's rules (`placeActionsOf`), Move to (none from Trash or Spam), each with the
 * desktop's words and Undo (through @terno/client's actOnThreads, moveToCategory and moveToFolder).
 */
/**
 * An act's Undo first lets its rows back into the list they left (the hold ends at once, before the server's answer):
 * the list makes room for them by gliding (plan 399, Astra's code review, 4)
 */
const gliding = (undo: () => Promise<unknown>) => () => {
  animateNextListChange();
  return undo();
};
export const SAY: ActSaid = { done: (text, undo) => snack.show(text, undo && gliding(undo)), failed: (text, undo) => (undo ? snack.failedWithUndo(text, gliding(undo)) : snack.error(text)) };

type ActLabel = "actions.archive" | "actions.trash" | "actions.markSpam" | "actions.notSpam" | "actions.moveToInbox" | "actions.markRead" | "actions.markUnread" | "actions.star" | "actions.unstar";

export const ACT: Record<ThreadAction, { label: ActLabel; icon: IconName } | undefined> = {
  archive: { label: "actions.archive", icon: "archive" },
  trash: { label: "actions.trash", icon: "trash" },
  spam: { label: "actions.markSpam", icon: "spam" },
  notSpam: { label: "actions.notSpam", icon: "inbox" },
  moveToInbox: { label: "actions.moveToInbox", icon: "inbox" },
  markRead: { label: "actions.markRead", icon: "read" },
  markUnread: { label: "actions.markUnread", icon: "unread" },
  star: { label: "actions.star", icon: "starred" },
  unstar: { label: "actions.unstar", icon: "unstar" },
  toPrimary: undefined, toPromotions: undefined, toSocial: undefined, toUpdates: undefined, toForums: undefined, toNoCategory: undefined, toOther: undefined,
};

export interface ThreadActs {
  client: RpcLike;
  boot: Boot | null;
  place: ListPlace;
  /** the list whose rows the act holds while it runs; none from the reader (its list follows the answer) */
  list: PagedThreads | null;
  /** after an act that took it out of the list it was opened from (the reader goes back) */
  left?: () => void;
  /** plan 382: New Category… for this conversation (Settings' page, which files it there once made) */
  newCategory?: (threadId: number) => void;
  /** plan 400 (Astra's review, 14): each act's work as it begins, until its answer (and the way back): the reader's toolbar holds its acts meanwhile */
  running?: (work: Promise<unknown>) => void;
}

/** an act's answer: back from the list it left; whoever holds while it runs hears of it */
function answered(run: Promise<Acted>, o: ThreadActs): void {
  const work = run.then((done) => {
    if (done === "left") o.left?.();
  });
  o.running?.(work);
}

export const actName = (thread: ThreadSummary, action: ThreadAction) => (action === "moveToInbox" && thread.inTrash ? t("actions.restoreToInbox") : t(ACT[action]!.label));
export const actIcon = (thread: ThreadSummary, action: ThreadAction): IconName => (action === "moveToInbox" && thread.inTrash ? "restore" : ACT[action]!.icon);

export function actOn(thread: ThreadSummary, action: ThreadAction, o: ThreadActs): void {
  // the row leaving its list on screen: the rows below glide up into its place
  if (o.list && actLeaves(o.place, action)) animateNextListChange();
  // plan 477 §6: its row's unread dot answers this act; the reader's (no list) leaves the list to come back to it set
  if (o.list && (action === "markRead" || action === "markUnread")) noteReadAct(thread.id, action === "markUnread");
  answered(actOnThreads(o.client, [thread], action, o.place, o.list, SAY), o);
}

/** The conversation's place acts (Archive, Delete, Not spam …): what the reader's toolbar shows first */
export const placeActs = (thread: ThreadSummary, boot: Boot | null): ThreadAction[] => placeActionsOf(thread, boot?.accounts ?? []).map((x) => x.action);

/** The whole menu (a row's): read, star, the place's acts, Move to. `only`: just read and star, or just the place's acts */
export function threadMenu(thread: ThreadSummary, o: ThreadActs, only?: "state" | "place"): MenuEntry[] {
  const state: ThreadAction[] = [thread.unread ? "markRead" : "markUnread", thread.starred ? "unstar" : "star"];
  const actions: ThreadAction[] = only === "place" ? placeActs(thread, o.boot) : only === "state" ? state : [...state, ...placeActs(thread, o.boot)];
  const menu: MenuEntry[] = actions.map((a) => ({ key: a, label: actName(thread, a), icon: actIcon(thread, a), ...(a === "trash" || a === "spam" ? { destructive: true } : {}), onPress: () => actOn(thread, a, o) }));
  // Move to once, in the whole menu (the reader's toolbar has its own button: Astra's step 3 review, 15)
  const move = only ? null : moveEntry(thread, o);
  if (move) menu.push(move);
  const category = only ? null : categoryEntry(thread, o);
  if (category) menu.push(category);
  const newsletter = only ? null : newsletterEntry(thread, o);
  if (newsletter) menu.push(newsletter);
  return menu;
}

/**
 * The reader's More (its toolbar shows the place's first two acts and Reply): `lead` first (Move to, Forward: the owner,
 * 2026-12-12), then read and star, the place's other acts, Category ▸, and Not a newsletter when opened from the
 * Newsletters pill (Astra's review of plan 419, 4)
 */
export function readerMore(thread: ThreadSummary, o: ThreadActs, place: readonly MenuEntry[], lead: readonly MenuEntry[] = []): MenuEntry[] {
  const category = categoryEntry(thread, o);
  const newsletter = newsletterEntry(thread, o);
  return [...lead, ...threadMenu(thread, o, "state"), ...place.slice(2), ...(category ? [category] : []), ...(newsletter ? [newsletter] : [])];
}

/**
 * Plan 419 §2: Not a newsletter, from the Newsletters pill (its row, or the reader opened from it): the sender goes on
 * plan 166's list (the digest follows), its conversations back to the Inbox
 */
export function newsletterEntry(thread: ThreadSummary, o: ThreadActs): MenuEntry | null {
  if (o.place.inboxPart !== "newsletters") return null;
  return {
    key: "notNewsletter",
    label: t("today.digest.notNewsletter"),
    icon: "remove",
    onPress: () => {
      if (o.list) animateNextListChange();
      const work = notNewsletterThreads(o.client, [thread.id]).then(
        (done) => {
          if (done) SAY.done(t("mobile.mail.notNewsletterDone", { sender: done.sender }), done.undo);
        },
        () => snack.error(t("mobile.mail.notNewsletterFailed")),
      );
      o.running?.(work);
    },
  };
}

/**
 * Plan 382 §2 (Neon's review, 5): Category ▸, as the desktop's context menu: each category checked when the conversation
 * is in it, a toggle (in: added, with its Undo; out: removed, as the desktop's, without one), then New Category…. Beside
 * Move to, which is exclusive; none from Trash or Spam.
 */
export function categoryEntry(thread: ThreadSummary, o: ThreadActs): MenuEntry | null {
  const boot = o.boot;
  if (!boot || !movable([thread])) return null;
  const choices = (): MenuEntry[] => [
    ...sortedCategories(boot.categories).map((c): MenuEntry => {
      const on = inAllOf([thread], c.id);
      return {
        key: `c:${c.id}`,
        label: c.name,
        checked: on,
        onPress: () => {
          if (o.list) animateNextListChange();
          answered(on ? removeFromCategory(o.client, [thread], c, o.place, o.list, SAY) : addToCategory(o.client, [thread], c, o.place, o.list, SAY), o);
        },
      };
    }),
    ...(o.newCategory ? [{ key: "new", label: t("threadMenu.newCategory"), onPress: () => o.newCategory?.(thread.id) }] : []),
  ];
  return { key: "category", label: t("actions.category"), icon: "categories", note: t("threadMenu.categoryNote"), choices };
}

/** Move to, its places built as it opens (Astra's step 2 review, 14); null where nothing moves */
export function moveEntry(thread: ThreadSummary, o: ThreadActs): MenuEntry | null {
  const boot = o.boot;
  if (!boot || !movable([thread])) return null;
  const choices = () =>
    moveChoices(thread, o.place, boot.categories, boot.folders, (choice) => {
      if (o.list) animateNextListChange();
      answered(choice.kind === "category" ? moveToCategory(o.client, [thread], choice.category, o.place, o.list, SAY) : moveToFolder(o.client, [thread], choice.folder, o.place, boot.categories, o.list, SAY), o);
    });
  return { key: "move", label: t("actions.moveTo"), icon: "move", choices };
}

type Choice = { kind: "category"; category: Pick<Category, "id" | "name" | "showInInbox"> } | { kind: "folder"; folder: { accountId: number; key: string; name: string } };

/** the categories in their order, sorted once per catalog (plan 425: every row's menu shares it; its entries stay the row's) */
const sorted = new WeakMap<readonly Category[], Category[]>();
function sortedCategories(categories: readonly Category[]): Category[] {
  let out = sorted.get(categories);
  if (!out) sorted.set(categories, (out = [...categories].sort((a, b) => a.position - b.position)));
  return out;
}

/** an account's folders as Move to lists them, made once per catalog (every row of a list shares it) */
const folderChoices = new WeakMap<readonly Folder[], Map<number, { key: string; name: string; depth: number }[]>>();
function foldersOf(folders: readonly Folder[], accountId: number) {
  let byAccount = folderChoices.get(folders);
  if (!byAccount) folderChoices.set(folders, (byAccount = new Map()));
  let own = byAccount.get(accountId);
  if (!own) {
    // as the desktop's: the tree's places to go, the first 250
    own = folderRows(folders, accountId).flatMap((f) => (f.selectable && f.key !== null ? [{ key: f.key, name: f.name, depth: f.depth }] : [])).slice(0, 250);
    byAccount.set(accountId, own);
  }
  return own;
}

/** Move to's places: the categories (all but the one it's only in), then its account's folders but the one listed */
function moveChoices(thread: ThreadSummary, place: ListPlace, categories: readonly Category[], folders: readonly Folder[], move: (c: Choice) => void): MenuEntry[] {
  const out: MenuEntry[] = categoryTargets(thread, sortedCategories(categories)).map((c) => ({ key: `c:${c.id}`, label: c.name, onPress: () => move({ kind: "category", category: c }) }));
  const accountId = thread.accountId;
  if (accountId === undefined) return out;
  for (const f of foldersOf(folders, accountId)) {
    if (!folderTargetOk([thread], place, { accountId, key: f.key })) continue;
    out.push({ key: `f:${f.key}`, label: `${"  ".repeat(f.depth)}${f.name}`, icon: "folder", onPress: () => move({ kind: "folder", folder: { accountId, key: f.key, name: f.name } }) });
  }
  return out;
}

