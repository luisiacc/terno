// @vitest-environment jsdom
/** Plan 581: a gesture's way to another list brings the list with it; what it holds is never old, and never outlives its use. */
import type { Account, Category, ThreadDetail, ThreadSummary } from "@terno/core";
import type { EventName } from "@terno/core/rpc";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.stubGlobal("matchMedia", (media: string) => ({ media, matches: false, addEventListener() {}, removeEventListener() {} }));
type Params = { categoryId?: number; view?: string; limit?: number; threadId?: number; part?: string };
const calls: { method: string; params: Params; answer: (r: unknown) => void; fail: (e: Error) => void }[] = [];
const news = new Set<(e: EventName, payload?: unknown) => void>();
const client = vi.hoisted(() => ({ connectionVersion: 0 }));
vi.mock("~/rpc/connection", () => ({
  client: Object.assign(client, {
    call: (method: string, params: Params) => new Promise((answer, fail) => calls.push({ method, params, answer, fail })),
    onAnyEvent: (l: (e: EventName, payload?: unknown) => void) => (news.add(l), () => news.delete(l)),
    on: () => () => {},
  }),
}));

const { getApp, navigate, setApp, setCategories, useApp } = await import("~/state/app");
const { loadMore, patchRows, refreshPolicy, useList, listKey, listAnchor, seedPosition } = await import("~/state/list");
const { useDrag } = await import("~/state/drag");
const { useReminders } = await import("~/lib/reminders");
const { useThreads } = await import("~/state/threads");
const { choosePill, pillWrites } = await import("~/state/inbox-pills");
const { barePosition } = await import("~/state/list");
const { INTENT_MS } = await import("./intent");
const { aimAt, go, goingPolicy, landAhead, settleGoing, stillGoing, stopGoing, visit, wayTo, WAIT_MS } = await import("./going");

const row = (id: number) => ({ id, lastDate: 1e9 - id, unread: false, starred: false, categoryIds: [], accountId: 1 }) as unknown as ThreadSummary;
const page = (...ids: number[]) => ({ items: ids.map(row), nextCursor: null });
const detail = (id: number) => ({ thread: { id, starred: false, unread: false, categoryIds: [] }, messages: [] }) as unknown as ThreadDetail;
const tick = () => vi.advanceTimersByTimeAsync(0);
const lists = () => calls.filter((c) => c.method === "threads.list");
/** answers whatever waits: a category's list is [10n, 10n+1], the Inbox's [1, 2] */
async function answerAll(): Promise<void> {
  for (let round = 0; round < 4; round++) {
    for (const c of calls.splice(0)) c.answer(c.method === "threads.get" ? detail(c.params.threadId!) : c.method === "threads.list" ? (c.params.categoryId ? page(c.params.categoryId * 10, c.params.categoryId * 10 + 1) : page(1, 2)) : { items: [], reminders: [], count: 0 });
    await tick();
  }
}
const ids = () => useList.getState().items.map((t) => t.id);
/** every state the list went through: how many rows, and whose */
const watchRows = () => {
  const seen: number[] = [];
  const off = useList.subscribe((s) => seen.push(s.items.length));
  return () => (off(), seen);
};
const cat = (id: number) => ({ id, name: `c${id}`, color: "blue", showInInbox: true }) as unknown as Category;

beforeEach(async () => {
  vi.useFakeTimers();
  client.connectionVersion = 0;
  goingPolicy.waits = true;
  refreshPolicy.cursor = () => false;
  setApp({ ready: true, accounts: [{ id: 1, email: "a@b.c", kind: "imap" } as unknown as Account], categories: [cat(1), cat(2), cat(3)], view: "inbox", categoryId: null, accountId: null, reminders: false, today: false, query: "", selectedId: null, checked: new Set(), inboxPill: "main", dialog: null, reviewCategoryId: null, listFilters: new Map() });
  navigate({ view: "sent" });
  navigate({ view: "inbox" });
  await tick();
  await answerAll();
  useThreads.setState({ details: new Map() });
  expect(ids()).toEqual([1, 2]);
});
afterEach(() => {
  settleGoing();
  aimAt(null);
  goingPolicy.waits = false;
  useDrag.setState({ phase: "idle" });
  vi.useRealTimers();
});

it("aimed at, a place's list is asked for once the pointer rests; a sweep asks for nothing, and the click has it at once", async () => {
  aimAt(wayTo({ categoryId: 1, accountId: null }));
  await vi.advanceTimersByTimeAsync(INTENT_MS - 1);
  aimAt(null);
  aimAt(wayTo({ categoryId: 2, accountId: null }));
  await vi.advanceTimersByTimeAsync(INTENT_MS);
  expect(lists().map((c) => c.params.categoryId)).toEqual([2]);
  await answerAll();
  // nothing of it shows, and nothing is open there yet
  expect([ids(), getApp().categoryId]).toEqual([[1, 2], null]);
  // Split: the conversation it opens is read too
  expect(useThreads.getState().details.has(20)).toBe(true);
  const seen = watchRows();
  visit({ categoryId: 2, accountId: null });
  // the same task: the place, its rows, what's open, with no empty list on the way and nothing asked again
  expect([getApp().categoryId, ids(), getApp().selectedId, useList.getState().loading]).toEqual([2, [20, 21], 20, false]);
  expect(seen()).toEqual([2]);
  expect(calls).toEqual([]);
  expect(news.size).toBe(0);
});

it("a press asks at once; leaving lets go of what came", async () => {
  aimAt(wayTo({ categoryId: 1, accountId: null }), true);
  expect(lists()).toHaveLength(1);
  await answerAll();
  aimAt(null);
  expect(news.size).toBe(0);
  visit({ categoryId: 1, accountId: null });
  expect(lists()).toHaveLength(1);
});

it("in List the cursor opens nothing: no conversation is read ahead", async () => {
  refreshPolicy.cursor = () => true;
  aimAt(wayTo({ categoryId: 1, accountId: null }), true);
  await answerAll();
  expect(useThreads.getState().details.size).toBe(0);
});

it("only what merely reads is asked for ahead: What matters, Reminders and an Inbox with one due wait for the click", async () => {
  aimAt(wayTo({ today: true }), true);
  aimAt(wayTo({ reminders: true }), true);
  aimAt(wayTo({ followups: true }), true);
  aimAt(wayTo({ putAway: true }), true);
  expect(calls).toEqual([]);
  navigate({ categoryId: 1, accountId: null });
  await tick();
  await answerAll();
  const before = useReminders.getState();
  useReminders.setState({ due: 1 });
  aimAt(wayTo({ view: "inbox", accountId: null }), true);
  expect(calls).toEqual([]);
  useReminders.setState(before, true);
  // where you are is nowhere to go, and a drag aims at no list
  aimAt(wayTo({ categoryId: 1, accountId: null }), true);
  useDrag.setState({ phase: "dragging" } as never);
  aimAt(wayTo({ categoryId: 2, accountId: null }), true);
  expect(calls).toEqual([]);
});

it("with nothing in hand the old place stays whole until the list comes, then changes with it", async () => {
  const seen = watchRows();
  visit({ categoryId: 1, accountId: null });
  expect([getApp().categoryId, ids(), getApp().selectedId]).toEqual([null, [1, 2], 1]);
  await vi.advanceTimersByTimeAsync(30);
  expect(getApp().categoryId).toBeNull();
  await answerAll();
  expect([getApp().categoryId, ids(), getApp().selectedId]).toEqual([1, [10, 11], 10]);
  expect(seen()).toEqual([2]);
});

it(`past ${WAIT_MS} ms it goes with nothing, as it always did, and the list follows`, async () => {
  visit({ categoryId: 1, accountId: null });
  await vi.advanceTimersByTimeAsync(WAIT_MS);
  expect([getApp().categoryId, ids(), useList.getState().loading]).toEqual([1, [], true]);
  await answerAll();
  expect(ids()).toEqual([10, 11]);
});

it("a failed read goes too, and the list says what failed itself", async () => {
  visit({ categoryId: 1, accountId: null });
  calls.splice(0).forEach((c) => c.fail(new Error("no")));
  await tick();
  expect(getApp().categoryId).toBe(1);
  calls.splice(0).forEach((c) => c.fail(new Error("no")));
  await tick();
  expect(useList.getState()).toMatchObject({ error: "no", loading: false });
});

it("a key, a press on the mail or a command goes first: none acts on the list being left", () => {
  const act = vi.fn();
  const onKey = () => act(getApp().categoryId, getApp().selectedId);
  document.addEventListener("keydown", onKey);
  visit({ categoryId: 1, accountId: null });
  document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "e", bubbles: true }));
  document.removeEventListener("keydown", onKey);
  expect(act).toHaveBeenCalledWith(1, null);
  visit({ categoryId: 2, accountId: null });
  document.body.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
  expect(getApp().categoryId).toBe(2);
  visit({ categoryId: 3, accountId: null });
  settleGoing();
  expect(getApp().categoryId).toBe(3);
  // dictated into the search field: no key
  visit({ categoryId: 1, accountId: null });
  document.body.dispatchEvent(new InputEvent("beforeinput", { bubbles: true }));
  expect(getApp().categoryId).toBe(1);
});

it("another place picked meanwhile takes over: a press on it doesn't go to the first", async () => {
  const other = document.body.appendChild(document.createElement("button"));
  other.dataset.goes = "";
  const been: (number | null)[] = [];
  const off = useApp.subscribe((s, p) => void (s.categoryId !== p.categoryId && been.push(s.categoryId)));
  visit({ categoryId: 1, accountId: null });
  other.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
  // (held down past the first one's answer and its cap: no Back step to a place nobody chose)
  await answerAll();
  await vi.advanceTimersByTimeAsync(WAIT_MS);
  expect(been).toEqual([]);
  visit({ categoryId: 2, accountId: null });
  await answerAll();
  await vi.advanceTimersByTimeAsync(WAIT_MS * 2);
  off();
  other.remove();
  expect(been).toEqual([2]);
  expect(ids()).toEqual([20, 21]);
});

const changed = (...threadIds: number[]) => [...news].forEach((l) => l("changed", { threadIds, views: true }));

it("news of a row lets go of what's held: the click asks again rather than open mail that has gone", async () => {
  aimAt(wayTo({ categoryId: 1, accountId: null }), true);
  await answerAll();
  // (progress and icons change no list)
  news.forEach((l) => l("syncProgress"));
  news.forEach((l) => l("todayChanged", {}));
  expect(news.size).toBe(1);
  changed(5, 11);
  expect(news.size).toBe(0);
  visit({ categoryId: 1, accountId: null });
  expect(getApp().categoryId).toBeNull();
  // and again while it waits
  const [first] = calls.splice(0);
  changed(99);
  first!.answer(page(99));
  await tick();
  expect(getApp().categoryId).toBeNull();
  await answerAll();
  expect([getApp().categoryId, ids()]).toEqual([1, [10, 11]]);
});

it("news of other mail keeps it (opening a mail marks it read as the pointer leaves for another place): shown, then read again", async () => {
  visit({ categoryId: 1, accountId: null });
  changed(2);
  await answerAll();
  expect([getApp().categoryId, ids()]).toEqual([1, [10, 11]]);
  aimAt(wayTo({ categoryId: 2, accountId: null }), true);
  await answerAll();
  changed(7);
  visit({ categoryId: 2, accountId: null });
  expect([ids(), getApp().selectedId, lists().length]).toEqual([[20, 21], 20, 1]);
  calls.splice(0)[0]!.answer(page(7, 20, 21));
  await tick();
  expect([ids(), getApp().selectedId]).toEqual([[7, 20, 21], 20]);
});

it("the user's own edit, a reconnection or another account list ages it", async () => {
  const hold = async () => {
    aimAt(null);
    aimAt(wayTo({ categoryId: 1, accountId: null }), true);
    await answerAll();
  };
  await hold();
  patchRows([2], () => null);
  landAhead(() => navigate({ categoryId: 1, accountId: null }));
  expect([ids(), lists()]).toMatchObject([[], [{}]]);
  await answerAll();
  navigate({ view: "inbox", accountId: null });
  await answerAll();
  await hold();
  client.connectionVersion++;
  landAhead(() => navigate({ categoryId: 1, accountId: null }));
  expect(ids()).toEqual([]);
  await answerAll();
  navigate({ view: "inbox", accountId: null });
  await answerAll();
  await hold();
  setApp({ accounts: [...getApp().accounts] });
  expect(news.size).toBe(0);
});

it("a category deleted while its list was on its way is not gone to", async () => {
  visit({ categoryId: 1, accountId: null });
  setCategories([cat(2)]);
  await answerAll();
  await vi.advanceTimersByTimeAsync(WAIT_MS);
  expect([getApp().categoryId, getApp().view, ids()]).toEqual([null, "inbox", [1, 2]]);
});

it("the app going somewhere by itself meanwhile wins", async () => {
  visit({ categoryId: 1, accountId: null });
  navigate({ categoryId: 2, accountId: null }, "auto");
  await answerAll();
  await vi.advanceTimersByTimeAsync(WAIT_MS);
  expect([getApp().categoryId, ids()]).toEqual([2, [20, 21]]);
});

it("it opens where the visit was left, its scroll with it; an answer without those rows isn't used", async () => {
  const scrolled: unknown[] = [];
  listAnchor.scrollTo = (at) => scrolled.push(at);
  const key = JSON.stringify(["inbox", null, 1, null, null, ""]);
  const at = { selectedId: 11, at: 1, scroll: { id: 11, into: 0.5 }, rows: 2 };
  const way = { ...wayTo({ categoryId: 1, accountId: null }), left: () => at };
  go(way, () => landAhead(() => (seedPosition(key, at), navigate({ categoryId: 1, accountId: null }))), { lands: false });
  await answerAll();
  expect([getApp().selectedId, ids(), scrolled]).toEqual([11, [10, 11], [at.scroll]]);
  // left deeper than what came: the list reads on, as it always did
  seedPosition(JSON.stringify(["inbox", null, 2, null, null, ""]), { selectedId: 900, at: 899, scroll: null, rows: 900 });
  aimAt(wayTo({ categoryId: 2, accountId: null }), true);
  expect(lists()[0]!.params.limit).toBe(500);
  calls.splice(0)[0]!.answer({ ...page(20, 21), nextCursor: { lastDate: 1, id: 21 } });
  await tick();
  calls.length = 0;
  visit({ categoryId: 2, accountId: null });
  // (the conversation it would open is still on its way)
  await vi.advanceTimersByTimeAsync(WAIT_MS);
  expect([getApp().categoryId, lists().length]).toEqual([2, 1]);
  listAnchor.scrollTo = undefined;
});

it("a pill's list comes with it, and opens nothing in Split", async () => {
  go({ writes: (s) => pillWrites(s, "newsletters"), left: barePosition }, () => choosePill("newsletters"));
  expect(getApp().inboxPill).toBe("main");
  expect(lists()[0]!.params.part).toBe("newsletters");
  await answerAll();
  expect([getApp().inboxPill, getApp().selectedId, ids()]).toEqual(["newsletters", null, [1, 2]]);
  expect(useThreads.getState().details.size).toBe(0);
});

it("where you already are goes at once, and so does everything until boot says otherwise", () => {
  setApp({ readerOpen: true });
  visit({ view: "inbox", accountId: null });
  expect(getApp().readerOpen).toBe(false);
  goingPolicy.waits = false;
  visit({ categoryId: 1, accountId: null });
  expect([getApp().categoryId, listKey() === useList.getState().key]).toEqual([1, true]);
});

it("news with no names may be of any mail: what's held goes (a sender taken out of Newsletters in another window)", async () => {
  aimAt(wayTo({ categoryId: 1, accountId: null }), true);
  await answerAll();
  changed();
  expect(news.size).toBe(0);
  visit({ categoryId: 1, accountId: null });
  expect(getApp().categoryId).toBeNull();
});

it("a page still on its way for the list left never stops the next one's paging", async () => {
  useList.setState({ nextCursor: { lastDate: 1, id: 2 } });
  void loadMore();
  expect(useList.getState().loadingMore).toBe(true);
  // (never answered here)
  calls.length = 0;
  aimAt(wayTo({ categoryId: 1, accountId: null }), true);
  for (const c of calls.filter((x) => x.params.categoryId === 1)) c.answer({ ...page(10, 11), nextCursor: { lastDate: 1, id: 11 } });
  await tick();
  await answerAll();
  visit({ categoryId: 1, accountId: null });
  expect([ids(), useList.getState().loadingMore]).toEqual([[10, 11], false]);
  void loadMore();
  expect(lists().at(-1)!.params).toMatchObject({ categoryId: 1, cursor: { id: 11 } });
});

it("an answer that can't be used isn't refreshed either: the list reads on to where it was left", async () => {
  seedPosition(JSON.stringify(["inbox", null, 2, null, null, ""]), { selectedId: 900, at: 899, scroll: null, rows: 900 });
  aimAt(wayTo({ categoryId: 2, accountId: null }), true);
  calls.splice(0)[0]!.answer({ ...page(20, 21), nextCursor: { lastDate: 1, id: 21 } });
  await tick();
  changed(777);
  calls.length = 0;
  visit({ categoryId: 2, accountId: null });
  await vi.advanceTimersByTimeAsync(WAIT_MS);
  // (one read, its own: a refresh beside it would win, and know nothing of the place)
  expect([getApp().categoryId, lists().length]).toEqual([2, 1]);
});

it("Back to a Review keeps the row that visit had open out of the fold, not the last one's", async () => {
  const same = (id: number) => ({ ...row(id), subject: "Your receipt", fromEmail: "a@shop.test", prediction: null }) as unknown as ThreadSummary;
  const left = (id: number) => ({ selectedId: id, at: 0, scroll: null, rows: 3 });
  const to = { reviewCategoryId: 1, categoryId: null, accountId: null };
  const { projected } = await import("~/state/app");
  seedPosition(listKey(projected(wayTo(to).writes)), left(31));
  const { readArrival } = await import("~/state/list");
  const read = readArrival(projected(wayTo(to).writes), left(32));
  calls.splice(0).forEach((c) => c.answer({ items: [same(30), same(31), same(32)] }));
  const arrival = await read;
  expect(arrival.opens).toBe(32);
});

it("from one unread list to another: the read row left behind ages nothing, and the new list opens its own", async () => {
  await import("./unread");
  const { mailboxKey } = await import("./unread-filter");
  const { projected } = await import("~/state/app");
  const there = mailboxKey(projected(wayTo({ categoryId: 3, accountId: null }).writes));
  setApp({ listFilters: new Map([[mailboxKey(getApp()), "unread"], [there, "unread"]]) });
  await answerAll();
  const unread = (id: number) => ({ ...row(id), unread: true });
  useList.setState({ items: [row(1), unread(2)], index: new Map([[1, 0], [2, 1]]) });
  setApp({ selectedId: 1 });
  aimAt(wayTo({ categoryId: 3, accountId: null }), true);
  calls.splice(0).filter((c) => c.method === "threads.list").forEach((c) => c.answer({ items: [unread(30), unread(31)], nextCursor: null }));
  await tick();
  await answerAll();
  visit({ categoryId: 3, accountId: null });
  expect([getApp().selectedId, ids(), lists().length]).toEqual([30, [30, 31], 0]);
});

it("the browser's own Back over a wait: the visit is off, and nothing is held", async () => {
  visit({ categoryId: 1, accountId: null });
  expect(stillGoing()).toBe(true);
  stopGoing();
  await answerAll();
  await vi.advanceTimersByTimeAsync(WAIT_MS);
  expect([getApp().categoryId, stillGoing(), news.size]).toEqual([null, false, 0]);
});
