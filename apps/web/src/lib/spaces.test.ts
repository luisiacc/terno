// @vitest-environment jsdom
/**
 * Plan 326: a space in the window. "Every account" is its accounts for every read; switching is the one way in or out,
 * each space keeps its place; a write naming an account outside it leaves it; notices of mail outside it go where it is;
 * People keeps the space as a bound of its own; the active space is remembered on this device.
 */
import type { Account, Counts, Space } from "@terno/core";
import type { AppSettings } from "@terno/core/rpc";
import { beforeEach, expect, it, vi } from "vitest";

const calls: { method: string; params: Record<string, unknown> }[] = [];
const answers: Record<string, (params: Record<string, unknown>) => unknown> = {};
vi.mock("~/rpc/connection", () => ({
  client: {
    connectionVersion: 1,
    call: (method: string, params: Record<string, unknown>) => {
      calls.push({ method, params });
      const answer = answers[method];
      return answer ? Promise.resolve(answer(params)) : new Promise(() => {});
    },
    on: () => () => {},
    onAttach: () => () => {},
  },
}));

window.matchMedia = (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;

const { getApp, navigate, setApp, useApp, EMPTY_COUNTS } = await import("~/state/app");
const { currentScope, listKey } = await import("~/state/list");
const { applySpaces, installSpaces, noticeSpace, rememberSpace, restoredSpace, spaceAccounts, switchSpace, switchToNumber, windowAccountList, windowBadges, windowCounts } = await import("./spaces");
const { useFollowups } = await import("~/state/followups");
const { useReminders } = await import("~/lib/reminders");
const { effectivePeopleFilter, NO_PEOPLE_FILTER } = await import("./people-filter");
const { choosePill } = await import("~/state/inbox-pills");

const account = (id: number) => ({ id, displayName: `A${id}`, email: `a${id}@x.test` }) as Account;
const WORK: Space = { id: "w", name: "Work", accounts: [1, 2] };
const HOME: Space = { id: "h", name: "Home", accounts: [3] };
const settings = (over: Partial<AppSettings> = {}) => ({ useSpaces: true, ...over }) as AppSettings;
rememberSpace();

beforeEach(() => {
  setApp({ ready: true, accounts: [account(1), account(2), account(3)], categories: [{ id: 7 } as never], settings: settings(), spaces: [WORK, HOME], spaceId: null, view: "inbox", accountId: null, categoryId: null, reviewCategoryId: null, folder: null, gmailTab: null, reminders: false, today: false, query: "", soloAccountId: null, folders: [], selectedId: null });
  localStorage.clear();
  sessionStorage.clear();
  calls.length = 0;
  for (const k of Object.keys(answers)) delete answers[k];
});

it("a space's reads name its accounts; a list of it is another list; with none, nothing changes", () => {
  expect(currentScope()).toMatchObject({ kind: "view", view: "inbox" });
  expect(currentScope()).not.toHaveProperty("accounts");
  const whole = listKey();
  switchSpace("w");
  expect(getApp().spaceId).toBe("w");
  expect(spaceAccounts(getApp())).toEqual([1, 2]);
  expect(windowAccountList(getApp()).map((a) => a.id)).toEqual([1, 2]);
  expect(currentScope()).toMatchObject({ kind: "view", view: "inbox", accounts: [1, 2] });
  expect(listKey()).not.toBe(whole);
  // a search in a space is the space's; focused, the account's alone
  setApp({ query: "invoice" });
  expect(currentScope()).toMatchObject({ kind: "search", query: "invoice", accounts: [1, 2] });
  setApp({ query: "", soloAccountId: 2, accountId: 2 });
  setApp({ query: "invoice" });
  expect(currentScope()).toMatchObject({ kind: "search", accountId: 2 });
  expect(currentScope()).not.toHaveProperty("accounts");
});

it("a space's place has its Inbox's pill, the conversation open there being of it (plan 578, Codex code review #4)", () => {
  switchSpace("w");
  choosePill("newsletters");
  setApp({ selectedId: 40 });
  switchSpace("h");
  expect(getApp().inboxPill).toBe("main");
  switchSpace("w");
  expect(getApp()).toMatchObject({ spaceId: "w", inboxPill: "newsletters", selectedId: 40 });
  choosePill("main");
});

it("a space comes back on the pill its Inbox has now, and without a conversation of another (plan 579, Codex's critique, 4)", () => {
  switchSpace("w");
  navigate({ view: "inbox", accountId: 1 });
  choosePill("newsletters");
  setApp({ selectedId: 40, readerOpen: true });
  switchSpace(null);
  navigate({ view: "inbox", accountId: 1 });
  choosePill("all");
  switchSpace("w");
  expect(getApp()).toMatchObject({ spaceId: "w", accountId: 1, inboxPill: "all", selectedId: null, readerOpen: false });
  choosePill("main");
});

it("each space keeps the place it was left at; another starts on its Inbox", () => {
  switchSpace("w");
  navigate({ categoryId: 7 });
  setApp({ selectedId: 40 });
  switchSpace("h");
  expect(getApp()).toMatchObject({ spaceId: "h", view: "inbox", categoryId: null, selectedId: null });
  switchSpace("w");
  expect(getApp()).toMatchObject({ spaceId: "w", categoryId: 7, selectedId: 40 });
  switchToNumber(0);
  expect(getApp().spaceId).toBeNull();
  switchToNumber(2);
  expect(getApp().spaceId).toBe("h");
  // off, nothing to switch to
  setApp({ settings: settings({ useSpaces: false }) });
  switchToNumber(1);
  expect(getApp().spaceId).toBeNull();
});

it("a write naming an account outside the space leaves it in the same write; inside, it stays", () => {
  switchSpace("w");
  navigate({ accountId: 2, view: "sent" });
  expect(getApp()).toMatchObject({ spaceId: "w", accountId: 2 });
  navigate({ accountId: 3, view: "inbox" });
  expect(getApp()).toMatchObject({ spaceId: null, accountId: 3 });
  // turned off: the window is every account's
  switchSpace("w");
  setApp({ settings: settings({ useSpaces: false }) });
  expect(getApp().spaceId).toBeNull();
});

it("the spaces changing under the window: its space gone or emptied ends it; a place outside it goes to its Inbox", () => {
  switchSpace("w");
  navigate({ accountId: 2, view: "archive" });
  applySpaces({ spaces: [{ ...WORK, accounts: [1] }, HOME], revision: 5 });
  expect(getApp()).toMatchObject({ spaceId: "w", accountId: null, view: "inbox" });
  // an older list never undoes a newer one
  applySpaces({ spaces: [WORK, HOME], revision: 4 });
  expect(getApp().spaces[0]!.accounts).toEqual([1]);
  applySpaces({ spaces: [HOME], revision: 6 });
  expect(getApp().spaceId).toBeNull();
});

it("a notice of mail outside the space goes to the first space holding it, else every account; inside, it stays", () => {
  expect(noticeSpace(getApp(), 3)).toBeUndefined();
  switchSpace("w");
  expect(noticeSpace(getApp(), 2)).toBeUndefined();
  expect(noticeSpace(getApp(), 3)).toBe("h");
  setApp({ accounts: [...getApp().accounts, account(4)] });
  expect(noticeSpace(getApp(), 4)).toBeNull();
  // a notice for several accounts, or none named: every account
  expect(noticeSpace(getApp(), undefined)).toBeNull();
});

it("People in a space: its accounts are the bound, all of them chosen is still the space, never every account", () => {
  const accounts = [account(1), account(2)];
  expect(effectivePeopleFilter(NO_PEOPLE_FILTER, accounts, null, [1, 2])).toEqual({ accounts: [1, 2] });
  expect(effectivePeopleFilter({ ...NO_PEOPLE_FILTER, accounts: [1, 2] }, accounts, null, [1, 2])).toEqual({ accounts: [1, 2] });
  expect(effectivePeopleFilter({ ...NO_PEOPLE_FILTER, accounts: [2] }, accounts, null, [1, 2])).toEqual({ accounts: [2] });
  expect(effectivePeopleFilter(NO_PEOPLE_FILTER, accounts, 1, [1, 2])).toEqual({ accounts: [1] });
  expect(effectivePeopleFilter(NO_PEOPLE_FILTER, accounts, null)).toEqual({});
});

it("remembered on this device: restored while it's there with an account, forgotten otherwise", () => {
  switchSpace("h");
  expect(localStorage.getItem("terno:space")).toBe("h");
  expect(restoredSpace(getApp())).toEqual({ spaceId: "h" });
  expect(restoredSpace({ ...getApp(), spaces: [WORK] })).toEqual({});
  expect(localStorage.getItem("terno:space")).toBeNull();
  switchSpace(null);
  expect(localStorage.getItem("terno:space")).toBeNull();
});

it("counts: a space asks for its own; every account's push is kept whole for the badge and Settings", async () => {
  const pushed = { ...EMPTY_COUNTS, inboxUnread: 9 } as Counts;
  const space = { ...EMPTY_COUNTS, inboxUnread: 4 } as Counts;
  answers["counts.get"] = (p) => (p.accounts ? space : pushed);
  await windowCounts(pushed);
  expect(getApp().counts.inboxUnread).toBe(9);
  switchSpace("w");
  await windowCounts(pushed);
  expect(calls.filter((c) => c.method === "counts.get").at(-1)!.params).toEqual({ accounts: [1, 2] });
  expect([getApp().counts.inboxUnread, getApp().wholeCounts.inboxUnread]).toEqual([4, 9]);
});

it("Codex code review #2: a search from an account's place in a space is the space's, never every account's", () => {
  switchSpace("w");
  navigate({ accountId: 2, view: "archive" });
  setApp({ query: "invoice" });
  expect(currentScope()).toMatchObject({ kind: "search", accounts: [1, 2] });
  expect(currentScope()).not.toHaveProperty("accountId");
});

it("Codex code review #6: a settings reply never brings an older list of spaces back", () => {
  switchSpace("w");
  applySpaces({ spaces: [{ ...WORK, accounts: [1] }, HOME], revision: 100 });
  // a reply captured before that change, with the old list in it
  setApp({ settings: { ...settings(), spaces: [WORK, HOME] } as AppSettings });
  expect(spaceAccounts(getApp())).toEqual([1]);
});

it("Codex code review #7: a space whose accounts changed since it was left opens where it was, without the conversation it held", () => {
  applySpaces({ spaces: [WORK, HOME], revision: 200 });
  switchSpace("w");
  navigate({ categoryId: 7 });
  setApp({ selectedId: 40, readerOpen: true });
  switchSpace("h");
  applySpaces({ spaces: [{ ...WORK, accounts: [1] }, HOME], revision: 201 });
  switchSpace("w");
  expect(getApp()).toMatchObject({ spaceId: "w", categoryId: 7, selectedId: null, readerOpen: false });
});

it("Codex code review #9: a push while a space's read was on its way wins; the read that lands late changes nothing", async () => {
  let land!: (c: Counts) => void;
  answers["counts.get"] = () => new Promise<Counts>((r) => (land = r));
  switchSpace("w");
  const late = windowCounts();
  switchSpace(null);
  await windowCounts({ ...EMPTY_COUNTS, inboxUnread: 11 } as Counts);
  land({ ...EMPTY_COUNTS, inboxUnread: 2 } as Counts);
  await late;
  expect(getApp().counts.inboxUnread).toBe(11);
});

it("Codex code review round 2 #1: the active space losing an account closes what's open (it may be that account's)", () => {
  applySpaces({ spaces: [WORK, HOME], revision: 300 });
  switchSpace("w");
  setApp({ selectedId: 55, readerOpen: true });
  applySpaces({ spaces: [{ ...WORK, accounts: [1] }, HOME], revision: 301 });
  expect(getApp()).toMatchObject({ spaceId: "w", selectedId: null, readerOpen: false });
  // gaining one closes nothing
  setApp({ selectedId: 56 });
  applySpaces({ spaces: [{ ...WORK, accounts: [1, 2] }, HOME], revision: 302 });
  expect(getApp().selectedId).toBe(56);
});

it("Codex code review round 2 #2: installed, it reads the spaces at once (a change announced while the window started isn't missed)", async () => {
  const { installSpaces } = await import("./spaces");
  answers["spaces.list"] = () => ({ spaces: [{ ...WORK, name: "Office" }, HOME], revision: 9_999_999_999_999 });
  const off = installSpaces();
  await vi.waitFor(() => expect(getApp().spaces[0]!.name).toBe("Office"));
  off();
});

it("Codex review of the account drag #1: its Undo takes back only what the move changed (another window's edit stays)", async () => {
  const { moveAccountToSpace } = await import("./spaces");
  const { undoLast } = await import("~/lib/snack");
  applySpaces({ spaces: [WORK, HOME], revision: 400 });
  switchSpace("w");
  const edits: unknown[] = [];
  let rev = 401;
  answers["spaces.edit"] = (p) => {
    edits.push(p.edit);
    return { snapshot: { spaces: getApp().spaces, revision: rev++ }, space: null, index: 0 };
  };
  await moveAccountToSpace(2, "h");
  expect(edits).toEqual([{ kind: "moveAccount", accountId: 2, from: "w", to: "h" }]);
  undoLast();
  // (Astra review #3: one edit, back where it was: never out of Home before Work has room for it)
  await vi.waitFor(() => expect(edits).toHaveLength(2));
  expect(edits[1]).toEqual({ kind: "moveAccount", accountId: 2, from: "h", to: "w" });
});

it("Astra review #3, #4: a move's Undo is one edit of what the move changed: back where it was, checked for room first", async () => {
  const { undoMove } = await import("./spaces");
  applySpaces({ spaces: [WORK, HOME], revision: 1e14 + 500 });
  // out of Work into Home: back in one edit (Home's leaving waits on Work's room)
  expect(undoMove(2, "w", "h", { added: true, removed: true })).toEqual({ kind: "moveAccount", accountId: 2, from: "h", to: "w" });
  // Home had it already (another window): it stays there
  expect(undoMove(2, "w", "h", { added: false, removed: true })).toEqual({ kind: "moveAccount", accountId: 2, from: null, to: "w" });
  // Home deleted since: back to Work all the same
  expect(undoMove(2, "w", "gone", { added: true, removed: true })).toEqual({ kind: "moveAccount", accountId: 2, from: null, to: "w" });
  // from every account: only out of Home, and only if this move put it there
  expect(undoMove(1, null, "h", { added: true, removed: false })).toEqual({ kind: "account", id: "h", accountId: 1, on: false });
  expect(undoMove(1, null, "h", { added: false, removed: false })).toBeNull();
});

it("Astra review #1: the active space losing an account ends the checks with the reader (an Archive never reaches its rows)", () => {
  applySpaces({ spaces: [WORK, HOME], revision: 1e14 + 600 });
  switchSpace("w");
  setApp({ checked: new Set([70, 71]), anchorId: 70, scope: { kind: "all" } as never });
  applySpaces({ spaces: [{ ...WORK, accounts: [1] }, HOME], revision: 1e14 + 601 });
  expect(getApp().checked.size).toBe(0);
  expect(getApp()).toMatchObject({ anchorId: null, scope: null });
});

it("Astra review #11: back in a space, its place comes before its conversation's page (List closes a page when the list under it changes)", () => {
  applySpaces({ spaces: [WORK, HOME], revision: 1e14 + 700 });
  switchSpace("w");
  navigate({ categoryId: 7 });
  setApp({ selectedId: 40, readerOpen: true });
  switchSpace("h");
  const writes: { categoryId: number | null; readerOpen: boolean }[] = [];
  const off = useApp.subscribe((s, p) => {
    if (s.categoryId !== p.categoryId) writes.push({ categoryId: s.categoryId, readerOpen: s.readerOpen });
  });
  switchSpace("w");
  off();
  expect(writes).toEqual([{ categoryId: 7, readerOpen: false }]);
  expect(getApp()).toMatchObject({ categoryId: 7, selectedId: 40, readerOpen: true });
});

it("Astra review #12: Search all accounts leaves the space and any account's focus, the query kept", async () => {
  const { searchEveryAccount } = await import("./spaces");
  // every account's place was focused on account 3
  setApp({ soloAccountId: 3, accountId: 3 });
  switchSpace("w");
  setApp({ query: "invoice" });
  searchEveryAccount();
  expect(getApp()).toMatchObject({ spaceId: null, soloAccountId: null, query: "invoice" });
});

it("Astra review #2: a reload restores this window's own space, not the one another window chose since", () => {
  switchSpace("h");
  // another window went to Work (the device's) …
  localStorage.setItem("terno:space", "w");
  expect(restoredSpace(getApp())).toEqual({ spaceId: "h" });
  // … and this one was on every account
  switchSpace(null);
  localStorage.setItem("terno:space", "w");
  expect(restoredSpace(getApp())).toEqual({});
  // a new window (nothing of its own yet): the device's
  sessionStorage.clear();
  expect(restoredSpace(getApp())).toEqual({ spaceId: "w" });
});

it("Astra review #5: an account reordered in a space goes into the places its space's accounts hold among all of them", async () => {
  const { inSlots } = await import("@terno/core");
  expect(inSlots([1, 2, 3], [3, 1])).toEqual([3, 2, 1]);
  expect(inSlots([5, 1, 2, 3], [3, 2])).toEqual([5, 1, 3, 2]);
  // every account shown: the order as it is
  expect(inSlots([1, 2, 3], [2, 1, 3])).toEqual([2, 1, 3]);
});

it("plan 356: with an account out of the all-accounts Inbox, the late follow-ups are Follow-ups' (read); Reminders keeps its own; none out, the list's own", async () => {
  const off = installSpaces();
  try {
    // threads 10 and 11 late; Follow-ups of every account lists 10 alone (11 is the hidden account's)
    answers["followups.threads"] = (p) => ({ items: (p.accounts as number[]).includes(2) ? [{ id: 10 }, { id: 11 }] : [{ id: 10 }] });
    useFollowups.setState({ late: new Set([10, 11]), due: 2 });
    useReminders.setState({ due: 3 });
    expect(windowBadges()).toBeNull();
    setApp({ accounts: [account(1), { ...account(2), unified: false }, account(3)] });
    await vi.waitFor(() => expect(windowBadges()).toMatchObject({ reminders: null, followups: 1 }));
    // the accounts in the all-accounts Inbox named, so a read the backend answers before the switch is written counts them
    expect(calls.filter((c) => c.method === "followups.threads").at(-1)!.params).toEqual({ onTop: false, accounts: [1, 3] });
    // counts moving (mail read) don't read it again outside a space: the snapshot or a changed conversation does
    const asked = calls.length;
    setApp({ counts: { ...getApp().counts } });
    await Promise.resolve();
    expect(calls.length).toBe(asked);
    expect(calls.some((c) => c.method === "reminders.threads")).toBe(false);
    // another goes late: read again
    answers["followups.threads"] = () => ({ items: [{ id: 10 }, { id: 12 }] });
    useFollowups.setState({ late: new Set([10, 11, 12]), due: 3 });
    await vi.waitFor(() => expect(windowBadges()).toMatchObject({ reminders: null, followups: 2 }));
    // a space naming the hidden account: its own numbers, Reminders' too
    answers["reminders.threads"] = () => ({ items: [{ id: 20 }] });
    answers["followups.threads"] = (p) => ({ items: (p.accounts as number[]).includes(2) ? [{ id: 11 }] : [] });
    switchSpace("w");
    await vi.waitFor(() => expect(windowBadges()).toMatchObject({ reminders: 1, followups: 1 }));
    switchSpace(null);
    // back in the all-accounts Inbox: the lists' own numbers
    setApp({ accounts: [account(1), account(2), account(3)] });
    expect(windowBadges()).toBeNull();
  } finally {
    off();
    useFollowups.setState({ late: new Set(), due: 0 });
    useReminders.setState({ due: 0 });
  }
});
