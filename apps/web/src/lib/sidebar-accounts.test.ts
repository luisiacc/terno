// @vitest-environment jsdom
/** Plan 443: the sidebar's Accounts folded or open, and the accounts kept in view while folded, remembered on this device. */
import { beforeEach, expect, it, vi } from "vitest";

const FOLD = "terno:sidebar-accounts";
const PINNED = "terno:sidebar-pinned-accounts";

/** the module as a fresh launch reads it */
async function launch() {
  vi.resetModules();
  return import("./sidebar-accounts");
}

beforeEach(() => localStorage.clear());

it("starts open with nothing kept; a fold and the accounts kept come back on the next launch", async () => {
  const m = await launch();
  expect(m.useSidebarAccounts.getState()).toEqual({ folded: false, pinned: [] });
  m.toggleFolded();
  m.setPinned(3, true);
  m.setPinned(1, true);
  // ticked twice is still once
  m.setPinned(3, true);
  const again = await launch();
  expect(again.useSidebarAccounts.getState()).toEqual({ folded: true, pinned: [3, 1] });
  again.toggleFolded();
  again.setPinned(3, false);
  again.setPinned(1, false);
  // open and nothing kept leaves nothing stored
  expect(localStorage.getItem(FOLD)).toBeNull();
  expect(localStorage.getItem(PINNED)).toBeNull();
});

it("anything else stored reads as open and nothing kept", async () => {
  localStorage.setItem(FOLD, "yes");
  localStorage.setItem(PINNED, '{"a":1}');
  expect((await launch()).useSidebarAccounts.getState()).toEqual({ folded: false, pinned: [] });
  localStorage.setItem(PINNED, "not json");
  expect((await launch()).useSidebarAccounts.getState().pinned).toEqual([]);
  localStorage.setItem(PINNED, '[2, "3", -1, 1.5, 2, 4]');
  expect((await launch()).useSidebarAccounts.getState().pinned).toEqual([2, 4]);
});

it("accounts that are gone stop being kept, and the key goes with the last one", async () => {
  const m = await launch();
  m.setPinned(1, true);
  m.setPinned(2, true);
  m.forgetPinned(new Set([2, 5]));
  expect(m.useSidebarAccounts.getState().pinned).toEqual([2]);
  expect(JSON.parse(localStorage.getItem(PINNED)!)).toEqual([2]);
  m.forgetPinned(new Set());
  expect(m.useSidebarAccounts.getState().pinned).toEqual([]);
  expect(localStorage.getItem(PINNED)).toBeNull();
});

it("another window's fold and choice follow here, from storage as it is now", async () => {
  const m = await launch();
  // a change made while this window was starting is read when it starts following
  localStorage.setItem(FOLD, "folded");
  const stop = m.followOtherWindows();
  expect(m.useSidebarAccounts.getState().folded).toBe(true);
  /** another window writes, and this one hears it */
  const from = (key: string | null, value: string | null) => {
    if (key === null) localStorage.clear();
    else if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
    window.dispatchEvent(new StorageEvent("storage", { key, newValue: value, storageArea: localStorage }));
  };
  from(PINNED, "[4,2]");
  expect(m.useSidebarAccounts.getState()).toEqual({ folded: true, pinned: [4, 2] });
  from(FOLD, null);
  expect(m.useSidebarAccounts.getState().folded).toBe(false);
  from(null, null);
  expect(m.useSidebarAccounts.getState()).toEqual({ folded: false, pinned: [] });
  stop();
  from(FOLD, "folded");
  expect(m.useSidebarAccounts.getState().folded).toBe(false);
});

it("two windows ticking at once keep both ticks (Codex code review #2)", async () => {
  const m = await launch();
  m.followOtherWindows();
  // another window ticked 4 (its write is in storage; its event is still on its way)
  localStorage.setItem(PINNED, "[4]");
  // this window ticks 2 before hearing it: 4 is read from storage at the write, not lost
  m.setPinned(2, true);
  expect(JSON.parse(localStorage.getItem(PINNED)!)).toEqual([4, 2]);
  // the other window's late event, carrying its older list, doesn't take 2 away here
  window.dispatchEvent(new StorageEvent("storage", { key: PINNED, newValue: "[4]", storageArea: localStorage }));
  expect(m.useSidebarAccounts.getState().pinned).toEqual([4, 2]);
});

it("folded, the sidebar shows the accounts kept, where you are and one held, in the sidebar's order", async () => {
  const { shownWhileFolded } = await launch();
  const accounts = [{ id: 5 }, { id: 1 }, { id: 3 }, { id: 2 }];
  expect([...shownWhileFolded(accounts, [2, 5], null, [])]).toEqual([5, 2]);
  expect([...shownWhileFolded(accounts, [2], 3, [1])]).toEqual([1, 3, 2]);
  // a kept account outside this window's list (another space) isn't drawn
  expect([...shownWhileFolded(accounts, [9], null, [])]).toEqual([]);
});
