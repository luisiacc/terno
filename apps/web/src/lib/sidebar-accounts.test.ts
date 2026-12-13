// @vitest-environment jsdom
/**
 * Plan 443: the sidebar's Accounts collapsed or open, and the accounts kept in view while collapsed: settings of this
 * Mac (in the profile's database), shown at once and saved in order.
 */
import { beforeEach, expect, it, vi } from "vitest";

type Patch = { sidebarAccountsFolded?: boolean; sidebarPinnedAccounts?: number[] };
/** each settings.update the store sends, answered by the test */
const calls: { patch: Patch; resolve: (settings: object) => void; reject: (e: Error) => void }[] = [];
vi.mock("~/rpc/connection", () => ({
  client: {
    connectionVersion: 1,
    on: () => () => {},
    call: (method: string, patch: Patch) => (method === "settings.update" ? new Promise((resolve, reject) => calls.push({ patch, resolve, reject })) : new Promise(() => {})),
  },
}));
const errors: string[] = [];
vi.mock("./snack", () => ({ snack: Object.assign(() => {}, { error: (m: string) => errors.push(m) }) }));
window.matchMedia = (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;

const { getApp, setApp } = await import("~/state/app");
const m = await import("./sidebar-accounts");

/** the backend's settings: what it holds after `patch` */
let held: Record<string, unknown> = {};
const settings = (over: Patch = {}) => ({ ...held, ...over }) as never;
const answer = (i: number) => {
  held = { ...held, ...calls[i]!.patch };
  calls[i]!.resolve(settings());
};
const tick = () => new Promise((r) => setTimeout(r, 0));
const state = () => m.useSidebarAccounts.getState();

let stop = () => {};
beforeEach(async () => {
  stop();
  // a test's saves left unanswered are answered, so none is still on its way in the next
  for (const c of calls) c.resolve(settings());
  await tick();
  calls.length = 0;
  errors.length = 0;
  held = { sidebarAccountsFolded: false, sidebarPinnedAccounts: [] };
  setApp({ settings: settings() });
  stop = m.followSettings();
});

it("shows what the settings hold, and follows them (a restart's bootstrap, another window's change)", () => {
  expect(state()).toEqual({ folded: false, pinned: [] });
  setApp({ settings: settings({ sidebarAccountsFolded: true, sidebarPinnedAccounts: [3, 1] }) });
  expect(state()).toEqual({ folded: true, pinned: [3, 1] });
});

it("a fold and a tick show at once and are saved as settings", async () => {
  void m.toggleFolded();
  expect(state().folded).toBe(true);
  expect(calls[0]!.patch).toEqual({ sidebarAccountsFolded: true });
  answer(0);
  await tick();
  expect(getApp().settings?.sidebarAccountsFolded).toBe(true);
  void m.setPinned(4, true);
  expect(calls[1]!.patch).toEqual({ sidebarPinnedAccounts: [4] });
  // ticked again: nothing to save
  void m.setPinned(4, true);
  expect(calls).toHaveLength(2);
});

it("quick ticks build on each other; nothing older (an answer, another window's event) puts a tick back meanwhile", async () => {
  void m.setPinned(2, true);
  void m.setPinned(5, true);
  expect(calls.map((c) => c.patch)).toEqual([{ sidebarPinnedAccounts: [2] }, { sidebarPinnedAccounts: [2, 5] }]);
  answer(0);
  await tick();
  expect(state().pinned).toEqual([2, 5]);
  // the settings event from the first save, on its way while the second is
  setApp({ settings: settings() });
  expect(state().pinned).toEqual([2, 5]);
  answer(1);
  await tick();
  expect(state().pinned).toEqual([2, 5]);
  expect(getApp().settings?.sidebarPinnedAccounts).toEqual([2, 5]);
});

it("a save refused says so and shows what the backend holds", async () => {
  void m.setPinned(7, true);
  expect(state().pinned).toEqual([7]);
  calls[0]!.reject(new Error("closed"));
  await tick();
  expect(errors).toHaveLength(1);
  expect(state().pinned).toEqual([]);
});

it("accounts that are gone stop being kept", async () => {
  setApp({ settings: settings({ sidebarPinnedAccounts: [1, 2] }) });
  held = { ...held, sidebarPinnedAccounts: [1, 2] };
  m.forgetPinned(new Set([2, 5]));
  expect(calls[0]!.patch).toEqual({ sidebarPinnedAccounts: [2] });
  answer(0);
  await tick();
  // all still there: nothing to save
  m.forgetPinned(new Set([2]));
  expect(calls).toHaveLength(1);
});

it("an account added while collapsed opens Accounts", async () => {
  m.followNewAccounts([{ id: 1 }]);
  void m.setFolded(true);
  answer(0);
  await tick();
  m.followNewAccounts([{ id: 1 }]);
  expect(calls).toHaveLength(1);
  m.followNewAccounts([{ id: 1 }, { id: 2 }]);
  expect(calls[1]!.patch).toEqual({ sidebarAccountsFolded: false });
});

it("collapsed, the sidebar shows the accounts kept, where you are and one held, in the sidebar's order", () => {
  const accounts = [{ id: 5 }, { id: 1 }, { id: 3 }, { id: 2 }];
  expect([...m.shownWhileFolded(accounts, [2, 5], null, [])]).toEqual([5, 2]);
  expect([...m.shownWhileFolded(accounts, [2], 3, [1])]).toEqual([1, 3, 2]);
  // a kept account outside this window's list (another space) isn't drawn
  expect([...m.shownWhileFolded(accounts, [9], null, [])]).toEqual([]);
});
