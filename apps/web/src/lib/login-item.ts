import { create } from "zustand";
import type { LoginItemState } from "~/desktop";

/**
 * Plan 366: whether Terno opens when the user signs in to Windows (main reads Windows' own entry). One state for
 * Settings → General's row and Settings' find, so find never offers a row that isn't there (Codex code review #4).
 * Only a Windows shell has the bridge; elsewhere the state stays null and nothing is asked.
 */
export const useLoginItem = create<{ state: LoginItemState | null }>(() => ({ state: null }));

const bridge = () => (typeof window === "undefined" ? undefined : window.ternoDesktop?.loginItem);

/** The state now (null: no such bridge, or main didn't answer). */
export async function readLoginItem(): Promise<LoginItemState | null> {
  const b = bridge();
  if (!b) return null;
  try {
    const state = await b.state();
    useLoginItem.setState({ state });
    return state;
  } catch {
    return null;
  }
}

/** Turns it on or off; the state Windows then reports is what the row shows. */
export async function setLoginItem(on: boolean): Promise<void> {
  const b = bridge();
  if (!b) return;
  try {
    const state = await b.set(on);
    if (state) useLoginItem.setState({ state });
  } catch {
    await readLoginItem();
  }
}
