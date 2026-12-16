import type { Account, Folder, Tab, View } from "@terno/core";
import { t } from "@terno/i18n";
import { useLayoutEffect, useState } from "react";
import { create } from "zustand";
import { getApp, markVisit, navigate, setApp, useApp, type AppState, ownList } from "~/state/app";
import { folderRowSteps, type FolderRow } from "@terno/client/folder-tree";

export { folderRows, folderRowSteps, type FolderRow } from "@terno/client/folder-tree";

/**
 * Plan 67: what's at the top of the sidebar is all your mail; what's under an account is that account's.
 * The folders an account lists under it. Starred and All Mail are cross-account: at the top only.
 */
export const ACCOUNT_VIEWS = ["inbox", "sent", "archive", "spam", "trash"] as const satisfies readonly View[];
export const listedByAccount = (v: View) => (ACCOUNT_VIEWS as readonly View[]).includes(v);

// ── the open account: one at a time, remembered on this device (like More)

const KEY = "terno:sidebar-account";
function read(): number | null {
  try {
    const id = Number(localStorage.getItem(KEY));
    return Number.isInteger(id) && id > 0 ? id : null;
  } catch {
    return null;
  }
}
export const useOpenAccount = create<{ id: number | null }>(() => ({ id: read() }));
export function setOpenAccount(id: number | null): void {
  useOpenAccount.setState({ id });
  try {
    if (id === null) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, String(id));
  } catch {
    // private mode: remembered for this session only
  }
}

/** You're somewhere in this account's folders (a category tab filters its Inbox, so it counts as inside). */
function inside(id: number): boolean {
  const s = getApp();
  return s.accountId === id && s.reviewCategoryId === null && (s.folder !== null || s.categoryId !== null || listedByAccount(s.view));
}

/** "Go to this account" (the palette): it opens (any other closes), and you land in its Inbox. */
export function goToAccount(id: number): void {
  setOpenAccount(id);
  navigate({ accountId: id, view: "inbox" });
}

/** An account's row: a closed one opens and lands in its Inbox, unless you're already inside it; an open one closes, and you stay. */
export function toggleAccount(id: number): void {
  if (useOpenAccount.getState().id === id) return setOpenAccount(null);
  setOpenAccount(id);
  if (!inside(id)) navigate({ accountId: id, view: "inbox" });
}

/** How an account's row was pressed: Enter or Space, its chevron, a click, or the second click of a double click. */
export type AccountPress = "key" | "chevron" | "click" | "double";

/**
 * Plan 67, the owner's change (2026-11-10): a click on an account that isn't selected selects it (its Inbox) and leaves
 * it closed; a click on it once it's selected (it or one of its places is the current row), a double click or its
 * chevron opens it. Enter and Space toggle, as before. A click on the open account you're in closes it, and you stay;
 * the second click of a double click only ever opens.
 */
export function pressAccount(id: number, how: AccountPress, selected: boolean): void {
  const open = useOpenAccount.getState().id === id;
  if (how === "chevron") return setOpenAccount(open ? null : id);
  if (how === "double") {
    if (!open) toggleAccount(id);
  } else if (how === "key" || selected) toggleAccount(id);
  else navigate({ accountId: id, view: "inbox" });
}

/** A folder by shortcut or palette: in the scope you're in when the account lists it, otherwise for all accounts. */
export function goToFolder(view: View): void {
  // plan 108: focused, every folder is the account's (its Starred and All Mail too)
  navigate(listedByAccount(view) || getApp().soloAccountId !== null ? { view } : { view, accountId: null });
}

/** The account list changed: an account that's gone stops being open, and stops being where you are. */
export function reconcileAccounts(accounts: readonly Account[]): void {
  const has = (id: number | null) => id !== null && accounts.some((a) => a.id === id);
  const open = useOpenAccount.getState().id;
  if (open !== null && !has(open)) setOpenAccount(null);
  const { accountId } = getApp();
  if (accountId !== null && !has(accountId)) navigate({ view: "inbox", accountId: null }, "auto");
}

// ── plan 108: focus on one account (the sidebar shows only it; search looks only in it)

/** a focused sidebar's views: the top's order, every one the account's */
export const SOLO_VIEWS = ["inbox", "starred", "sent", "archive", "all", "spam", "trash"] as const satisfies readonly View[];

const SOLO_KEY = "terno:sidebar-solo";
function remember(id: number | null): void {
  try {
    if (id === null) localStorage.removeItem(SOLO_KEY);
    else localStorage.setItem(SOLO_KEY, String(id));
  } catch {
    // private mode: remembered for this session only
  }
}

/** Focus on an account: its Inbox, unless you're already in one of its places (then you stay). */
export function focusAccount(id: number): void {
  const s = getApp();
  // plan 473: focusing is a place of its own (a Back step), its Inbox and the focus together
  markVisit();
  if (s.accountId === id && s.reviewCategoryId === null && !ownList(s)) {
    // a search there narrows to the account: what was checked or under the cursor may be another's (Codex code
    // review round 2 #1), so the selection starts again, as on any other list
    setApp(s.query.trim() ? { soloAccountId: id, selectedId: null, checked: new Set(), anchorId: null, scope: null } : { soloAccountId: id });
  }
  else {
    navigate({ accountId: id, view: "inbox" });
    setApp({ soloAccountId: id });
  }
}

/** The back arrow: the all-accounts Inbox (focus ends with the account: the app state keeps them together). */
export function leaveFocus(): void {
  navigate({ view: "inbox", accountId: null });
}

/** Where focus is remembered: written whenever it changes, however it ended. Returns the unsubscribe. */
export function rememberFocus(): () => void {
  return useApp.subscribe((s, prev) => {
    if (s.soloAccountId !== prev.soloAccountId) remember(s.soloAccountId);
  });
}

/** At start: the remembered focus, on its account's Inbox, if that account is still there among several. */
export function restoredFocus(accounts: readonly Account[]): Partial<AppState> {
  let id: number | null = null;
  try {
    id = Number(localStorage.getItem(SOLO_KEY)) || null;
  } catch {
    return {};
  }
  if (id === null) return {};
  if (accounts.length < 2 || !accounts.some((a) => a.id === id)) {
    remember(null);
    return {};
  }
  return { soloAccountId: id, accountId: id, view: "inbox" };
}

// ── plan 68: the account's own folders

/** The folder you're in, by name (its last path step); null outside one. */
export function folderName(s: { folders: readonly Folder[]; accountId: number | null; folder: string | null; gmailTab?: Tab | null }): string | null {
  // plan 86: a Gmail tab is named like a folder of the account
  if (s.gmailTab) return t(`view.tab.${s.gmailTab}`);
  if (s.folder === null) return null;
  return s.folders.find((f) => f.accountId === s.accountId && f.key === s.folder)?.path.at(-1) ?? null;
}

const NO_ROWS: readonly FolderRow[] = [];
/** a step of building an account's folder rows: a frame's share, the rest in the tasks after */
const ROWS_STEP_MS = 4;

/**
 * An account's folder rows, built only while it's open (Codex R11, R14: a closed one costs nothing, even as its
 * folders change; one closing keeps what it drew). The first step runs before the paint, so a catalog of any usual
 * size is there at once; a huge one goes on a few milliseconds a task, the rows it had shown until then.
 */
export function useFolderRows(folders: readonly Folder[], accountId: number, open: boolean): readonly FolderRow[] {
  const [built, setBuilt] = useState<{ folders: readonly Folder[]; accountId: number; rows: readonly FolderRow[] } | null>(null);
  useLayoutEffect(() => {
    if (!open || (built?.folders === folders && built.accountId === accountId)) return;
    const steps = folderRowSteps(folders, accountId);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const step = () => {
      const until = performance.now() + ROWS_STEP_MS;
      for (let r = steps.next(); ; r = steps.next()) {
        if (r.done) return setBuilt({ folders, accountId, rows: r.value });
        if (performance.now() >= until) {
          timer = setTimeout(step, 0);
          return;
        }
      }
    };
    step();
    return () => clearTimeout(timer);
  }, [open, folders, accountId, built]);
  // plan 108 (Codex code review #1): never another account's rows, even for the frame before its own are built
  return built?.accountId === accountId ? built.rows : NO_ROWS;
}
