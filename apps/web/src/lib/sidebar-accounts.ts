import { create } from "zustand";

/**
 * Plan 443: the sidebar's Accounts folded or open, and the accounts kept in view while it's folded ("Always show", the
 * heading's menu). How this device's sidebar is laid out, like More and the open account: remembered in its storage,
 * never in settings (account ids are per device). Another window's change follows through the `storage` event.
 */

export const FOLD_KEY = "terno:sidebar-accounts";
export const PINNED_KEY = "terno:sidebar-pinned-accounts";

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function write(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // private mode: remembered for this session only
  }
}

const readFolded = (raw = read(FOLD_KEY)): boolean => raw === "folded";

/** the ids kept in view; anything else stored there reads as none */
function readPinned(raw = read(PINNED_KEY)): readonly number[] {
  if (raw === null) return NONE;
  try {
    const v: unknown = JSON.parse(raw);
    if (!Array.isArray(v)) return NONE;
    const ids = v.filter((x): x is number => Number.isInteger(x) && x > 0);
    return ids.length ? [...new Set(ids)] : NONE;
  } catch {
    return NONE;
  }
}

const NONE: readonly number[] = [];

export const useSidebarAccounts = create<{ folded: boolean; pinned: readonly number[] }>(() => ({ folded: readFolded(), pinned: readPinned() }));

function savePinned(pinned: readonly number[]): void {
  useSidebarAccounts.setState({ pinned });
  write(PINNED_KEY, pinned.length ? JSON.stringify(pinned) : null);
}

export function setFolded(folded: boolean): void {
  useSidebarAccounts.setState({ folded });
  write(FOLD_KEY, folded ? "folded" : null);
}

export const toggleFolded = (): void => setFolded(!useSidebarAccounts.getState().folded);

/**
 * An account kept in view while folded, or not. Read from storage at the write (Codex plan review #5): another window's
 * tick a moment ago is kept, never overwritten by this window's copy.
 */
export function setPinned(id: number, on: boolean): void {
  const was = readPinned();
  if (was.includes(id) !== on) savePinned(on ? [...was, id] : was.filter((x) => x !== id));
  // (nothing to change here, but another window's ticks this one hadn't heard yet are shown)
  else if (useSidebarAccounts.getState().pinned.join() !== was.join()) useSidebarAccounts.setState({ pinned: was });
}

/** Plan 293: accounts that are gone (the backend's whole list, not a space's) stop being kept; the key goes with the last one. */
export function forgetPinned(present: ReadonlySet<number>): void {
  const was = readPinned();
  const kept = was.filter((id) => present.has(id));
  if (kept.length !== was.length) savePinned(kept.length ? kept : NONE);
}

/** the accounts this window has seen (null until the first list): one it hadn't is new */
const seen: { ids: Set<number> | null } = { ids: null };

/** An account added while folded opens Accounts, so what you just connected is in front of you (Codex plan review #12). */
export function followNewAccounts(accounts: readonly { id: number }[]): void {
  const before = seen.ids;
  seen.ids = new Set(accounts.map((a) => a.id));
  if (before && accounts.some((a) => !before.has(a.id)) && useSidebarAccounts.getState().folded) setFolded(false);
}

/**
 * Where focus goes for an account's row (Codex plan review #3, #4): the row while it shows; else Add account while it
 * shows (the place after the last row); else the Accounts heading.
 */
export function accountFocusTarget(id: number | undefined): HTMLElement | null {
  const visible = (el: HTMLElement | null) => (el && !el.closest("[inert]") ? el : null);
  return (
    visible(id === undefined ? null : document.querySelector<HTMLElement>(`[data-testid="nav-account-${id}"]`)) ??
    visible(document.querySelector<HTMLElement>("[data-testid=sidebar-add-account]")) ??
    document.querySelector<HTMLElement>("[data-testid=accounts-heading]")
  );
}

/**
 * Which accounts show while folded, in the sidebar's order: those kept in view, the one you're in (folding never hides
 * where you are), and one held after a click took you elsewhere (plan 40's rule: nothing moves under the pointer).
 */
export function shownWhileFolded(accounts: readonly { id: number }[], pinned: readonly number[], here: number | null, held: readonly number[]): Set<number> {
  const keep = new Set<number>(pinned);
  if (here !== null) keep.add(here);
  for (const id of held) keep.add(id);
  return new Set(accounts.filter((a) => keep.has(a.id)).map((a) => a.id));
}

/**
 * Another window folded, opened or changed what's kept: this one follows, from storage as it is now, not the event's
 * value (Codex code review #2: an event queued behind this window's own write would put an older list back). Read once
 * at the start too, for a change made while this window was starting. Returns the unsubscribe.
 */
export function followOtherWindows(): () => void {
  const sync = () => {
    const folded = readFolded();
    const pinned = readPinned();
    const s = useSidebarAccounts.getState();
    if (s.folded !== folded || s.pinned.join() !== pinned.join()) useSidebarAccounts.setState({ folded, pinned });
  };
  const on = (e: StorageEvent) => {
    // (null: storage cleared at once)
    if (e.storageArea === localStorage && (e.key === FOLD_KEY || e.key === PINNED_KEY || e.key === null)) sync();
  };
  sync();
  window.addEventListener("storage", on);
  return () => window.removeEventListener("storage", on);
}
