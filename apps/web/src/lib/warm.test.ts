// @vitest-environment jsdom
import type { ThreadDetail } from "@terno/core";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

// the real cache (state/threads) under the scheduler; only the backend and the layout are stood in for
const calls: number[] = [];
const pending: { id: number; resolve: (d: ThreadDetail) => void }[] = [];
vi.mock("~/rpc/connection", () => ({
  client: {
    connectionVersion: 0,
    call: (_method: string, { threadId }: { threadId: number }) => {
      calls.push(threadId);
      return new Promise<ThreadDetail>((resolve) => pending.push({ id: threadId, resolve }));
    },
  },
}));
vi.stubGlobal("matchMedia", (media: string) => ({ media, matches: false, addEventListener() {}, removeEventListener() {} }));
const layout = vi.hoisted(() => ({ list: false, reader: true, covered: false }));
vi.mock("./page", () => ({ listLayout: () => layout.list, readerShown: () => layout.reader, listCovered: () => layout.covered }));

const { setApp } = await import("~/state/app");
const { useDrawnAhead } = await import("~/state/drawn-ahead");
const { useAppearance } = await import("~/lib/appearance");
const { useHeldSends } = await import("./held-sends");
const { invalidateThreadConnection, invalidateThreads, useThreads } = await import("~/state/threads");
const { INTENT_MS } = await import("./intent");
const { resetWarmForTests, warmAfter, warmNext, warmNothing, warmOnScreen, warmPointer } = await import("./warm");

const detail = (id: number) => ({ thread: { id, starred: false, unread: false, categoryIds: [] }, messages: [] }) as unknown as ThreadDetail;
async function answer(id: number): Promise<void> {
  pending.splice(pending.findIndex((p) => p.id === id), 1)[0]!.resolve(detail(id));
  await vi.advanceTimersByTimeAsync(0);
}
let visibility: DocumentVisibilityState = "visible";

beforeEach(() => {
  vi.useFakeTimers();
  calls.length = 0;
  pending.length = 0;
  Object.assign(layout, { list: false, reader: true, covered: false });
  visibility = "visible";
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
  setApp({ selectedId: null });
  // nothing cached, nothing on its way from an earlier test
  invalidateThreadConnection();
  resetWarmForTests();
});
afterEach(() => {
  resetWarmForTests();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("the rows on screen are warmed once the list rests, two at a time, the next starting as one lands", async () => {
  warmOnScreen([1, 2, 3, 4]);
  await vi.advanceTimersByTimeAsync(140);
  expect(calls).toEqual([]);
  await vi.advanceTimersByTimeAsync(10);
  expect(calls).toEqual([1, 2]);
  await answer(1);
  expect(calls).toEqual([1, 2, 3]);
  await answer(2);
  await answer(3);
  await answer(4);
  expect(calls).toEqual([1, 2, 3, 4]);
  // reported again (the list re-rendered): all cached, nothing asked
  warmOnScreen([1, 2, 3, 4]);
  await vi.advanceTimersByTimeAsync(200);
  expect(calls).toEqual([1, 2, 3, 4]);
});

it("while the list scrolls nothing starts, even on the same rows; a fling warms only where it rests", async () => {
  warmOnScreen([1, 2], true);
  await vi.advanceTimersByTimeAsync(1000);
  expect(calls).toEqual([]);
  for (const rows of [[3, 4], [5, 6], [7, 8]]) {
    warmOnScreen(rows);
    await vi.advanceTimersByTimeAsync(50);
  }
  await vi.advanceTimersByTimeAsync(150);
  expect(calls).toEqual([7, 8]);
  // a scroll starts with work under way: what's queued waits, nothing more starts until it rests
  await answer(7);
  warmOnScreen([9, 10, 11], true);
  await answer(8);
  expect(calls).toEqual([7, 8]);
  warmOnScreen([9, 10, 11]);
  await vi.advanceTimersByTimeAsync(150);
  expect(calls).toEqual([7, 8, 9, 10]);
});

it("skips the digest's row, the open one, cached ones and ones on their way; rows that left the screen never start", async () => {
  setApp({ selectedId: 2 });
  warmOnScreen([0, 1, 2, 3, 4, 5]);
  await vi.advanceTimersByTimeAsync(150);
  // from the open row outward
  expect(calls).toEqual([1, 3]);
  warmOnScreen([1, 3, 6]);
  await vi.advanceTimersByTimeAsync(150);
  await answer(1);
  await answer(3);
  // 4 and 5 left the screen before they started
  expect(calls).toEqual([1, 3, 6]);
});

it("at most 48 rows a screen, the nearest to the open row first", async () => {
  const rows = Array.from({ length: 80 }, (_, i) => i + 1);
  setApp({ selectedId: 70 });
  warmOnScreen(rows);
  await vi.advanceTimersByTimeAsync(150);
  const asked = new Set<number>();
  while (pending.length) {
    const id = pending[0]!.id;
    asked.add(id);
    await answer(id);
  }
  expect(asked.size).toBe(48);
  expect([...asked].slice(0, 4)).toEqual([69, 71, 68, 72]);
  expect(asked.has(80)).toBe(true);
  expect(asked.has(1)).toBe(false);
});

it("the keyboard's next go first, without waiting, and replace the last ones", async () => {
  warmOnScreen([1, 2, 3]);
  warmNext([10, 11, 12]);
  expect(calls).toEqual([10, 11]);
  warmNext([20]);
  await answer(10);
  expect(calls).toEqual([10, 11, 20]);
  await vi.advanceTimersByTimeAsync(150);
  await answer(11);
  expect(calls).toEqual([10, 11, 20, 1]);
});

it("R12: List's list page warms nothing; under a conversation's page in List only the keyboard's next are", async () => {
  layout.reader = false;
  layout.list = true;
  warmOnScreen([1, 2]);
  warmNext([3]);
  await vi.advanceTimersByTimeAsync(500);
  expect(calls).toEqual([]);
  layout.reader = true;
  warmOnScreen([1, 2]);
  warmNext([3]);
  await vi.advanceTimersByTimeAsync(500);
  expect(calls).toEqual([3]);
});

it("a hidden window warms nothing and waits on one listener, which goes when it shows or when nothing is left", async () => {
  const add = vi.spyOn(document, "addEventListener");
  const remove = vi.spyOn(document, "removeEventListener");
  visibility = "hidden";
  warmOnScreen([1, 2]);
  await vi.advanceTimersByTimeAsync(150);
  expect(calls).toEqual([]);
  expect(add.mock.calls.filter(([type]) => type === "visibilitychange")).toHaveLength(1);
  visibility = "visible";
  document.dispatchEvent(new Event("visibilitychange"));
  expect(calls).toEqual([1, 2]);
  expect(remove.mock.calls.filter(([type]) => type === "visibilitychange")).toHaveLength(1);
  // hidden again with work waiting, then the list goes: the listener goes with it
  visibility = "hidden";
  warmNext([5]);
  expect(add.mock.calls.filter(([type]) => type === "visibilitychange")).toHaveLength(2);
  warmNothing();
  expect(remove.mock.calls.filter(([type]) => type === "visibilitychange")).toHaveLength(2);
});

it("a conversation that changed while it was warming is fetched again when the screen is next reported", async () => {
  warmOnScreen([1]);
  await vi.advanceTimersByTimeAsync(150);
  expect(calls).toEqual([1]);
  // a backend change lands before the answer: that answer can't pass for current
  invalidateThreads([1]);
  await answer(1);
  warmOnScreen([1]);
  await vi.advanceTimersByTimeAsync(150);
  expect(calls).toEqual([1, 1]);
  await answer(1);
  expect(useThreads.getState().details.has(1)).toBe(true);
  warmOnScreen([1]);
  await vi.advanceTimersByTimeAsync(150);
  expect(calls).toEqual([1, 1]);
});

// plan 472: the pointer's row, and Split's successor
const listPage = () => Object.assign(layout, { list: true, reader: false, covered: false });

it("a row the pointer rests on is warmed after INTENT_MS; a sweep warms none, and the same row again doesn't restart the wait", async () => {
  warmPointer(1);
  await vi.advanceTimersByTimeAsync(INTENT_MS / 2);
  warmPointer(2);
  await vi.advanceTimersByTimeAsync(INTENT_MS / 2);
  warmPointer(null);
  warmPointer(3);
  await vi.advanceTimersByTimeAsync(INTENT_MS - 1);
  expect(calls).toEqual([]);
  await vi.advanceTimersByTimeAsync(1);
  expect(calls).toEqual([3]);
  warmPointer(4);
  await vi.advanceTimersByTimeAsync(INTENT_MS - 40);
  warmPointer(4);
  await vi.advanceTimersByTimeAsync(40);
  expect(calls).toEqual([3, 4]);
});

it("a press warms at once, its row's wait promoted, never twice", async () => {
  warmPointer(5);
  warmPointer(5, true);
  expect(calls).toEqual([5]);
  await vi.advanceTimersByTimeAsync(INTENT_MS * 2);
  expect(calls).toEqual([5]);
});

it("the pointer's row goes first, then the keyboard's next, then the successor, then the screen", async () => {
  warmOnScreen([40, 41]);
  await vi.advanceTimersByTimeAsync(150);
  expect(calls).toEqual([40, 41]);
  warmNext([10]);
  warmAfter(30);
  warmOnScreen([40, 41, 42, 20]);
  await vi.advanceTimersByTimeAsync(150);
  warmPointer(20, true);
  await answer(40);
  expect(calls.slice(2)).toEqual([20]);
  await answer(41);
  await answer(20);
  expect(calls.slice(2)).toEqual([20, 10, 30]);
  await answer(10);
  expect(calls.slice(2)).toEqual([20, 10, 30, 42]);
});

it("on List's list page (R12's one exception) the pointer's row warms, the cursor's too; the screen, the successor and the keyboard's next don't, not even later", async () => {
  listPage();
  setApp({ selectedId: 7 });
  warmOnScreen([6, 7, 8, 9]);
  warmAfter(9);
  warmNext([8]);
  warmPointer(7, true);
  await vi.advanceTimersByTimeAsync(500);
  expect(calls).toEqual([7]);
  // the click opens it: its page is up when the read lands, and the keyboard's next from the list page weren't kept
  // to start then (Codex critique #8, review #6)
  Object.assign(layout, { reader: true, covered: true });
  await answer(7);
  await vi.advanceTimersByTimeAsync(500);
  expect(calls).toEqual([7]);
});

it("under a page that covers the list nothing is aimed at, not even once it's gone; a scroll or rows moving under the pointer drop the aim", async () => {
  Object.assign(layout, { list: true, reader: true, covered: true });
  warmPointer(1, true);
  warmPointer(2);
  await vi.advanceTimersByTimeAsync(INTENT_MS);
  layout.covered = false;
  warmNext([]);
  await vi.advanceTimersByTimeAsync(500);
  expect(calls).toEqual([]);
  Object.assign(layout, { list: false, reader: true, covered: false });
  warmOnScreen([3, 4]);
  warmPointer(3);
  warmOnScreen([3, 4], true);
  await vi.advanceTimersByTimeAsync(INTENT_MS);
  expect(calls).toEqual([]);
  warmOnScreen([3, 4]);
  warmPointer(4);
  warmOnScreen([5, 6]);
  await vi.advanceTimersByTimeAsync(INTENT_MS);
  expect(calls).toEqual([]);
});

it("the open conversation and cached ones aren't aimed at; nothing left waiting once the list goes", async () => {
  setApp({ selectedId: 5 });
  warmPointer(5, true);
  expect(calls).toEqual([]);
  warmPointer(6, true);
  await answer(6);
  warmPointer(6, true);
  expect(calls).toEqual([6]);
  // both slots busy: the aim and the successor wait, then the list goes
  warmNext([20, 21]);
  warmPointer(8);
  warmAfter(9);
  warmNothing();
  await answer(20);
  await answer(21);
  await vi.advanceTimersByTimeAsync(500);
  expect(calls).toEqual([6, 20, 21]);
});

it("an aim waiting while a page covers the list, both slots busy, isn't kept for when the list shows again", async () => {
  warmNext([20, 21]);
  warmPointer(8);
  layout.covered = true;
  await vi.advanceTimersByTimeAsync(INTENT_MS);
  layout.covered = false;
  await answer(20);
  await answer(21);
  await vi.advanceTimersByTimeAsync(500);
  expect(calls).toEqual([20, 21]);
});

it("a row that moved under the pointer (new mail above it) isn't the aim any more, though still on screen", async () => {
  warmOnScreen([5, 6, 7, 8]);
  warmPointer(7);
  warmOnScreen([4, 5, 6, 7]);
  await vi.advanceTimersByTimeAsync(INTENT_MS);
  expect(calls).toEqual([]);
  // the same rows again (a re-render) keep it
  warmPointer(6);
  warmOnScreen([4, 5, 6, 7]);
  await vi.advanceTimersByTimeAsync(INTENT_MS);
  expect(calls).toEqual([6]);
});

// plan 580: List's page of the conversation about to be opened, drawn unseen
const drawnId = () => useDrawnAhead.getState().id;

it("plan 580: on List's list page a row rested on or pressed is drawn ahead once it's read; in Split, or under a page, nothing is", async () => {
  listPage();
  warmOnScreen([6, 7, 8]);
  warmPointer(7);
  await vi.advanceTimersByTimeAsync(INTENT_MS);
  expect(drawnId()).toBeNull();
  await answer(7);
  expect(drawnId()).toBe(7);
  // the next aim takes its place only once read; one already read is drawn on the press
  warmPointer(8, true);
  expect(drawnId()).toBe(7);
  await answer(8);
  expect(drawnId()).toBe(8);
  warmPointer(7, true);
  await vi.advanceTimersByTimeAsync(0);
  expect(drawnId()).toBe(7);
  warmPointer(null);
  expect(drawnId()).toBeNull();
  // the click came before the read: its page is up, and draws itself
  warmPointer(6, true);
  layout.covered = true;
  await answer(6);
  expect(drawnId()).toBeNull();
  Object.assign(layout, { list: false, reader: true, covered: false });
  warmPointer(7, true);
  await vi.advanceTimersByTimeAsync(0);
  expect(drawnId()).toBeNull();
});

it("plan 580: a read that lands after its row moved, left or gave way to another draws nothing; a scroll keeps the drawn page while its row is there", async () => {
  listPage();
  warmOnScreen([6, 7, 8]);
  warmPointer(7, true);
  // new mail above it, the read still on its way
  warmOnScreen([5, 6, 7, 8]);
  await answer(7);
  expect(drawnId()).toBeNull();
  // A, then B: A's answer coming last changes nothing
  warmPointer(6, true);
  warmPointer(8, true);
  await answer(8);
  expect(drawnId()).toBe(8);
  await answer(6);
  expect(drawnId()).toBe(8);
  warmOnScreen([5, 6, 7, 8], true);
  expect(drawnId()).toBe(8);
  warmOnScreen([6, 7, 8]);
  expect(drawnId()).toBe(8);
  warmOnScreen([9, 10]);
  expect(drawnId()).toBeNull();
  warmPointer(9, true);
  await answer(9);
  expect(drawnId()).toBe(9);
  warmNothing();
  expect(drawnId()).toBeNull();
});

it("plan 580: what's drawn is let go the moment its conversation, the settings, a dialog or the layout changes, and once a page opens", async () => {
  listPage();
  const draw = async () => {
    warmOnScreen([7]);
    warmPointer(7, true);
    if (pending.some((p) => p.id === 7)) await answer(7);
    await vi.advanceTimersByTimeAsync(0);
    expect(drawnId()).toBe(7);
  };
  await draw();
  setApp({ selectedId: 7, readerOpen: true });
  expect(drawnId()).toBeNull();
  setApp({ readerOpen: false, selectedId: null });
  await draw();
  invalidateThreads([7]);
  expect(drawnId()).toBeNull();
  await draw();
  setApp({ settings: { remoteImages: "ask" } as never });
  expect(drawnId()).toBeNull();
  await draw();
  setApp({ dialog: "shortcuts" });
  expect(drawnId()).toBeNull();
  setApp({ dialog: null });
  await draw();
  useAppearance.setState({ layout: "list" });
  useAppearance.setState({ layout: "split" });
  expect(drawnId()).toBeNull();
});

it("plan 580 (Codex review #1, #4): the pressed row is the selected one, whose detail is kept through a change: it's let go all the same, and one changed while it was read isn't drawn; nor under Calendar or a dialog", async () => {
  listPage();
  const press = (id: number) => {
    setApp({ selectedId: id });
    warmOnScreen([id]);
    warmPointer(id, true);
  };
  press(7);
  await answer(7);
  expect(drawnId()).toBe(7);
  invalidateThreads([7]);
  expect(useThreads.getState().details.has(7)).toBe(true);
  expect(drawnId()).toBeNull();
  // changed while the read was on its way: what it brings is already old
  press(8);
  invalidateThreads([8]);
  await answer(8);
  expect(useThreads.getState().details.has(8)).toBe(true);
  expect(drawnId()).toBeNull();
  press(9);
  setApp({ surface: "calendar", settings: { calendarEnabled: true } as never });
  await answer(9);
  expect(drawnId()).toBeNull();
  setApp({ surface: "mail" });
  press(10);
  setApp({ dialog: "shortcuts" });
  await answer(10);
  expect(drawnId()).toBeNull();
  setApp({ dialog: null, selectedId: null, settings: null });
});

it("plan 580: a conversation that opens on many frames or a very long mail isn't drawn before it's asked for", async () => {
  listPage();
  const html = (n: number, isRead: boolean, size = 100) => Array.from({ length: n }, () => ({ isRead, bodyHtml: "x".repeat(size) }));
  const open = async (id: number, messages: object[]) => {
    warmOnScreen([id]);
    warmPointer(id, true);
    pending.splice(pending.findIndex((p) => p.id === id), 1)[0]!.resolve({ ...detail(id), messages } as unknown as ThreadDetail);
    await vi.advanceTimersByTimeAsync(0);
    return drawnId();
  };
  // read ones are folded: only the last has a frame
  expect(await open(31, html(9, true))).toBe(31);
  expect(await open(32, html(3, false))).toBe(32);
  expect(await open(33, html(4, false))).toBeNull();
  expect(await open(34, html(1, true, 300_001))).toBeNull();
  // folded mail costs nothing, but the one a reply answers is read whole when its HTML is all there is (Codex review #5)
  const reply = { isRead: true, bodyHtml: null, bodyText: "Yes" };
  const long = { isRead: true, bodyHtml: "x".repeat(300_001) };
  expect(await open(35, [{ ...long, bodyText: "Hi" }, reply])).toBe(35);
  expect(await open(36, [{ ...long, bodyText: null }, reply])).toBeNull();
  // a reply just sent from it draws a frame of its own (Codex review #6)
  useHeldSends.setState({ holds: [{ threadId: 37 }] as never });
  expect(await open(37, html(1, true))).toBeNull();
  useHeldSends.setState({ holds: [] });
  expect(await open(38, html(1, true))).toBe(38);
  useHeldSends.setState({ holds: [{ threadId: 38 }] as never });
  expect(drawnId()).toBeNull();
  useHeldSends.setState({ holds: [] });
  // a folded mail's HTML is read when it has files; and plain text may be all links (Codex re-check)
  expect(await open(39, [{ ...long, bodyText: "Hi", attachments: [{}] }, reply])).toBeNull();
  expect(await open(40, [{ ...reply, bodyText: "x".repeat(75_001) }])).toBeNull();
});
