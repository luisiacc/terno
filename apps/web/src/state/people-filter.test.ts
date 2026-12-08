// @vitest-environment jsdom
/** Plan 287: People's filter (remembered, what's asked, its words) and People inside a focused account. */
import type { Account, PeopleList } from "@terno/core";
import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import es from "@terno/i18n/locales/es";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  (globalThis as Record<string, unknown>).matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
});
const call = vi.fn();
vi.mock("~/rpc/connection", () => ({ client: { call: (...a: unknown[]) => call(...a), on: () => () => {}, onAttach: () => () => {} } }));

const { usePeople } = await import("~/state/people");
const { getApp, navigate, setApp } = await import("~/state/app");
const { actOnPersonItem, askLastEmails, installPeople, loadPeople, openPeople, peopleFilter, setPeopleFilter, searchPeople, selectPerson } = await import("~/lib/people");
const { enterPreview, leavePreview } = await import("~/state/action-preview");
const { enterReview, leaveReview } = await import("~/lib/review");
installPeople();
const { accountsLabel, effectivePeopleFilter, filterSummary, loadPeopleFilter, NO_PEOPLE_FILTER, rangeDays, rangeLabel: rangeWords, savePeopleFilter, toggleAccount, withoutDate } = await import("~/lib/people-filter");

const account = (id: number, name: string) => ({ id, displayName: name, email: `${name.toLowerCase()}@x.test`, color: "brown" }) as unknown as Account;
const accounts = [account(1, "Home"), account(2, "Work"), account(3, "Club")];
const empty: PeopleList = { open: [], everyone: [], everyoneVersion: 1, index: "ready" };

afterEach(() => {
  call.mockReset();
  usePeople.setState({ list: null, query: "", hits: null, page: null, reading: null, failed: false, pageFailed: null, filter: NO_PEOPLE_FILTER, listScope: "", lastEmails: new Map() });
  navigate({ view: "inbox", accountId: null });
  setApp({ soloAccountId: null, accounts: [] });
});

describe("the filter as set", () => {
  it("is remembered, and anything unreadable is none", () => {
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
    savePeopleFilter({ within: "month", range: null, accounts: [2, 3] }, storage);
    expect(loadPeopleFilter(storage)).toEqual({ within: "month", range: null, accounts: [2, 3] });
    savePeopleFilter(NO_PEOPLE_FILTER, storage);
    expect(store.size).toBe(0);
    store.set("terno:people-filter", '{"within":"decade","accounts":[1,"x",-2,1]}');
    expect(loadPeopleFilter(storage)).toEqual({ within: null, range: null, accounts: [1] });
    store.set("terno:people-filter", "{nope");
    expect(loadPeopleFilter(storage)).toEqual(NO_PEOPLE_FILTER);
  });

  it("ticking every account is every account; an account gone is left out of what's asked", () => {
    let c = toggleAccount(NO_PEOPLE_FILTER, 2, accounts);
    expect(c.accounts).toEqual([2]);
    c = toggleAccount(c, 3, accounts);
    expect(c.accounts).toEqual([2, 3]);
    expect(toggleAccount(c, 1, accounts).accounts).toEqual([]);
    expect(toggleAccount(c, 2, accounts).accounts).toEqual([3]);
    expect(effectivePeopleFilter({ within: null, range: null, accounts: [2, 9] }, accounts, null)).toEqual({ accounts: [2] });
    expect(effectivePeopleFilter({ within: null, range: null, accounts: [9] }, accounts, null)).toEqual({});
  });

  it("plan 356: an account out of the all-accounts Inbox is out of All accounts; ticked by name, or every account ticked, it's there", async () => {
    const { peopleAllAccounts } = await import("~/state/space-scope");
    const out = [accounts[0]!, { ...accounts[1]!, unified: false }, accounts[2]!];
    setApp({ accounts: out });
    const all = peopleAllAccounts(getApp());
    expect(all.map((a) => a.id)).toEqual([1, 3]);
    expect(peopleAllAccounts(getApp())).toBe(all);
    // none chosen: the accounts in the all-accounts Inbox
    expect(peopleFilter()).toEqual({ accounts: [1, 3] });
    expect(effectivePeopleFilter(NO_PEOPLE_FILTER, out, null, null, all)).toEqual({ accounts: [1, 3] });
    // ticking those is All accounts; ticking the one out too is a choice of its own (never collapsed back to All)
    let c = toggleAccount(NO_PEOPLE_FILTER, 1, out, all);
    expect(c.accounts).toEqual([1]);
    c = toggleAccount(c, 3, out, all);
    expect(c.accounts).toEqual([]);
    c = toggleAccount(toggleAccount(toggleAccount(NO_PEOPLE_FILTER, 1, out, all), 2, out, all), 3, out, all);
    expect(c.accounts).toEqual([1, 2, 3]);
    expect(effectivePeopleFilter(c, out, null, null, all)).toEqual({ accounts: [1, 2, 3] });
    expect(filterSummary(c, out, false, all)).toBe("3 accounts");
    expect(effectivePeopleFilter({ ...NO_PEOPLE_FILTER, accounts: [2] }, out, null, null, all)).toEqual({ accounts: [2] });
    // focused on it: it alone
    expect(effectivePeopleFilter(NO_PEOPLE_FILTER, out, 2, null, all)).toEqual({ accounts: [2] });
    // a choice stored when it was a choice, now just what All accounts holds: shown as All accounts, and a tick starts from that
    // (Codex code review: ticking Home ticked Club alone)
    expect(toggleAccount({ ...NO_PEOPLE_FILTER, accounts: [1, 3] }, 1, out, all).accounts).toEqual([1]);
    // every account out: nobody, as that Inbox (an empty list asked for)
    setApp({ accounts: out.map((a) => ({ ...a, unified: false })) });
    expect(peopleAllAccounts(getApp())).toEqual([]);
    expect(peopleFilter()).toEqual({ accounts: [] });
    // none out: as it was
    setApp({ accounts });
    expect(peopleAllAccounts(getApp())).toBe(accounts);
    expect(peopleFilter()).toEqual({});
  });

  it("in a focused account, that account alone (whatever was chosen); the date holds", () => {
    expect(effectivePeopleFilter({ within: "week", range: null, accounts: [2, 3] }, accounts, 1)).toEqual({ within: "week", accounts: [1] });
  });

  it("its words: the date, one or two accounts by name, more by their count; a focused account's say only the date", () => {
    expect(accountsLabel([accounts[0]!, accounts[1]!])).toBe("Home, Work");
    expect(accountsLabel(accounts.slice(0, 2).concat(account(4, "Four")))).toBe("3 accounts");
    expect(filterSummary({ within: "quarter", range: null, accounts: [2] }, accounts, false)).toBe("Past 3 months, Work");
    expect(filterSummary({ within: null, range: null, accounts: [2] }, accounts, true)).toBeNull();
    expect(filterSummary(NO_PEOPLE_FILTER, accounts, false)).toBeNull();
  });
});

describe("People in a focused account (plan 287)", () => {
  it("opens as that account's, keeping the focus; every read asks for it alone", () => {
    setApp({ accounts });
    navigate({ view: "inbox", accountId: 2 });
    setApp({ soloAccountId: 2 });
    openPeople();
    expect(getApp()).toMatchObject({ people: true, accountId: 2, soloAccountId: 2, view: "all" });
    usePeople.setState({ filter: { within: "week", range: null, accounts: [3] } });
    expect(peopleFilter()).toEqual({ within: "week", accounts: [2] });
  });

  it("leaving the focus to go somewhere leaves People; ending it without going anywhere keeps People, for every account", () => {
    setApp({ accounts });
    navigate({ view: "inbox", accountId: 2 });
    setApp({ soloAccountId: 2 });
    openPeople();
    setApp({ soloAccountId: null });
    expect(getApp()).toMatchObject({ people: true, accountId: null, soloAccountId: null });
    navigate({ view: "inbox", accountId: 2 });
    setApp({ soloAccountId: 2 });
    openPeople();
    navigate({ view: "inbox", accountId: null });
    expect(getApp()).toMatchObject({ people: false, soloAccountId: null });
    navigate({ view: "inbox", accountId: 2 });
    setApp({ soloAccountId: 2 });
    openPeople();
    // another account: neither the focus nor People holds
    setApp({ accountId: 3 });
    expect(getApp()).toMatchObject({ people: false, soloAccountId: null, accountId: 3 });
  });

  it("People of every account never carries an account", () => {
    navigate({ view: "inbox", accountId: 2 });
    openPeople();
    expect(getApp()).toMatchObject({ people: true, accountId: null });
    setApp({ accountId: 2 });
    expect(getApp().people).toBe(false);
  });
});

describe("a new filter, while reads are on their way (plan 287)", () => {
  it("a list asked in the old scope is dropped as it answers; Everyone's version is asked back only in its own scope", async () => {
    setApp({ accounts });
    openPeople();
    let late!: (l: PeopleList) => void;
    call.mockImplementationOnce(() => new Promise((r) => (late = r)));
    const first = loadPeople();
    call.mockImplementation(async () => ({ ...empty, everyoneVersion: 7 }));
    setPeopleFilter({ within: "month", range: null, accounts: [] });
    await vi.waitFor(() => expect(usePeople.getState().list?.everyoneVersion).toBe(7));
    late({ ...empty, everyoneVersion: 3 });
    await first;
    expect(usePeople.getState()).toMatchObject({ list: { everyoneVersion: 7 }, listScope: JSON.stringify({ within: "month" }) });
    expect(call).toHaveBeenCalledWith("people.list", { filter: { within: "month" } });
    // the same scope again: Everyone's version asked back
    await loadPeople();
    expect(call).toHaveBeenLastCalledWith("people.list", { known: 7, filter: { within: "month" } });
  });

  it("a search and the rows' dates from the old scope are dropped; the page is read again in the new one", async () => {
    setApp({ accounts });
    openPeople();
    call.mockImplementation(async (method: string) => (method === "people.person" ? { key: "ana@x.test", email: "ana@x.test", name: "Ana", items: [], conversations: [], more: false } : method === "people.list" ? empty : method === "people.search" ? { hits: [], index: "ready" } : method === "people.lastEmails" ? { last: {} } : null));
    selectPerson("ana@x.test", "ana@x.test");
    let lateHits!: (h: unknown) => void;
    let lateLast!: (h: unknown) => void;
    call.mockImplementationOnce(() => new Promise((r) => (lateHits = r)));
    searchPeople("an");
    call.mockImplementationOnce(() => new Promise((r) => (lateLast = r)));
    askLastEmails([{ key: "bo@x.test", email: "bo@x.test" }]);
    setPeopleFilter({ within: null, range: null, accounts: [2] });
    expect(call).toHaveBeenCalledWith("people.person", { email: "ana@x.test", filter: { accounts: [2] } });
    expect(call).toHaveBeenCalledWith("people.search", { query: "an", filter: { accounts: [2] } });
    lateHits({ hits: [{ name: "Old", email: "old@x.test", key: "old@x.test", last: 0, written: true, open: 0 }], index: "ready" });
    lateLast({ last: { "bo@x.test": 42 } });
    await new Promise((r) => setTimeout(r, 0));
    expect(usePeople.getState().hits?.hits.map((h) => h.key) ?? []).not.toContain("old@x.test");
    expect(usePeople.getState().lastEmails.get("bo@x.test")).toBeUndefined();
  });
});

describe("after the Codex code review (plan 287)", () => {
  const thread = (id: number, accountId = 1) => ({ id, accountId, subject: "Lease", fromName: "Ana", fromEmail: "ana@x.test", lastDate: 0 }) as never;
  const item = { kind: "today", item: { id: "waiting:1", thread: thread(1), why: { kind: "waiting", reply: { since: 1, rev: 0, message: 1 } } } } as never;
  const withAna = (items: unknown[]): PeopleList => ({ ...empty, open: items.length ? [{ key: "ana@x.test", email: "ana@x.test", name: "Ana", items: items as never, since: 1 }] : [] });

  it("a new filter takes what was shown in the old one off the screen at once: the list, the hits, the page, the rows' dates", () => {
    setApp({ accounts });
    openPeople();
    call.mockImplementation(() => new Promise(() => {}));
    void loadPeople();
    usePeople.setState({ list: withAna([item]), hits: { hits: [], index: "ready" }, page: { key: "ana@x.test", email: "ana@x.test", name: "Ana", items: [item], conversations: [], more: false }, lastEmails: new Map([["bo@x.test", 5]]) });
    setApp({ person: "ana@x.test" });
    setPeopleFilter({ within: null, range: null, accounts: [2] });
    expect(usePeople.getState()).toMatchObject({ list: null, hits: null, page: null });
    expect(usePeople.getState().lastEmails.size).toBe(0);
    expect(getApp().person).toBe("ana@x.test");
  });

  it("an act whose settled read a new filter overtook reads the scope again, so its item isn't left out", async () => {
    setApp({ accounts });
    openPeople();
    setApp({ person: "ana@x.test" });
    usePeople.setState({ list: withAna([item]), listScope: "{}", page: { key: "ana@x.test", email: "ana@x.test", name: "Ana", items: [item], conversations: [], more: false } });
    let settleList!: (l: PeopleList) => void;
    let listCalls = 0;
    call.mockImplementation((method: string) => {
      if (method === "today.waitingAct") return Promise.reject(new Error("offline"));
      if (method === "people.person") return Promise.resolve({ key: "ana@x.test", email: "ana@x.test", name: "Ana", items: [item], conversations: [], more: false });
      if (method === "people.list") {
        listCalls++;
        // the act's own settled read waits; the new filter's and any after answer at once, the item still open
        return listCalls === 1 ? new Promise((r) => (settleList = r)) : Promise.resolve(withAna([item]));
      }
      return Promise.resolve(null);
    });
    const acting = actOnPersonItem(item, "done");
    await vi.waitFor(() => expect(listCalls).toBe(1));
    setPeopleFilter({ within: "year", range: null, accounts: [] });
    await vi.waitFor(() => expect(listCalls).toBe(2));
    settleList(withAna([item]));
    await acting;
    await vi.waitFor(() => expect(listCalls).toBeGreaterThanOrEqual(3));
    await vi.waitFor(() => expect(usePeople.getState().list?.open[0]?.items).toHaveLength(1));
  });

  it("a preview left goes back to the focused account's People, focus and all", () => {
    setApp({ accounts });
    navigate({ view: "inbox", accountId: 2 });
    setApp({ soloAccountId: 2 });
    openPeople();
    call.mockImplementation(() => new Promise(() => {}));
    enterPreview("p-1");
    expect(getApp()).toMatchObject({ people: false, soloAccountId: null });
    leavePreview();
    expect(getApp()).toMatchObject({ people: true, accountId: 2, soloAccountId: 2 });
  });

  it("Review's way back is the focused account's People too", () => {
    setApp({ accounts, categories: [{ id: 7, name: "Work" } as never] });
    navigate({ view: "inbox", accountId: 2 });
    setApp({ soloAccountId: 2 });
    openPeople();
    call.mockImplementation(() => new Promise(() => {}));
    enterReview(7);
    expect(getApp()).toMatchObject({ people: false, reviewCategoryId: 7, soloAccountId: null });
    leaveReview();
    expect(getApp()).toMatchObject({ people: true, accountId: 2, soloAccountId: 2, reviewCategoryId: null });
  });

  it("a new filter reads the chosen person's page by the address as it was seen, never the key's spelling (Codex review 2)", () => {
    setApp({ accounts });
    openPeople();
    call.mockImplementation(() => new Promise(() => {}));
    // (a scope first: the session's first one clears nothing)
    setPeopleFilter({ within: "month", range: null, accounts: [] });
    usePeople.setState({ page: { key: "ana@x.test", email: "ana+work@x.test", name: "Ana", items: [], conversations: [], more: false } });
    setApp({ person: "ana@x.test" });
    call.mockClear();
    setPeopleFilter({ within: "week", range: null, accounts: [] });
    expect(call).toHaveBeenCalledWith("people.person", { email: "ana+work@x.test", filter: { within: "week" } });
    expect(usePeople.getState().reading).toEqual({ key: "ana@x.test", email: "ana+work@x.test" });
  });

  it("a search that fails with no hits of its own to keep says so (Retry reads it again); one that's superseded says nothing", async () => {
    setApp({ accounts });
    openPeople();
    call.mockImplementation((method: string) => (method === "people.search" ? Promise.reject(Object.assign(new Error("offline"), { code: "UNAVAILABLE" })) : new Promise(() => {})));
    setPeopleFilter({ within: "month", range: null, accounts: [] });
    searchPeople("an");
    await vi.waitFor(() => expect(usePeople.getState().searchFailed).toBe(true));
    call.mockImplementation((method: string) => (method === "people.search" ? Promise.reject(Object.assign(new Error("newer"), { code: "CANCELLED" })) : new Promise(() => {})));
    searchPeople("ana");
    await new Promise((r) => setTimeout(r, 0));
    expect(usePeople.getState().searchFailed).toBe(false);
  });

  it("an account removed while the app was closed leaves the filter as the app starts", () => {
    // (the app's accounts are in before People installs, as at boot)
    setApp({ ready: true, accounts });
    usePeople.setState({ filter: { within: null, range: null, accounts: [2, 9] } });
    installPeople();
    expect(usePeople.getState().filter.accounts).toEqual([2]);
  });

  it("an account gone leaves the filter as it's remembered", () => {
    setApp({ accounts });
    usePeople.setState({ filter: { within: "week", range: null, accounts: [2, 3] } });
    setApp({ accounts: accounts.filter((a) => a.id !== 3) });
    expect(usePeople.getState().filter).toEqual({ within: "week", range: null, accounts: [2] });
    expect(JSON.parse(localStorage.getItem("terno:people-filter")!)).toEqual({ within: "week", range: null, accounts: [2] });
  });
});

describe("a custom range (plan 287)", () => {
  const storage = () => {
    const store = new Map<string, string>();
    return { store, getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
  };

  it("is remembered as days; a broken one (no such day, its ends the wrong way round) is none, and a range drops a period", () => {
    const s = storage();
    savePeopleFilter({ within: null, range: { from: "2026-11-03", to: "2026-11-20" }, accounts: [] }, s);
    expect(loadPeopleFilter(s)).toEqual({ within: null, range: { from: "2026-11-03", to: "2026-11-20" }, accounts: [] });
    s.store.set("terno:people-filter", '{"within":"week","range":{"from":"2026-02-30","to":"2026-03-02"}}');
    expect(loadPeopleFilter(s)).toMatchObject({ within: "week", range: null });
    s.store.set("terno:people-filter", '{"range":{"from":"2026-11-20","to":"2026-11-03"}}');
    expect(loadPeopleFilter(s).range).toBeNull();
    s.store.set("terno:people-filter", '{"within":"week","range":{"from":"2026-11-03","to":"2026-11-03"}}');
    expect(loadPeopleFilter(s)).toMatchObject({ within: null, range: { from: "2026-11-03", to: "2026-11-03" } });
  });

  it("is asked from the local start of its first day to the local end of its last, without a period", () => {
    const f = effectivePeopleFilter({ within: "week", range: { from: "2026-11-03", to: "2026-11-03" }, accounts: [] }, accounts, null);
    expect(f).toEqual({ range: { from: new Date(2026, 10, 3).getTime(), to: new Date(2026, 10, 4).getTime() - 1 } });
  });

  it("its words: as short as they read, a year only when it isn't this one; its days counted whole", () => {
    const now = new Date(2026, 10, 26);
    // (Intl's thin spaces around the dash, read as plain ones)
    const rangeLabel = (r: Parameters<typeof rangeWords>[0], at: Date) => rangeWords(r, at).replace(/\s/g, " ");
    expect(rangeLabel({ from: "2026-11-03", to: "2026-11-20" }, now)).toBe("Nov 3 – 20");
    expect(rangeLabel({ from: "2026-10-28", to: "2026-11-04" }, now)).toBe("Oct 28 – Nov 4");
    expect(rangeLabel({ from: "2025-12-12", to: "2026-01-04" }, now)).toBe("Dec 12, 2025 – Jan 4, 2026");
    expect(rangeDays({ from: "2026-11-03", to: "2026-11-20" })).toBe(18);
    expect(rangeDays({ from: "2026-11-03", to: "2026-11-03" })).toBe(1);
    // (across a change of the clocks: still whole days)
    expect(rangeDays({ from: "2026-10-20", to: "2026-11-10" })).toBe(22);
    expect(filterSummary({ within: null, range: { from: "2026-11-03", to: "2026-11-20" }, accounts: [2] }, accounts, false)?.replace(/\s/g, " ")).toMatch(/^Nov 3 – 20(, \d{4})?, Work$/);
  });

  it("in Spanish, as the app's own locale says it (Codex review)", () => {
    setLocale("es", es);
    try {
      expect(rangeWords({ from: "2026-10-19", to: "2026-10-21" }, new Date(2026, 10, 26)).replace(/\s/g, " ")).toBe("19–21 de oct");
    } finally {
      setLocale("en", en);
    }
  });

  it("never starts before 1970 (what the filter's moments can be): a stored one that does is none (Codex review)", () => {
    const s = storage();
    s.store.set("terno:people-filter", '{"range":{"from":"1969-12-20","to":"1970-02-01"}}');
    expect(loadPeopleFilter(s).range).toBeNull();
  });

  it("clearing the date keeps the accounts", () => {
    expect(withoutDate({ within: null, range: { from: "2026-11-03", to: "2026-11-20" }, accounts: [2] })).toEqual({ within: null, range: null, accounts: [2] });
  });
});
