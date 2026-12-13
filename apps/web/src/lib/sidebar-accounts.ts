import type { SettingsPatch } from "@terno/core/rpc";
import { t } from "@terno/i18n";
import { create } from "zustand";
import { client } from "~/rpc/connection";
import { getApp, setApp, useApp, type AppState } from "~/state/app";
import { reconcileSettings } from "./appearance";
import { snack } from "./snack";

/**
 * Plan 443: the sidebar's Accounts collapsed or open, and the accounts kept in view while it's collapsed ("Show when
 * collapsed", the heading's menu). Settings of this Mac (`sidebarAccountsFolded`, `sidebarPinnedAccounts`, device-only),
 * kept in the profile's database, so a restart, a reload or a new renderer origin (the dev server's port) keeps them.
 * Shown here at once and saved in order; while a save is on its way the settings' own copy (an event, an older answer)
 * never puts an earlier state back.
 */

const NONE: readonly number[] = [];
type Sidebar = { folded: boolean; pinned: readonly number[] };

const fromSettings = (s: AppState): Sidebar => ({ folded: s.settings?.sidebarAccountsFolded === true, pinned: s.settings?.sidebarPinnedAccounts ?? NONE });

export const useSidebarAccounts = create<Sidebar>(() => ({ folded: false, pinned: NONE }));

/** saves on their way (their answers come in order: one connection, one queue in the backend) */
const writes = { inFlight: 0 };

/** what the settings say, unless a save is on its way (then what it will say) */
function take(s: AppState): void {
  if (writes.inFlight) return;
  const next = fromSettings(s);
  const now = useSidebarAccounts.getState();
  if (now.folded !== next.folded || now.pinned.join() !== next.pinned.join()) useSidebarAccounts.setState(next);
}

/** Follows the settings (bootstrap's, Settings', another window's change). Returns the unsubscribe. */
export function followSettings(): () => void {
  take(getApp());
  return useApp.subscribe((s, prev) => {
    if (s.settings !== prev.settings) take(s);
  });
}

async function save(patch: Pick<SettingsPatch, "sidebarAccountsFolded" | "sidebarPinnedAccounts">): Promise<void> {
  if (!getApp().settings) return;
  useSidebarAccounts.setState({
    ...(patch.sidebarAccountsFolded !== undefined && { folded: patch.sidebarAccountsFolded }),
    ...(patch.sidebarPinnedAccounts !== undefined && { pinned: patch.sidebarPinnedAccounts }),
  });
  writes.inFlight++;
  try {
    const next = await client.call("settings.update", patch);
    setApp({ settings: reconcileSettings(next) });
  } catch {
    snack.error(t("sidebar.accounts.saveFailed"));
  } finally {
    writes.inFlight--;
    // the last one answered (or refused): what the backend holds is shown
    take(getApp());
  }
}

export const setFolded = (folded: boolean): Promise<void> => save({ sidebarAccountsFolded: folded });

export const toggleFolded = (): Promise<void> => setFolded(!useSidebarAccounts.getState().folded);

/** An account kept in view while collapsed, or not (from what's shown, so quick ticks build on each other). */
export function setPinned(id: number, on: boolean): Promise<void> {
  const was = useSidebarAccounts.getState().pinned;
  if (was.includes(id) === on) return Promise.resolve();
  return save({ sidebarPinnedAccounts: on ? [...was, id] : was.filter((x) => x !== id) });
}

/** Plan 293: accounts that are gone (the backend's whole list, not a space's) stop being kept. */
export function forgetPinned(present: ReadonlySet<number>): void {
  const was = useSidebarAccounts.getState().pinned;
  const kept = was.filter((id) => present.has(id));
  if (kept.length !== was.length) void save({ sidebarPinnedAccounts: kept });
}

/** the accounts this window has seen (null until the first list): one it hadn't is new */
const seen: { ids: Set<number> | null } = { ids: null };

/** An account added while collapsed opens Accounts, so what you just connected is in front of you (Codex plan review #12). */
export function followNewAccounts(accounts: readonly { id: number }[]): void {
  const before = seen.ids;
  seen.ids = new Set(accounts.map((a) => a.id));
  if (before && accounts.some((a) => !before.has(a.id)) && useSidebarAccounts.getState().folded) void setFolded(false);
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
 * Which accounts show while collapsed, in the sidebar's order: those kept in view, the one you're in (collapsing never
 * hides where you are), and ones held after a click took you elsewhere (plan 40's rule: nothing moves under the pointer).
 */
export function shownWhileFolded(accounts: readonly { id: number }[], pinned: readonly number[], here: number | null, held: readonly number[]): Set<number> {
  const keep = new Set<number>(pinned);
  if (here !== null) keep.add(here);
  for (const id of held) keep.add(id);
  return new Set(accounts.filter((a) => keep.has(a.id)).map((a) => a.id));
}
