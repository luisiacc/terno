import { useCallback, useEffect, useRef, type ReactNode } from "react";
import type { IconName } from "./icon";

/**
 * Plan 397 (Neon's review, 8): a row's menu where the system has none to give (Android's long press, a swipe's More on
 * either system), shown by one sheet at the root rather than one per row: recycled rows never carry a sheet's state, and
 * a list mounts no modal per row. iOS's long press keeps its own menu over a preview (`Link.Menu`).
 */
export interface MenuEntry {
  key: string;
  label: string;
  icon?: IconName;
  subtitle?: string;
  destructive?: boolean;
  onPress?: () => void;
  /** a submenu (Later's choices, Move's places), opened in place; a function builds them only as they're shown */
  choices?: MenuEntry[] | (() => MenuEntry[]);
  /** plan 382 (Neon's review, 5): a choice that's on, shown with its check (Category ▸'s categories) */
  checked?: boolean;
  /** a submenu's line under its title (Category ▸: it can be in several at once) */
  note?: string;
  /** plan 422: it opens a screen or the composer: done once the sheet has gone, never under it */
  after?: boolean;
}

export interface MenuShown {
  id: number;
  entries: MenuEntry[];
  title?: string;
  /** plan 422: drawn above the entries, scrolling with them (a person's card); mounted only while the sheet is */
  head?: ReactNode;
  /** a question (plan 540's notifications): the head has its own buttons, so no Cancel under it */
  bare?: boolean;
  /** the person closed it: a tap outside, a drag, Back, or a press in it; never the app */
  onClosed?: () => void;
}

let current: MenuShown | null = null;
let nextId = 1;
/** menus with a modal of their own that are open now (the Mail menu) */
let others = 0;
const listeners = new Set<() => void>();
const publish = (m: MenuShown | null) => {
  current = m;
  for (const l of listeners) l();
};

export const menuSheet = {
  /** shows it; the id closes it when what opened it is gone (Astra's review, 8) */
  open(entries: MenuEntry[], title?: string, head?: ReactNode, how: Pick<MenuShown, "bare" | "onClosed"> = {}): number | null {
    // a head alone is a sheet too (plan 449: a scheduled send's picker, or one being cancelled: only what it says)
    if (!entries.length && !head) return null;
    const id = nextId++;
    publish({ id, entries, ...(title ? { title } : {}), ...(head ? { head } : {}), ...how });
    return id;
  },
  close(id: number): void {
    if (current?.id === id) publish(null);
  },
  /** another mailbox opened: its rows' menus go with it (plan 379 §1) */
  clear(): void {
    publish(null);
  },
  current: (): MenuShown | null => current,
  /** any menu is open, here or in a modal of its own: a second modal wouldn't come up over it */
  busy: (): boolean => current !== null || others > 0,
  subscribe(l: () => void): () => void {
    listeners.add(l);
    return () => listeners.delete(l);
  },
};

const count = (by: 1 | -1) => {
  others += by;
  for (const l of listeners) l();
};

/** a menu that's a modal of its own says so while it's open */
export function useOwnModal(open: boolean): void {
  useEffect(() => {
    if (!open) return;
    count(1);
    return () => count(-1);
  }, [open]);
}

/** An entry's submenu, built now if it's built on demand */
export const choicesOf = (m: MenuEntry): MenuEntry[] | null => (m.choices === undefined ? null : typeof m.choices === "function" ? m.choices() : m.choices);

/**
 * A row's way to the menu sheet: what it opens (its long press, a swipe's More, VoiceOver's Move) is closed when the row
 * goes or becomes another (`identity`), so a sheet never acts on a conversation that left (Astra's review 8; step 2's, 15).
 */
export function useOwnedMenu(identity: unknown): (entries: MenuEntry[], title?: string, head?: ReactNode) => void {
  const opened = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (opened.current !== null) menuSheet.close(opened.current);
      opened.current = null;
    },
    [identity],
  );
  return useCallback((entries: MenuEntry[], title?: string, head?: ReactNode) => {
    if (opened.current !== null) menuSheet.close(opened.current);
    opened.current = menuSheet.open(entries, title, head);
  }, []);
}
