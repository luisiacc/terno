import { afterEach, expect, it, vi } from "vitest";
import { loadPills, MAX_PILLS, pillAt, pillKey, PILLS_KEY, savePills, withPill } from "./pill-memory";

const store = new Map<string, string>();
vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) });
afterEach(() => store.clear());

it("each Inbox has its own pill; an account's is the same in a space; one never chosen is Important", () => {
  const all = { accountId: null, spaceId: null }, space = { accountId: null, spaceId: "w" }, account = { accountId: 1, spaceId: null };
  expect(new Set([all, space, account].map(pillKey)).size).toBe(3);
  expect(pillKey({ accountId: 1, spaceId: "w" })).toBe(pillKey(account));
  const inboxPills = withPill(new Map(), account, "newsletters");
  expect([pillAt({ ...account, inboxPills }), pillAt({ ...all, inboxPills }), pillAt({ ...space, inboxPills })]).toEqual(["newsletters", "main", "main"]);
  expect(withPill(inboxPills, account, "newsletters")).toBe(inboxPills);
  expect(withPill(inboxPills, account, null).size).toBe(0);
});

it("kept across launches, the newest ones; anything else stored reads as nothing", () => {
  let pills = loadPills();
  for (let accountId = 1; accountId <= MAX_PILLS + 1; accountId++) pills = withPill(pills, { accountId, spaceId: null }, "all");
  savePills(pills);
  expect(loadPills()).toEqual(pills);
  expect(pills.size).toBe(MAX_PILLS);
  expect(pills.has("account:1")).toBe(false);
  for (const bad of ["{", "3", '[["all","social"],["all"],[1,"all"],null]']) {
    store.set(PILLS_KEY, bad);
    expect(loadPills().size).toBe(0);
  }
});
