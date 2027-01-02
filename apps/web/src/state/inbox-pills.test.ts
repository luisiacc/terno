// @vitest-environment jsdom
import { LIST_FILTERS, type Account, type InboxPartsResult, type ThreadSummary } from "@terno/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Plans 576, 578: the Inbox's pills: where they apply, the list each asks for, its top, a pill chosen, the counts. */

type Params = Record<string, unknown>;
const calls: { method: string; params: Params }[] = [];
const listeners = new Map<string, Set<(v: unknown) => void>>();
let answer: (params: Params, method: string) => Promise<unknown> = async () => ({});
vi.mock("~/rpc/connection", () => ({
  client: {
    connectionVersion: 0,
    call: (method: string, params: Params) => {
      calls.push({ method, params });
      return answer(params, method);
    },
    on: (event: string, fn: (v: unknown) => void) => {
      const set = listeners.get(event) ?? new Set();
      set.add(fn);
      listeners.set(event, set);
      return () => set.delete(fn);
    },
    onAttach: (fn: () => void) => {
      const set = listeners.get("attach") ?? new Set();
      set.add(fn as (v: unknown) => void);
      listeners.set("attach", set);
      return () => set.delete(fn as (v: unknown) => void);
    },
  },
}));
const emit = (event: string) => listeners.get(event)?.forEach((fn) => fn({}));

vi.stubGlobal("matchMedia", (media: string) => ({ media, matches: false, addEventListener() {}, removeEventListener() {} }));
const stored = new Map<string, string>();
vi.stubGlobal("localStorage", { getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => void stored.set(k, v), removeItem: (k: string) => void stored.delete(k) });

const { setApp, getApp, navigate, takeVisit, useApp } = await import("~/state/app");
const { useList, reloadList, currentScope, listKey, landCursor, inboxTop, listAnchor, refreshPolicy, retryList } = await import("~/state/list");
const { leftOnPill, listPill, pillScopeName, listPlace, shownPills, choosePill, useInboxParts, watchInboxParts } = await import("~/state/inbox-pills");
const { activeFilter, mailboxKey, withFilter } = await import("~/lib/unread-filter");
const { usePins } = await import("~/state/pins");
const { useReminders } = await import("~/state/reminders");
const { setListFilter } = await import("~/lib/unread");
const { act, fitting } = await import("~/lib/actions");
const { isMac, pressRow, selectScope } = await import("~/lib/select");
const { notNewsletterFromList } = await import("~/lib/not-newsletter");
const { undoLast, useSnack } = await import("~/lib/snack");
const { loadPills } = await import("~/lib/pill-memory");
const { parsePlace, placeOf } = await import("~/lib/place");

const gmail = (id: number, over: Partial<Account> = {}) => ({ id, kind: "gmail", email: `g${id}@x.com`, displayName: `G${id}`, separateTabs: true, ...over }) as unknown as Account;
const outlook = (id: number) => ({ id, kind: "outlook", email: `o${id}@x.com`, displayName: `O${id}`, separateTabs: true }) as unknown as Account;
const imap = (id: number) => ({ id, kind: "imap", email: `i${id}@x.com`, displayName: `I${id}` }) as unknown as Account;
const row = (id: number, over: Partial<ThreadSummary> = {}) => ({ id, accountId: 1, lastDate: 1e9 - id, unread: false, starred: false, hasAttachments: false, categoryIds: [], fromEmail: `s${id}@x.com`, ...over }) as unknown as ThreadSummary;

const INBOX = { query: "", view: "inbox" as const, accountId: null, categoryId: null, reviewCategoryId: null, folder: null, gmailTab: null, reminders: false, followups: false, putAway: false, today: false, people: false, actionPreview: null, selectedId: null, checked: new Set<number>(), scope: null };
const lastList = () => calls.filter((c) => c.method === "threads.list").at(-1)?.params;

beforeEach(() => {
  calls.length = 0;
  refreshPolicy.cursor = () => false;
  usePins.setState({ ids: new Set(), loaded: true });
  useReminders.setState({ byThread: new Map(), due: 0, loaded: true });
  answer = async (_p, method) => (method === "threads.list" ? { items: [row(1), row(2)], nextCursor: null } : method === "threads.scopeCount" ? { count: 2, capped: false } : {});
  setApp({ ...INBOX, ready: true, accounts: [gmail(1), imap(2)], inboxPill: "main", inboxPills: new Map(), listFilters: new Map(), spaces: [], spaceId: null });
});

describe("where a pill applies", () => {
  it("only on the plain Inbox, in Split and List alike (nothing here asks which): not a category, a folder, a search, an own list or an action preview", () => {
    expect(listPill(getApp())).toBe("main");
    expect(listPill({ ...getApp(), categoryId: 3 })).toBeNull();
    expect(listPill({ ...getApp(), view: "all", folder: "Work", accountId: 1 })).toBeNull();
    expect(listPill({ ...getApp(), query: "invoice" })).toBeNull();
    expect(listPill({ ...getApp(), view: "all", reminders: true })).toBeNull();
    expect(listPill({ ...getApp(), gmailTab: "social", accountId: 1 })).toBeNull();
    // Codex's critique, 9: a preview satisfies the plain Inbox's rule but is its own list
    expect(listPill({ ...getApp(), actionPreview: "rule:1" })).toBeNull();
  });

  it("Promotions is a pill only where an account in scope has Gmail's tab and keeps it apart (an Outlook account, only Other: Codex's critique, 6)", () => {
    expect(shownPills(getApp())).toEqual(["main", "newsletters", "promotions", "all"]);
    expect(listPill({ ...getApp(), inboxPill: "promotions" })).toBe("promotions");
    for (const accounts of [[outlook(3)], [imap(2)], [gmail(1, { separateTabs: false })], [gmail(1, { unified: false })]]) {
      expect(shownPills({ ...getApp(), accounts })).toEqual(["main", "newsletters", "all"]);
      // chosen, it reads as Important
      expect(listPill({ ...getApp(), accounts, inboxPill: "promotions" })).toBe("main");
    }
    // an account kept out of all accounts' Inbox still has its own Promotions
    expect(shownPills({ ...getApp(), accounts: [gmail(1, { unified: false })], accountId: 1 })).toContain("promotions");
  });

  it("the shared rules read a pill's place: Newsletters' part, Promotions' tab", () => {
    expect(listPlace({ ...getApp(), inboxPill: "newsletters" })).toMatchObject({ inboxPart: "newsletters" });
    expect(listPlace({ ...getApp(), inboxPill: "promotions" })).toMatchObject({ gmailTab: "promotions" });
    expect(listPlace({ ...getApp(), categoryId: 3, inboxPill: "newsletters" }).inboxPart).toBeUndefined();
  });
});

describe("the list each pill asks for", () => {
  it("Important, Newsletters, Promotions across accounts, All; select-all's scope the same", async () => {
    await reloadList();
    expect(lastList()).toMatchObject({ view: "inbox", part: "main" });
    expect(lastList()!.tab).toBeUndefined();
    expect(currentScope()).toMatchObject({ kind: "view", view: "inbox", part: "main" });
    choosePill("newsletters");
    await vi.waitFor(() => expect(lastList()).toMatchObject({ part: "newsletters" }));
    choosePill("promotions");
    await vi.waitFor(() => expect(lastList()).toMatchObject({ tab: "promotions", part: "main" }));
    expect(lastList()!.accountId).toBeUndefined();
    expect(currentScope()).toMatchObject({ tab: "promotions", part: "main" });
    choosePill("all");
    await vi.waitFor(() => expect(lastList()).toMatchObject({ part: "all" }));
    // each pill is its own list (its own place)
    const keys = new Set<string>();
    for (const p of ["main", "newsletters", "promotions", "all"] as const) {
      setApp({ inboxPill: p });
      keys.add(listKey());
    }
    expect(keys.size).toBe(4);
  });

  it("a page after the first keeps the part (Codex's critique, 1)", async () => {
    answer = async (p, method) => (method === "threads.list" ? { items: p.cursor ? [row(3)] : [row(1), row(2)], nextCursor: p.cursor ? null : { lastDate: 1, id: 2 } } : {});
    setApp({ inboxPill: "newsletters" });
    await reloadList();
    const { loadMore } = await import("~/state/list");
    await loadMore();
    const pages = calls.filter((c) => c.method === "threads.list");
    expect(pages.at(-1)!.params).toMatchObject({ part: "newsletters", cursor: { lastDate: 1, id: 2 } });
  });

  it("the top (pins, reminders) leads Important alone (Codex's critique, 2)", async () => {
    usePins.setState({ ids: new Set([9]), loaded: true });
    answer = async (_p, method) => (method === "pins.threads" ? { items: [row(9)] } : method === "threads.list" ? { items: [row(1)], nextCursor: null } : method === "threads.scopeCount" ? { count: 1, capped: false } : { items: [] });
    await reloadList();
    expect(useList.getState().items.map((t) => t.id)).toEqual([9, 1]);
    calls.length = 0;
    choosePill("newsletters");
    await vi.waitFor(() => expect(lastList()).toMatchObject({ part: "newsletters" }));
    await vi.waitFor(() => expect(inboxTop.ids).toEqual([]));
    expect(calls.some((c) => c.method === "pins.threads")).toBe(false);
  });
});

describe("choosing a pill", () => {
  it("is a Back step, and ends the other list's selection in the same write (Codex's critique, 7)", () => {
    setApp({ selectedId: 2, checked: new Set([1, 2]), anchorId: 1 });
    takeVisit();
    choosePill("newsletters");
    expect(takeVisit()).toBe(true);
    expect(getApp()).toMatchObject({ inboxPill: "newsletters", selectedId: null, checked: new Set(), anchorId: null, scope: null });
    // choosing the one chosen does nothing
    setApp({ selectedId: 2 });
    choosePill("newsletters");
    expect(getApp().selectedId).toBe(2);
  });

  it("in Split it shows the list and opens nothing, here or after a failed load tried again; left so, it comes back so (plan 578, the owner)", async () => {
    await reloadList();
    setApp({ selectedId: 2 });
    choosePill("newsletters");
    await vi.waitFor(() => expect(useList.getState().itemsKey).toBe(listKey()));
    expect(getApp().selectedId).toBeNull();
    retryList();
    await vi.waitFor(() => expect(useList.getState().loading).toBe(false));
    expect(getApp().selectedId).toBeNull();
    // Important again, by its pill: its list alone, though a conversation was open there
    choosePill("main");
    await vi.waitFor(() => expect(useList.getState().itemsKey).toBe(listKey()));
    expect(getApp().selectedId).toBeNull();
    // the app's own way to a list opens its first conversation as ever; back in the Inbox, it's as it was left
    setApp({ view: "archive" });
    await vi.waitFor(() => expect(getApp().selectedId).toBe(1));
    setApp({ view: "inbox", selectedId: null });
    await vi.waitFor(() => expect(useList.getState().itemsKey).toBe(listKey()));
    expect(getApp().selectedId).toBeNull();
    // one opened there since is what it comes back to
    setApp({ selectedId: 2 });
    setApp({ view: "archive", selectedId: null });
    await vi.waitFor(() => expect(getApp().selectedId).toBe(1));
    setApp({ view: "inbox", selectedId: null });
    await vi.waitFor(() => expect(getApp().selectedId).toBe(2));
  });

  it("an Inbox left with nothing open for another reason still opens its first conversation", async () => {
    // (an account's, no pill of which another test chose)
    setApp({ accountId: 2, inboxPill: "all" });
    await reloadList();
    setApp({ selectedId: null });
    setApp({ view: "archive" });
    await vi.waitFor(() => expect(useList.getState().itemsKey).toBe(listKey()));
    setApp({ view: "inbox", selectedId: null });
    await vi.waitFor(() => expect(getApp().selectedId).toBe(1));
  });

  it("in List the cursor is on a row, as in every list: it opens nothing", async () => {
    refreshPolicy.cursor = () => true;
    await reloadList();
    choosePill("newsletters");
    await vi.waitFor(() => expect(getApp().selectedId).toBe(1));
    expect(getApp().readerOpen).toBe(false);
  });

  it("in List a pill keeps the cursor where it was left (Codex's review)", async () => {
    refreshPolicy.cursor = () => true;
    setApp({ accountId: 2 });
    await reloadList();
    setApp({ selectedId: 2 });
    choosePill("newsletters");
    await vi.waitFor(() => expect(useList.getState().itemsKey).toBe(listKey()));
    choosePill("main");
    await vi.waitFor(() => expect(getApp().selectedId).toBe(2));
  });

  it("emptied after something was opened there, it's a mailbox like any other: new mail opens (Codex's review)", async () => {
    setApp({ accountId: 2 });
    choosePill("newsletters");
    await vi.waitFor(() => expect(useList.getState().itemsKey).toBe(listKey()));
    useList.setState({ items: [], index: new Map() });
    setApp({ view: "archive" });
    await vi.waitFor(() => expect(useList.getState().itemsKey).toBe(listKey()));
    setApp({ view: "inbox", selectedId: null });
    await vi.waitFor(() => expect(getApp().selectedId).toBe(1));
  });

  it("left open to nothing in Split and shown next in List, the cursor is on the first row that was on screen (Codex's re-check)", async () => {
    setApp({ accountId: 3 });
    choosePill("newsletters");
    await vi.waitFor(() => expect(useList.getState().itemsKey).toBe(listKey()));
    listAnchor.scrollAt = () => ({ id: 2, into: 0 });
    setApp({ view: "archive" });
    listAnchor.scrollAt = undefined;
    await vi.waitFor(() => expect(useList.getState().itemsKey).toBe(listKey()));
    refreshPolicy.cursor = () => true;
    setApp({ view: "inbox", selectedId: null });
    await vi.waitFor(() => expect(useList.getState().itemsKey).toBe(listKey()));
    expect(getApp().selectedId).toBe(2);
  });

  it("a new message just sent leaves the pane to it: its conversation never opens over the pill's list (Codex's re-check)", () => {
    setApp({ accountId: 3, inboxPill: "all", selectedId: null });
    setApp({ heldView: 7 });
    choosePill("newsletters");
    expect(getApp().heldView).toBeNull();
  });

  it("Promotions gone (no account keeps it apart) gives way to Important and is forgotten", () => {
    setApp({ inboxPill: "promotions" });
    setApp({ accounts: [gmail(1, { separateTabs: false })] });
    expect(getApp().inboxPill).toBe("main");
    setApp({ accounts: [gmail(1)] });
    expect(getApp().inboxPill).toBe("main");
  });

  it("Back and Forward carry the pill; an entry from before the pills is Important", () => {
    setApp({ inboxPill: "newsletters" });
    const place = placeOf(getApp());
    expect(parsePlace(JSON.parse(JSON.stringify(place)))).toMatchObject({ inboxPill: "newsletters" });
    const { inboxPill: _gone, ...old } = place;
    expect(parsePlace(old)).toMatchObject({ inboxPill: "main" });
    expect(parsePlace({ ...place, inboxPill: "bogus" })).toMatchObject({ inboxPill: "main" });
  });
});

describe("All is all of it (plan 578)", () => {
  const filtered = () => setApp({ listFilters: withFilter(new Map(), mailboxKey(getApp()), "unread") });

  it("choosing it turns off the Inbox's quick filter, in one write; the other pills keep it", async () => {
    filtered();
    choosePill("newsletters");
    expect(activeFilter(getApp())).toBe("unread");
    const seen: (string | undefined)[] = [];
    const off = useApp.subscribe((s) => seen.push(`${s.inboxPill} ${activeFilter(s)}`));
    choosePill("all");
    off();
    expect(seen).toEqual(["all undefined"]);
    await vi.waitFor(() => expect(lastList()).toMatchObject({ part: "all" }));
    expect(lastList()!.filter).toBeUndefined();
  });

  it("chosen again with a filter on: the filter goes, what's open stays, and it's no Back step", () => {
    setApp({ inboxPill: "all" });
    filtered();
    setApp({ selectedId: 2, readerOpen: true, checked: new Set([1]) });
    takeVisit();
    choosePill("all");
    expect(activeFilter(getApp())).toBeUndefined();
    expect(getApp()).toMatchObject({ inboxPill: "all", selectedId: 2, readerOpen: true, checked: new Set() });
    expect(takeVisit()).toBe(false);
  });

  it("its select-all is the Inbox's, the others' are theirs", () => {
    expect(pillScopeName({ ...getApp(), inboxPill: "all" })).toBeUndefined();
    expect(pillScopeName({ ...getApp(), inboxPill: "main" })).toBe("Important");
    expect(pillScopeName({ ...getApp(), categoryId: 3 })).toBeUndefined();
  });
});

describe("Lumen's From people (plan 591)", () => {
  const was = getApp().settings;
  const design = (id: string) => setApp({ settings: { ...getApp().settings, design: id } as never });
  const both = () => `${listPill(getApp())} ${activeFilter(getApp())}`;
  const writes = (fn: () => void): string[] => {
    const seen: string[] = [];
    const off = useApp.subscribe(() => seen.push(both()));
    fn();
    off();
    return seen;
  };
  beforeEach(() => {
    setApp({ listFilters: new Map(), supportedFilters: LIST_FILTERS });
    design("lumen");
  });
  afterEach(() => setApp({ settings: was, inboxPill: "main", listFilters: new Map() }));

  it("is a pill there alone, second; it lists the whole Inbox's mail from people", async () => {
    expect(shownPills(getApp()).slice(0, 2)).toEqual(["main", "people"]);
    choosePill("people");
    await vi.waitFor(() => expect(lastList()).toMatchObject({ view: "inbox", part: "all", filter: "people" }));
    expect(pillScopeName(getApp())).toBeUndefined();
    // another style, or a backend that doesn't know the filter: Important, unfiltered
    design("macos");
    expect(shownPills(getApp())).not.toContain("people");
    expect(both()).toBe("main undefined");
    design("lumen");
    expect(shownPills({ ...getApp(), supportedFilters: ["unread"] })).not.toContain("people");
    expect(listPill({ ...getApp(), supportedFilters: ["unread"] })).toBe("main");
  });

  it("is a filter of its own: one at a time, each way in one write", () => {
    setListFilter("unread");
    expect(writes(() => choosePill("people"))).toEqual(["people people"]);
    expect(getApp().listFilters.size).toBe(0);
    expect(writes(() => setListFilter("unread"))).toEqual(["all unread"]);
    // (the palette's From people is the pill)
    expect(writes(() => setListFilter("people"))).toEqual(["people people"]);
    expect(writes(() => setListFilter(undefined))).toEqual(["all undefined"]);
  });

  it("filters nothing but its Inbox, and the next pill is whole", () => {
    choosePill("people");
    expect(activeFilter({ ...getApp(), query: "invoice" })).toBeUndefined();
    expect(activeFilter({ ...getApp(), categoryId: 3 })).toBeUndefined();
    choosePill("newsletters");
    expect(both()).toBe("newsletters undefined");
  });

  it("a filter remembered beside it never comes back unasked: From people from another style, one set in a search from it", () => {
    setApp({ listFilters: withFilter(new Map(), mailboxKey(getApp()), "people") });
    expect(both()).toBe("main undefined");
    design("macos");
    expect(both()).toBe("main people");
    design("lumen");
    choosePill("people");
    setApp({ query: "invoice" });
    setListFilter("unread");
    expect(activeFilter(getApp())).toBe("unread");
    setApp({ query: "" });
    expect(both()).toBe("people people");
    choosePill("main");
    expect(both()).toBe("main undefined");
  });

  it("another style shows Important in its place: what's open stays, and pressing Important is no step (Codex code review)", async () => {
    choosePill("people");
    await vi.waitFor(() => expect(useList.getState().itemsKey).toBe(listKey()));
    setApp({ selectedId: 2, readerOpen: true });
    design("macos");
    await vi.waitFor(() => expect(useList.getState().itemsKey).toBe(listKey()));
    expect(getApp()).toMatchObject({ selectedId: 2, readerOpen: true });
    takeVisit();
    choosePill("main");
    expect(getApp()).toMatchObject({ inboxPill: "main", selectedId: 2, readerOpen: true });
    expect(takeVisit()).toBe(false);
  });

  it("left to, or launched on, it opens nothing in Split", async () => {
    setApp({ inboxPill: "people", selectedId: null });
    await vi.waitFor(() => expect(useList.getState().itemsKey).toBe(listKey()));
    expect(getApp().selectedId).toBeNull();
  });

  it("is remembered and is a place, as the others", () => {
    choosePill("people");
    expect([...loadPills().values()]).toContain("people");
    expect(parsePlace(placeOf(getApp()))?.inboxPill).toBe("people");
  });
});

describe("List shown from Split (plan 578)", () => {
  beforeEach(() => void (refreshPolicy.cursor = () => true));
  it("a cursor over the list that isn't a row of it (a newsletter from a notice, over Important) moves onto it; a row of it stays, and nothing is asked", async () => {
    await reloadList();
    setApp({ selectedId: 2, checked: new Set([1]) });
    calls.length = 0;
    landCursor();
    expect(getApp()).toMatchObject({ selectedId: 2, checked: new Set([1]) });
    setApp({ selectedId: 77 });
    landCursor();
    expect(getApp().selectedId).toBe(1);
    expect(calls).toEqual([]);
  });

  it("a list still loading is left to its own landing", async () => {
    await reloadList();
    setApp({ selectedId: 77, inboxPill: "newsletters" });
    landCursor();
    expect(getApp().selectedId).toBe(77);
  });
});

describe("Move to Inbox in a pill (Codex's critique, 3)", () => {
  it("takes only the rows in a tab their account keeps apart", async () => {
    answer = async (_p, method) => (method === "threads.list" ? { items: [row(1, { tab: 1 }), row(2), row(3, { accountId: 2, tab: 1 })], nextCursor: null } : {});
    setApp({ inboxPill: "all" });
    await reloadList();
    expect(fitting("moveToInbox", [1, 2, 3])).toEqual([1]);
    expect(fitting("archive", [1, 2, 3])).toEqual([1, 2, 3]);
  });

  it("a trashed one opened over the pill is still restored, by its own place (Codex's review, 7)", async () => {
    answer = async (_p, method) => (method === "threads.list" ? { items: [row(1, { tab: 1 }), row(2), row(4, { inInbox: false, inTrash: true, inSpam: false })], nextCursor: null } : {});
    setApp({ inboxPill: "main" });
    await reloadList();
    expect(fitting("moveToInbox", [1, 2, 4])).toEqual([1, 4]);
  });

  it("a select-all of a pill never moves to the Inbox by scope: that would restore its conversations' trashed mail (Codex's review, 1)", async () => {
    setApp({ inboxPill: "all" });
    await reloadList();
    setApp({ scope: { key: listKey(), scope: currentScope()!, label: "Inbox", count: 2 } as never });
    await act("moveToInbox");
    expect(calls.some((c) => c.method === "threads.actScope")).toBe(false);
  });
});

describe("a pill's select-all and Not a newsletter", () => {
  it("a select-all is named by its pill, Codex's review, 10", async () => {
    setApp({ inboxPill: "newsletters" });
    await reloadList();
    selectScope(2);
    expect(getApp().scope?.label).toBe("Newsletters");
  });

  it("Not a newsletter's Undo is the last one at once, and a late answer leaves another list alone (Codex's review, 5, 6)", async () => {
    let reply: ((v: unknown) => void) | null = null;
    answer = async (_p, method) => {
      if (method === "threads.list") return { items: [row(1), row(2, { fromEmail: "news@x.com" }), row(3, { fromEmail: "news@x.com" })], nextCursor: null };
      if (method === "today.notNewsletterThreads") return new Promise((resolve) => (reply = resolve));
      return {};
    };
    setApp({ inboxPill: "newsletters" });
    await reloadList();
    const before = useSnack.getState().undo;
    const done = notNewsletterFromList(2);
    expect(useSnack.getState().undo).not.toBe(before);
    expect(useList.getState().items.map((r) => r.id)).toEqual([1, 3]);
    // All chosen before the answer: its rows stay
    setApp({ inboxPill: "all" });
    await reloadList();
    reply!({ added: [{ id: 9, email: "news@x.com", name: "News" }], evicted: [] });
    await done;
    expect(useList.getState().items.map((r) => r.id)).toEqual([1, 2, 3]);
  });
});

describe("undoing Not a newsletter", () => {
  it("puts the cursor back on the conversation (Codex's review, 6)", async () => {
    let out = false;
    answer = async (_p, method) => {
      if (method === "threads.list") return { items: out ? [row(1), row(3)] : [row(1), row(2), row(3)], nextCursor: null };
      if (method === "today.notNewsletterThreads") { out = true; return { added: [{ id: 9, email: "s2@x.com", name: "News" }], evicted: [] }; }
      if (method === "today.notNewslettersUndo") out = false;
      return {};
    };
    setApp({ inboxPill: "newsletters" });
    await reloadList();
    setApp({ selectedId: 2 });
    await notNewsletterFromList(2);
    expect(getApp().selectedId).toBe(3);
    undoLast();
    await vi.waitFor(() => expect(getApp().selectedId).toBe(2));
  });

  // plan 578's critique, 5: Split opens a row, so the cursor is usually on the newsletter; its next issue may be the next row
  const issues = () => {
    let out = false;
    answer = async (_p, method) => {
      if (method === "threads.list") return { items: out ? [row(1)] : [row(1), row(2, { fromEmail: "news@x.com" }), row(3, { fromEmail: "news@x.com" })], nextCursor: null };
      if (method === "today.notNewsletterThreads") { out = true; return { added: [{ id: 9, email: "news@x.com", name: "News" }], evicted: [] }; }
      if (method === "today.notNewslettersUndo") out = false;
      return {};
    };
    setApp({ inboxPill: "newsletters" });
    return reloadList();
  };
  it("puts it back past the sender's other issues too, which left with it (plan 578)", async () => {
    await issues();
    setApp({ selectedId: 2 });
    await notNewsletterFromList(2);
    expect(getApp().selectedId).toBe(1);
    undoLast();
    await vi.waitFor(() => expect(getApp().selectedId).toBe(2));
  });
  it("leaves it where it was when it was another conversation's (a row's menu, plan 578)", async () => {
    await issues();
    setApp({ selectedId: 1 });
    await notNewsletterFromList(2);
    undoLast();
    await vi.waitFor(() => expect(useList.getState().items).toHaveLength(3));
    await new Promise((r) => setTimeout(r, 0));
    expect(getApp().selectedId).toBe(1);
  });

  it("puts it back on an open issue the sender's others took with them (another's row menu, plan 578's code review, 7)", async () => {
    await issues();
    setApp({ selectedId: 3 });
    await notNewsletterFromList(2);
    expect(getApp().selectedId).toBe(1);
    undoLast();
    await vi.waitFor(() => expect(getApp().selectedId).toBe(3));
  });
  it("leaves it on the row it stepped to when that one was chosen since (plan 578's code review, 7)", async () => {
    await issues();
    setApp({ selectedId: 2 });
    await notNewsletterFromList(2);
    setApp({ selectedId: null });
    setApp({ selectedId: 1 });
    undoLast();
    await vi.waitFor(() => expect(useList.getState().items).toHaveLength(3));
    await new Promise((r) => setTimeout(r, 0));
    expect(getApp().selectedId).toBe(1);
  });

  it("leaves the cursor with a row checked since: the reader shows what its buttons act on (plan 578's re-check)", async () => {
    await issues();
    setApp({ selectedId: 2 });
    await notNewsletterFromList(2);
    setApp({ checked: new Set([1]) });
    undoLast();
    await vi.waitFor(() => expect(useList.getState().items).toHaveLength(3));
    await new Promise((r) => setTimeout(r, 0));
    expect(getApp()).toMatchObject({ selectedId: 1, checked: new Set([1]) });
  });

  it("starring a conversation open over Newsletters keeps it open; a newsletter's star takes it to Important (plan 578's code review, 5)", async () => {
    setApp({ inboxPill: "newsletters" });
    await reloadList();
    setApp({ selectedId: 77 });
    await act("star");
    expect(getApp().selectedId).toBe(77);
    setApp({ selectedId: 1 });
    await act("star");
    expect(getApp().selectedId).toBe(2);
    // away from the Inbox, it goes as from any list
    setApp({ selectedId: 77 });
    await act("archive");
    expect(getApp().selectedId).not.toBe(77);
  });

  it("a multi-selection started with a conversation open over the list holds only the list's rows (plan 578's critique, 2)", async () => {
    await reloadList();
    const toggle = { shift: false, meta: isMac, ctrl: !isMac } as never;
    setApp({ selectedId: 77 });
    pressRow(2, toggle);
    expect([...getApp().checked]).toEqual([2]);
    setApp({ selectedId: 1, checked: new Set() });
    pressRow(2, toggle);
    expect([...getApp().checked].sort()).toEqual([1, 2]);
  });
});

describe("the counts (plan 576 §5, Codex's critique, 12)", () => {
  const parts = (n: number): InboxPartsResult => ({ main: n, newsletters: 1, promotions: 2, all: n + 3, promotionsShown: true });

  it("asked while watched, again on the counts event (one in flight), for the scope on screen only", async () => {
    let release: (() => void) | null = null;
    let n = 0;
    answer = (p, method) => {
      if (method !== "counts.inboxParts") return Promise.resolve({});
      n++;
      const at = n;
      return new Promise((resolve) => (release = () => resolve(parts(at * 10 + (p.accountId ? 1 : 0)))));
    };
    const reads = () => calls.filter((c) => c.method === "counts.inboxParts");
    const stop = watchInboxParts();
    expect(reads()).toHaveLength(1);
    emit("counts");
    emit("counts");
    expect(reads()).toHaveLength(1);
    release!();
    await vi.waitFor(() => expect(reads()).toHaveLength(2));
    expect(useInboxParts.getState().parts?.main).toBe(10);
    // the scope changes while a read is out: its answer is another scope's, dropped
    setApp({ accountId: 1 });
    release!();
    await vi.waitFor(() => expect(reads()).toHaveLength(3));
    expect(reads().at(-1)!.params).toEqual({ accountId: 1 });
    release!();
    await vi.waitFor(() => expect(useInboxParts.getState().parts?.main).toBe(31));
    stop();
    emit("counts");
    expect(reads()).toHaveLength(3);
  });
  it("a read asked again during one is dropped when the pills go meanwhile", async () => {
    let release: (() => void) | null = null;
    answer = (_p, method) => (method === "counts.inboxParts" ? new Promise((resolve) => (release = () => resolve(parts(1)))) : Promise.resolve({}));
    const reads = () => calls.filter((c) => c.method === "counts.inboxParts");
    const stop = watchInboxParts();
    emit("counts");
    stop();
    release!();
    await new Promise((r) => setTimeout(r, 0));
    expect(reads()).toHaveLength(1);
  });
});

describe("each Inbox remembers its pill (plan 579)", () => {
  const inbox = (accountId: number | null) => navigate({ view: "inbox", accountId });

  it("an account's apart from the all-accounts Inbox's; one never chosen is Important; elsewhere and a search between change nothing", () => {
    choosePill("newsletters");
    inbox(1);
    expect(listPill(getApp())).toBe("main");
    choosePill("promotions");
    navigate({ view: "sent" });
    inbox(null);
    expect(listPill(getApp())).toBe("newsletters");
    // (an account with no Promotions sends no other Inbox back to Important)
    inbox(2);
    expect(listPill(getApp())).toBe("main");
    inbox(1);
    expect(listPill(getApp())).toBe("promotions");
    choosePill("main");
    setApp({ query: "invoice" });
    setApp({ query: "" });
    expect(listPill(getApp())).toBe("main");
    navigate({ reminders: true });
    inbox(1);
    expect(listPill(getApp())).toBe("main");
  });

  it("a launch opens on it, whichever Inbox that is (Codex's critique, 2), and it's stored as chosen", () => {
    choosePill("newsletters");
    inbox(1);
    choosePill("all");
    expect(loadPills()).toEqual(new Map([["all", "newsletters"], ["account:1", "all"]]));
    setApp({ ...INBOX, ready: false, inboxPill: "main" });
    setApp({ ready: true });
    expect(listPill(getApp())).toBe("newsletters");
    setApp({ ...INBOX, ready: false, inboxPill: "main" });
    setApp({ ready: true, accountId: 1, view: "inbox" });
    expect(listPill(getApp())).toBe("all");
    // Back into the page: the entry's own
    setApp({ ...INBOX, ready: false, inboxPill: "main" });
    setApp({ ready: true, inboxPill: "all" });
    expect(listPill(getApp())).toBe("all");
  });

  it("a notice's Important isn't remembered, until its pill is pressed (Codex's critique, 6)", () => {
    choosePill("newsletters");
    navigate({ view: "inbox", accountId: null, inboxPill: "main" });
    expect(listPill(getApp())).toBe("main");
    navigate({ view: "inbox" });
    expect(listPill(getApp())).toBe("main");
    navigate({ view: "sent" });
    inbox(null);
    expect(listPill(getApp())).toBe("newsletters");
    navigate({ view: "inbox", accountId: null, inboxPill: "main" });
    setApp({ selectedId: 2 });
    choosePill("main");
    expect(getApp().selectedId).toBe(2);
    navigate({ view: "sent" });
    inbox(null);
    expect(listPill(getApp())).toBe("main");
  });

  it("Promotions gone is forgotten there alone, also when it went during a search (Codex's critique, 8)", () => {
    setApp({ accounts: [gmail(1), gmail(3)] });
    inbox(3);
    choosePill("promotions");
    inbox(1);
    choosePill("promotions");
    setApp({ query: "sale" });
    setApp({ accounts: [gmail(1, { separateTabs: false }), gmail(3)] });
    setApp({ query: "" });
    setApp({ accounts: [gmail(1), gmail(3)] });
    expect(listPill(getApp())).toBe("main");
    navigate({ view: "sent" });
    inbox(1);
    expect(listPill(getApp())).toBe("main");
    inbox(3);
    expect(listPill(getApp())).toBe("promotions");
  });

  it("Promotions gone while in a category is forgotten too, and a preview left comes back on its pill (Codex's review, 1 and 6)", async () => {
    choosePill("promotions");
    navigate({ categoryId: 3 });
    setApp({ accounts: [gmail(1, { separateTabs: false })] });
    navigate({ view: "inbox", accountId: null, categoryId: null });
    setApp({ accounts: [gmail(1)] });
    expect(listPill(getApp())).toBe("main");
    // Important by a notice, Newsletters remembered: the conversation it comes back to is Important's
    choosePill("newsletters");
    navigate({ view: "inbox", accountId: null, inboxPill: "main" });
    const { enterPreview, leavePreview } = await import("~/state/action-preview");
    enterPreview("rule:1");
    leavePreview();
    expect(listPill(getApp())).toBe("main");
  });

  it("the place Back brings is that Inbox's from then on, a page reloaded on the way too (Codex's review, 4); one that isn't an Inbox changes none", () => {
    choosePill("all");
    const place = placeOf({ ...getApp(), inboxPill: "newsletters" });
    expect(leftOnPill(getApp(), place).inboxPills!.get("all")).toBe("newsletters");
    expect(leftOnPill(getApp(), { ...place, view: "sent" })).toEqual({});
  });

  it("Newsletters not looked at yet (a launch on it) opens nothing in Split, nor on coming back (Codex's critique, 3); Important opens its first", async () => {
    setApp({ accounts: [gmail(21), gmail(22)], inboxPills: new Map([["account:21", "newsletters"]]) });
    inbox(21);
    await vi.waitFor(() => expect(useList.getState().itemsKey).toBe(listKey()));
    expect(listPill(getApp())).toBe("newsletters");
    expect(getApp().selectedId).toBeNull();
    inbox(22);
    await vi.waitFor(() => expect(getApp().selectedId).toBe(1));
    inbox(21);
    await vi.waitFor(() => expect(useList.getState().itemsKey).toBe(listKey()));
    expect(getApp().selectedId).toBeNull();
  });
});
