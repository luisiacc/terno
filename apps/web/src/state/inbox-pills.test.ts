// @vitest-environment jsdom
import type { Account, InboxPartsResult, ThreadSummary } from "@terno/core";
import { beforeEach, describe, expect, it, vi } from "vitest";

/** Plan 576: List's Inbox pills: where they apply, the list each asks for, its top, a pill chosen, the counts. */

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
const { setApp, getApp, takeVisit } = await import("~/state/app");
const { useList, reloadList, currentScope, listKey, layoutChanged, inboxTop } = await import("~/state/list");
const { pillLayout, listPill, listPlace, shownPills, choosePill, useInboxParts, watchInboxParts } = await import("~/state/inbox-pills");
const { usePins } = await import("~/state/pins");
const { useReminders } = await import("~/state/reminders");
const { act, fitting } = await import("~/lib/actions");
const { selectScope } = await import("~/lib/select");
const { notNewsletterFromList } = await import("~/lib/not-newsletter");
const { undoLast, useSnack } = await import("~/lib/snack");
const { parsePlace, placeOf } = await import("~/lib/place");

const gmail = (id: number, over: Partial<Account> = {}) => ({ id, kind: "gmail", email: `g${id}@x.com`, displayName: `G${id}`, separateTabs: true, ...over }) as unknown as Account;
const outlook = (id: number) => ({ id, kind: "outlook", email: `o${id}@x.com`, displayName: `O${id}`, separateTabs: true }) as unknown as Account;
const imap = (id: number) => ({ id, kind: "imap", email: `i${id}@x.com`, displayName: `I${id}` }) as unknown as Account;
const row = (id: number, over: Partial<ThreadSummary> = {}) => ({ id, accountId: 1, lastDate: 1e9 - id, unread: false, starred: false, hasAttachments: false, categoryIds: [], fromEmail: `s${id}@x.com`, ...over }) as unknown as ThreadSummary;

const INBOX = { query: "", view: "inbox" as const, accountId: null, categoryId: null, reviewCategoryId: null, folder: null, gmailTab: null, reminders: false, followups: false, putAway: false, today: false, people: false, actionPreview: null, selectedId: null, checked: new Set<number>(), scope: null };
const layout = { list: true };
pillLayout.list = () => layout.list;
const lastList = () => calls.filter((c) => c.method === "threads.list").at(-1)?.params;

beforeEach(() => {
  calls.length = 0;
  layout.list = true;
  usePins.setState({ ids: new Set(), loaded: true });
  useReminders.setState({ byThread: new Map(), due: 0, loaded: true });
  answer = async (_p, method) => (method === "threads.list" ? { items: [row(1), row(2)], nextCursor: null } : method === "threads.scopeCount" ? { count: 2, capped: false } : {});
  setApp({ ...INBOX, ready: true, accounts: [gmail(1), imap(2)], inboxPill: "main", spaces: [], spaceId: null });
});

describe("where a pill applies", () => {
  it("only on List's plain Inbox: not Split, a category, a folder, a search, an own list or an action preview", () => {
    expect(listPill(getApp())).toBe("main");
    layout.list = false;
    expect(listPill(getApp())).toBeNull();
    layout.list = true;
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
    layout.list = false;
    expect(listPlace({ ...getApp(), inboxPill: "newsletters" }).inboxPart).toBeUndefined();
  });
});

describe("the list each pill asks for", () => {
  it("Important, Newsletters, Promotions across accounts, Everything; select-all's scope the same; Split's Inbox as before", async () => {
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
    // each pill is its own list (its own place), and List's Important is never Split's plain Inbox
    const keys = new Set<string>();
    for (const p of ["main", "newsletters", "promotions", "all"] as const) {
      setApp({ inboxPill: p });
      keys.add(listKey());
    }
    layout.list = false;
    keys.add(listKey());
    expect(keys.size).toBe(5);
    expect(currentScope()).not.toHaveProperty("part");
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

describe("the layout switched (Codex's critique, 8)", () => {
  it("Split → List reloads as Important, the cursor kept, checks and select-all ended", async () => {
    layout.list = false;
    await reloadList();
    expect(lastList()!.part).toBeUndefined();
    setApp({ selectedId: 2, checked: new Set([1]), scope: { scope: currentScope()!, count: 2 } as never });
    layout.list = true;
    layoutChanged();
    await vi.waitFor(() => expect(lastList()).toMatchObject({ part: "main" }));
    expect(getApp()).toMatchObject({ selectedId: 2, checked: new Set(), scope: null });
    // nothing changed: nothing asked
    calls.length = 0;
    layoutChanged();
    expect(calls).toEqual([]);
  });
  it("a cursor the new list doesn't hold (a newsletter's, under Important) moves onto it, never acted on unseen (Codex's review, 2)", async () => {
    layout.list = false;
    answer = async (_p, method) => (method === "threads.list" ? { items: [row(1), row(2), row(3)], nextCursor: null } : {});
    await reloadList();
    setApp({ selectedId: 3 });
    answer = async (_p, method) => (method === "threads.list" ? { items: [row(1), row(2)], nextCursor: null } : {});
    layout.list = true;
    layoutChanged();
    await vi.waitFor(() => expect(getApp().selectedId).toBe(1));
  });
});

describe("Move to Inbox in a pill (Codex's critique, 3)", () => {
  it("takes only the rows in a tab their account keeps apart", async () => {
    answer = async (_p, method) => (method === "threads.list" ? { items: [row(1, { tab: 1 }), row(2), row(3, { accountId: 2, tab: 1 })], nextCursor: null } : {});
    setApp({ inboxPill: "all" });
    await reloadList();
    expect(fitting("moveToInbox", [1, 2, 3])).toEqual([1]);
    expect(fitting("archive", [1, 2, 3])).toEqual([1, 2, 3]);
    layout.list = false;
    expect(fitting("moveToInbox", [1, 2, 3])).toEqual([1, 2, 3]);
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
    setApp({ scope: { key: listKey(), scope: currentScope()!, label: "Everything", count: 2 } as never });
    await act("moveToInbox");
    expect(calls.some((c) => c.method === "threads.actScope")).toBe(false);
  });
});

describe("a pill's select-all and Not a newsletter", () => {
  it("a select-all is named by its pill, never the Inbox (Codex's review, 10)", async () => {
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
    // Everything chosen before the answer: its rows stay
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
