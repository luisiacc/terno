// @vitest-environment jsdom
import type { DatedRow, ThreadDetail } from "@terno/core";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
vi.hoisted(() => Object.assign(globalThis, { matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) }));
const listeners = vi.hoisted(() => new Map<string, () => void>());
vi.mock("~/rpc/connection", () => ({ client: { call: vi.fn(), on: vi.fn((name: string, fn: () => void) => (listeners.set(name, fn), () => listeners.delete(name))), connectionVersion: 1 } }));

const { client } = await import("~/rpc/connection");
const { useApp } = await import("~/state/app");
const { useToday, useFeedRow, useReaderChoice, useDoneHere } = await import("~/state/today");
const { default: ThreadItems, readerItemCount, useReaderItems } = await import("./thread-items");
type Model = ReturnType<typeof useReaderItems>;

/** Plan 210 (iteration 3, Codex revision 10): the reader model's reads, as the reader holds them. */
const NOW = Date.now();
const dated = (id: number, threadId: number, text: string, dueAt: number): DatedRow =>
  ({ id, threadId, messageId: 1, item: 0, kind: "respond", text, quote: "", senderKey: "s", dueDay: new Date(dueAt).toISOString().slice(0, 10), dueAt, timed: false, dated: true, actAt: NOW - 1, deferredUntil: null, arrivedAt: NOW - 1, state: "open", closedReason: null, closedAt: null, fromScan: false, revision: 1, model: null, provider: null, createdAt: NOW - 1 }) as DatedRow;
const detail = (id: number) => ({ thread: { id, inTrash: false, inSpam: false }, messages: [] }) as unknown as ThreadDetail;
const DAY = 86_400_000;

let seen: Model | null = null;
/** the hook alone, or (`card`) with its card drawn while shown, as `Thread` draws it */
let card = false;
function Probe({ id }: { id: number }) {
  seen = useReaderItems(detail(id));
  return card && seen.shown ? <ThreadItems detail={detail(id)} items={seen} /> : null;
}

let root: ReturnType<typeof createRoot> | null = null;
async function render(id: number) {
  if (!root) {
    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  }
  await act(async () => root!.render(<Probe id={id} />));
}

/** Answers held until the test lets each go, in any order. */
const pending: { threadId: number; resolve: (rows: DatedRow[]) => void }[] = [];
beforeEach(() => {
  useDoneHere.setState({ threadId: null, keys: new Set() });
  pending.length = 0;
  vi.mocked(client.call).mockImplementation(((method: string, args: { threadId: number }) =>
    method === "dated.ofThread" ? new Promise((resolve) => pending.push({ threadId: args.threadId, resolve: (rows) => resolve({ rows }) })) : Promise.resolve({})) as never);
  useApp.setState({ devAi: null, today: false, settings: { dated: { enabled: true }, followups: { enabled: false } } } as never);
  useToday.setState({ rows: [] });
  useFeedRow.setState({ opened: null, cursor: null, moves: 0 });
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  seen = null;
  card = false;
});

const answer = async (i: number, rows: DatedRow[]) => act(async () => pending[i]!.resolve(rows));

describe("the reader's items, read (plan 210, iteration 3)", () => {
  it("nothing is drawn until this conversation's read answers, then the soonest leads with no row of the feed open", async () => {
    await render(7);
    expect(seen!.ready).toBe(false);
    await answer(0, [dated(1, 7, "Send Jess your draft", NOW + 2 * DAY), dated(2, 7, "Board meeting", NOW + DAY)]);
    expect(seen!.ready).toBe(true);
    expect(seen!.top?.key).toBe("dated:2");
    expect(seen!.others.map((o) => o.key)).toEqual(["dated:1"]);
  });

  it("an older read answering last is dropped: what's shown is the latest", async () => {
    await render(7);
    await answer(0, [dated(1, 7, "Send Jess your draft", NOW + 2 * DAY), dated(2, 7, "Board meeting", NOW + DAY)]);
    // What matters changed twice: two reads on their way, the first answering last (with the meeting since done)
    await act(async () => listeners.get("todayChanged")!());
    await act(async () => listeners.get("todayChanged")!());
    await answer(2, [dated(1, 7, "Send Jess your draft", NOW + 2 * DAY)]);
    await answer(1, [dated(1, 7, "Send Jess your draft", NOW + 2 * DAY), dated(2, 7, "Board meeting", NOW + DAY)]);
    expect(seen!.top?.key).toBe("dated:1");
    expect(seen!.others).toEqual([]);
  });

  it("a conversation left before its read answers never shows its items in the next", async () => {
    await render(7);
    await render(8);
    await answer(0, [dated(1, 7, "Send Jess your draft", NOW + DAY)]);
    expect(seen!.ready).toBe(false);
    expect(seen!.top).toBeNull();
    await answer(1, [dated(5, 8, "Pay the rent", NOW + DAY)]);
    expect(seen!.top?.key).toBe("dated:5");
  });

  it("a history line's closed item opened beside an open sibling: nothing is drawn until its own read answers (Codex code review of iteration 3)", async () => {
    await render(7);
    await answer(0, [dated(2, 7, "Board meeting", NOW + DAY)]);
    expect(seen!.top?.key).toBe("dated:2");
    // the history line of a closed item of the same conversation opens: its read asks for it (`include`)
    await act(async () => {
      useApp.setState({ today: true });
      useToday.setState({ rows: [{ id: "history:dated:3", threadId: 7, line: { item: { source: "dated", id: 3 } } } as never] });
      useFeedRow.setState({ opened: "history:dated:3" });
    });
    expect(vi.mocked(client.call).mock.calls.at(-1)).toEqual(["dated.ofThread", { threadId: 7, include: 3 }]);
    // the sibling's answer isn't this item's: no line (and no Done of the sibling's) until the item's own read answers
    expect(seen!.ready).toBe(false);
    await answer(1, [dated(2, 7, "Board meeting", NOW + DAY), { ...dated(3, 7, "Pay the rent", NOW - DAY), state: "done", closedAt: NOW - 1 }]);
    expect(seen!.ready).toBe(true);
    expect([seen!.top?.key, seen!.top?.open]).toEqual(["dated:3", false]);
  });

  it("plan 296: hidden, a row holding the keys lets them go and the reader's Later closes; an item the feed opens shows until hidden there", async () => {
    const { setFollowupsShown } = await import("~/lib/followups-shown");
    const { openReaderLater } = await import("~/lib/today-task");
    card = true;
    await render(7);
    await answer(0, [dated(1, 7, "Send Jess your draft", NOW + 2 * DAY), dated(2, 7, "Board meeting", NOW + DAY)]);
    expect(seen!.shown).toBe(true);
    await act(async () => rowButton(1, "thread-dated-done").focus());
    expect(useReaderChoice.getState().held).toMatchObject({ threadId: 7, item: { key: "dated:1" } });
    await act(async () => openReaderLater());
    await act(async () => seen!.setShown(false));
    expect(seen!.shown).toBe(false);
    expect(useReaderChoice.getState()).toMatchObject({ held: null, later: false });
    expect(useApp.getState().menuOpen).toBe(false);
    // What matters opens one of its items: shown for it, and hidden there again by hand; another row asks again
    await act(async () => {
      useApp.setState({ today: true });
      useToday.setState({ rows: [{ id: "dated:2", threadId: 7, task: { kind: "dated", item: { id: 2 } } }, { id: "dated:1", threadId: 7, task: { kind: "dated", item: { id: 1 } } }] as never });
      useFeedRow.setState({ opened: "dated:2" });
    });
    expect(seen!.shown).toBe(true);
    await act(async () => seen!.setShown(false));
    expect(seen!.shown).toBe(false);
    await act(async () => useFeedRow.setState({ opened: "dated:1" }));
    expect(seen!.shown).toBe(true);
    // hidden for that one opening: opened again, it shows again (Codex code review)
    await act(async () => useFeedRow.setState({ opened: "dated:2" }));
    expect(seen!.shown).toBe(true);
    // Show: the reader's choice again, for every conversation
    await act(async () => seen!.setShown(true));
    await act(async () => useFeedRow.setState({ opened: null }));
    expect(seen!.shown).toBe(true);
    setFollowupsShown(true);
  });
});

/** row n's (0-based, as drawn) control by its test id */
const rowButton = (n: number, testId: string) => document.querySelectorAll<HTMLLIElement>("[data-testid=thread-dated] li")[n]!.querySelector<HTMLButtonElement>(`[data-testid=${testId}]`)!;

describe("plan 355: two or more items are a row each", () => {
  it("in the card's order, the soonest first; each with its own tick (Done) and ⋯, named for its item; one done stays struck; all done, the card goes", async () => {
    card = true;
    await render(7);
    await answer(0, [dated(1, 7, "Send Jess your draft", NOW + 2 * DAY), dated(2, 7, "Board meeting", NOW + DAY)]);
    const rows = [...document.querySelectorAll<HTMLLIElement>("[data-testid=thread-dated] li")];
    expect(rows.map((r) => r.dataset.testid)).toEqual(["thread-dated-item", "thread-dated-item"]);
    expect(rows.map((r) => r.querySelector("[data-testid=thread-dated-text]")!.textContent)).toEqual([expect.stringMatching(/Board meeting$/u), expect.stringMatching(/Send Jess your draft$/u)]);
    // plan 355 (the owner): Done is a round tick at the row's start, always there, a checkbox named for its item; plan 388: Done again, a button, then ⋯ after the words
    expect(rows.map((r) => [...r.querySelectorAll("[role=checkbox], button")].map((b) => [b.getAttribute("role") ?? "button", b.getAttribute("aria-label")]))).toEqual([
      [["checkbox", "Done: Board meeting"], ["button", "Done: Board meeting"], ["button", "More: Board meeting"]],
      [["checkbox", "Done: Send Jess your draft"], ["button", "Done: Send Jess your draft"], ["button", "More: Send Jess your draft"]],
    ]);
    expect(rows.map((r) => r.querySelector("[data-testid=thread-dated-controls] [data-testid=thread-dated-done]"))).toEqual([null, null]);
    // no Also line, nothing to choose
    expect(document.querySelector("[data-testid=thread-dated-also]")).toBeNull();
    // the second row's Done is its own item's
    await act(async () => rowButton(1, "thread-dated-done").click());
    expect(vi.mocked(client.call)).toHaveBeenCalledWith("dated.act", expect.objectContaining({ id: 1, action: "done" }));
    // plan 355 (iteration 4): done here, the row stays where it was, faded and struck, its tick filled and still; no ⋯
    await act(async () => listeners.get("todayChanged")!());
    await answer(1, [dated(2, 7, "Board meeting", NOW + DAY)]);
    const after = [...document.querySelectorAll<HTMLLIElement>("[data-testid=thread-dated] li")];
    expect(after.map((r) => [r.dataset.key, r.dataset.state])).toEqual([["dated:2", "live"], ["dated:1", "done"]]);
    expect(after[1]!.querySelector("[data-testid=thread-dated-text]")!.className).toMatch(/\bline-through\b/u);
    expect(after[1]!.querySelector("[data-testid=thread-dated-done]")!.getAttribute("aria-checked")).toBe("true");
    expect(after[1]!.querySelector("[data-testid=thread-dated-more]")).toBeNull();
    // the last one done too: nothing left to do, the whole card folds away
    await act(async () => rowButton(0, "thread-dated-done").click());
    await act(async () => listeners.get("todayChanged")!());
    await answer(2, []);
    expect([...document.querySelectorAll<HTMLLIElement>("[data-testid=thread-dated] li")].map((r) => r.dataset.state)).toEqual(["done", "done"]);
    // a beat, then it folds (inert while it does), then it goes (Codex code review: not a jump)
    await vi.waitFor(() => expect(document.querySelector<HTMLElement>("[data-testid=thread-dated-fold]")?.dataset.folding).toBe("true"));
    expect(document.querySelector("[data-testid=thread-dated-fold]")!.hasAttribute("inert")).toBe(true);
    await vi.waitFor(() => expect(document.querySelector("[data-testid=thread-dated]")).toBeNull());
    // what was done there is forgotten: an Undo after brings it back as a live row, its ⋯ with it
    expect(useDoneHere.getState().keys.size).toBe(0);
    await act(async () => listeners.get("todayChanged")!());
    await answer(3, [dated(2, 7, "Board meeting", NOW + DAY)]);
    expect(document.querySelector<HTMLElement>("[data-testid=thread-dated] li")!.dataset.state).toBe("live");
    expect(document.querySelector("[data-testid=thread-dated-more]")).not.toBeNull();
  });

  it("Codex code review of iteration 4: one current row at most; a struck row's ⋯ gone hands the focus to its tick; back while focused, it holds the keys", async () => {
    card = true;
    useApp.setState({ today: true } as never);
    useToday.setState({ rows: [{ id: "dated:1", threadId: 7, task: { kind: "dated", item: { id: 1 } } }, { id: "dated:2", threadId: 7, task: { kind: "dated", item: { id: 2 } } }] as never });
    useFeedRow.setState({ opened: "dated:1" });
    await render(7);
    await answer(0, [dated(1, 7, "Send Jess your draft", NOW + 2 * DAY), dated(2, 7, "Board meeting", NOW + DAY)]);
    // D with the focus on the draft's ⋯: the ⋯ goes with the strike, the focus to the draft's tick
    rowButton(0, "thread-dated-more").focus();
    const { noteDone } = await import("~/state/today");
    await act(async () => noteDone(7, ["dated:1"]));
    expect(document.activeElement).toBe(rowButton(0, "thread-dated-done"));
    // the re-read drops it: kept struck, and no longer current (the feed's open row is another's now)
    expect(rowButton(0, "thread-dated-done").closest("li")!.getAttribute("aria-current")).toBe("true");
    await act(async () => listeners.get("todayChanged")!());
    await answer(1, [dated(2, 7, "Board meeting", NOW + DAY)]);
    const draft = document.querySelector<HTMLElement>("[data-testid=thread-dated] li[data-key='dated:1']")!;
    expect([draft.dataset.state, draft.getAttribute("aria-current")]).toEqual(["done", null]);
    // Undo with the focus still on its tick: back to do, it holds the keys at once
    await act(async () => listeners.get("todayChanged")!());
    await answer(2, [dated(1, 7, "Send Jess your draft", NOW + 2 * DAY), dated(2, 7, "Board meeting", NOW + DAY)]);
    await vi.waitFor(() => expect(useReaderChoice.getState().held).toMatchObject({ threadId: 7, item: { key: "dated:1" } }));
    useApp.setState({ today: false } as never);
  });

  it("plan 355 (iteration 5, the owner): a struck row's tick unticks with its own Done's Undo (never the last one's), the row back to do", async () => {
    const { useSnack } = await import("~/lib/snack");
    card = true;
    await render(7);
    await answer(0, [dated(1, 7, "Send Jess your draft", NOW + 2 * DAY), dated(2, 7, "Board meeting", NOW + DAY)]);
    const calls: [string, unknown][] = [];
    const base = vi.mocked(client.call).getMockImplementation()!;
    vi.mocked(client.call).mockImplementation(((method: string, args: { id?: number }) => {
      calls.push([method, args]);
      if (method === "dated.act") return Promise.resolve({ undoId: `u${args.id}` });
      if (method === "dated.undo") return Promise.resolve({});
      return (base as (m: string, a: unknown) => unknown)(method, args);
    }) as never);
    const row = (id: number) => document.querySelector<HTMLElement>(`[data-testid=thread-dated] li[data-key='dated:${id}']`)!;
    const tick = (id: number) => row(id).querySelector<HTMLElement>("[data-testid=thread-dated-done]")!;
    // both done, the draft first: the snack and z hold the meeting's Undo
    await act(async () => tick(1).click());
    await act(async () => tick(2).click());
    await act(async () => listeners.get("todayChanged")!());
    await answer(1, []);
    expect([row(1).dataset.state, row(2).dataset.state]).toEqual(["done", "done"]);
    const meetings = useSnack.getState().undo;
    // untick the draft: its own Undo, at once unticked; the meeting's still the snack's and z's
    await act(async () => tick(1).click());
    expect(calls.filter(([m]) => m === "dated.undo")).toEqual([["dated.undo", { undoId: "u1" }]]);
    expect(tick(1).getAttribute("aria-checked")).toBe("false");
    expect(useSnack.getState().undo).toBe(meetings);
    expect(meetings?.state).toBe("ready");
    // back from the backend: to do again, unstruck, its ⋯ back, the card staying
    await act(async () => listeners.get("todayChanged")!());
    await answer(2, [dated(1, 7, "Send Jess your draft", NOW + 2 * DAY)]);
    expect(row(1).dataset.state).toBe("live");
    expect(row(1).querySelector("[data-testid=thread-dated-more]")).not.toBeNull();
    expect(useDoneHere.getState().keys.has("dated:1")).toBe(false);
    // the meeting's untick: its own, and z has nothing left
    await act(async () => tick(2).click());
    expect(calls.filter(([m]) => m === "dated.undo").map(([, a]) => a)).toEqual([{ undoId: "u1" }, { undoId: "u2" }]);
    expect(useSnack.getState().undo).toBeNull();
  });

  it("plan 355 (iteration 5, Codex code review): an Undo already running or used (z) unticks nothing, and a newer Done keeps its own", async () => {
    const { runUndo } = await import("~/lib/snack");
    card = true;
    await render(7);
    await answer(0, [dated(1, 7, "Send Jess your draft", NOW + 2 * DAY), dated(2, 7, "Board meeting", NOW + DAY)]);
    let finishUndo: () => void = () => {};
    const undos: unknown[] = [];
    const base = vi.mocked(client.call).getMockImplementation()!;
    vi.mocked(client.call).mockImplementation(((method: string, args: unknown) => {
      if (method === "dated.act") return Promise.resolve({ undoId: "u1" });
      if (method === "dated.undo") return (undos.push(args), new Promise<void>((r) => (finishUndo = r)));
      return (base as (m: string, a: unknown) => unknown)(method, args);
    }) as never);
    await act(async () => rowButton(1, "thread-dated-done").click());
    await act(async () => listeners.get("todayChanged")!());
    await answer(1, [dated(2, 7, "Board meeting", NOW + DAY)]);
    // z runs it, still on its way: the tick asks nothing more and stays ticked
    const undo = useDoneHere.getState().undos.get("dated:1")!;
    void runUndo(undo);
    const tick = () => document.querySelector<HTMLElement>("[data-testid=thread-dated] li[data-key='dated:1'] [data-testid=thread-dated-done]")!;
    await act(async () => tick().click());
    expect(undos).toHaveLength(1);
    expect(tick().getAttribute("aria-checked")).toBe("true");
    await act(async () => finishUndo());
  });

  it("plan 496: undone (z, the snack) after its conversation closed: opened again it's to do, never struck", async () => {
    const { runUndo } = await import("~/lib/snack");
    card = true;
    await render(7);
    await answer(0, [dated(1, 7, "Answer Bruno", NOW + DAY)]);
    const base = vi.mocked(client.call).getMockImplementation()!;
    vi.mocked(client.call).mockImplementation(((method: string, args: unknown) =>
      method === "dated.act" ? Promise.resolve({ undoId: "u1" }) : method === "dated.undo" ? Promise.resolve({}) : (base as (m: string, a: unknown) => unknown)(method, args)) as never);
    await act(async () => rowButton(0, "thread-dated-done").click());
    const undo = useDoneHere.getState().undos.get("dated:1")!;
    // the feed's last row is done: its conversation closes before the card has folded
    act(() => root!.unmount());
    root = null;
    await act(async () => runUndo(undo));
    await render(7);
    await answer(pending.length - 1, [{ ...dated(1, 7, "Answer Bruno", NOW + DAY), revision: 2 }]);
    expect(document.querySelector<HTMLElement>("[data-testid=thread-dated] li")!.dataset.state).toBe("live");
    expect(rowButton(0, "thread-dated-done").getAttribute("aria-checked")).toBe("false");
  });

  it("plan 496 (Codex code review): an Undo finishing after a newer Done began leaves that Done's note", async () => {
    const { createUndo } = await import("@terno/client/undo");
    const { noteDone, noteDoneUndo } = await import("~/state/today");
    const first = createUndo(() => {});
    const second = createUndo(() => {});
    noteDone(7, ["dated:1"]);
    noteDoneUndo(7, ["dated:1"], first);
    noteDone(7, ["dated:1"]);
    first.undone!();
    expect([...useDoneHere.getState().keys]).toEqual(["dated:1"]);
    noteDoneUndo(7, ["dated:1"], second);
    second.undone!();
    expect(useDoneHere.getState().keys.size).toBe(0);
  });

  it("Codex code review of iteration 4: a late failure in a conversation left never touches the open one's", async () => {
    const { noteDone } = await import("~/state/today");
    noteDone(8, ["dated:5"]);
    noteDone(7, ["dated:1"]);
    noteDone(8, ["dated:5"], false);
    expect(useDoneHere.getState()).toMatchObject({ threadId: 7 });
    expect([...useDoneHere.getState().keys]).toEqual(["dated:1"]);
  });

  it("plan 355 (iteration 4): one item alone is a row too; one put off folds away, and with nothing left the card goes with no beat; Undo brings a done one back unstruck", async () => {
    card = true;
    await render(7);
    await answer(0, [dated(1, 7, "Send Jess your draft", NOW + 2 * DAY)]);
    expect([...document.querySelectorAll<HTMLLIElement>("[data-testid=thread-dated] li")].map((r) => r.dataset.state)).toEqual(["live"]);
    expect(document.querySelector("[data-testid=thread-dated-more]")).not.toBeNull();
    // done, then Undo before the card goes: back, unstruck
    await act(async () => rowButton(0, "thread-dated-done").click());
    await act(async () => listeners.get("todayChanged")!());
    await answer(1, []);
    expect(document.querySelector<HTMLElement>("[data-testid=thread-dated] li")!.dataset.state).toBe("done");
    await act(async () => listeners.get("todayChanged")!());
    await answer(2, [{ ...dated(1, 7, "Send Jess your draft", NOW + 2 * DAY), revision: 3 }]);
    expect(document.querySelector<HTMLElement>("[data-testid=thread-dated] li")!.dataset.state).toBe("live");
    await vi.waitFor(() => expect(useDoneHere.getState().keys.size).toBe(0));
    expect(document.querySelector("[data-testid=thread-dated-text]")!.className).not.toMatch(/\bline-through\b/u);
    // put off elsewhere (not done here): it leaves, and the card with it
    await act(async () => listeners.get("todayChanged")!());
    await answer(3, []);
    await vi.waitFor(() => expect(document.querySelector("[data-testid=thread-dated]")).toBeNull());
  });

  it("a tick shows ticked at once and stays so once done (never clicked twice); unticked again when the act fails", async () => {
    card = true;
    await render(7);
    await answer(0, [dated(1, 7, "Send Jess your draft", NOW + 2 * DAY), dated(2, 7, "Board meeting", NOW + DAY)]);
    const settle: { ok?: (v: unknown) => void; fail?: (e: Error) => void } = {};
    const acts: unknown[] = [];
    vi.mocked(client.call).mockImplementation(((method: string, args: unknown) => (method === "dated.act" ? (acts.push(args), new Promise((resolve, reject) => Object.assign(settle, { ok: resolve, fail: reject }))) : Promise.resolve({}))) as never);
    // done: still ticked while the row waits to leave, and a second click asks nothing
    await act(async () => rowButton(1, "thread-dated-done").click());
    expect(rowButton(1, "thread-dated-done").getAttribute("aria-checked")).toBe("true");
    await act(async () => settle.ok!({ undoId: null }));
    expect(rowButton(1, "thread-dated-done").getAttribute("aria-checked")).toBe("true");
    await act(async () => rowButton(1, "thread-dated-done").click());
    expect(acts).toHaveLength(1);
    // the other row's act fails: unticked again
    await act(async () => rowButton(0, "thread-dated-done").click());
    await act(async () => settle.fail!(new Error("stale")));
    expect(rowButton(0, "thread-dated-done").getAttribute("aria-checked")).toBe("false");
  });

  it("plan 388 (the owner): Done beside ⋯ is the tick's own act: it ticks the box at once, asks once, and unticks when the act fails", async () => {
    card = true;
    await render(7);
    await answer(0, [dated(1, 7, "Send Jess your draft", NOW + 2 * DAY), dated(2, 7, "Board meeting", NOW + DAY)]);
    const settle: { ok?: (v: unknown) => void; fail?: (e: Error) => void } = {};
    const acts: unknown[] = [];
    vi.mocked(client.call).mockImplementation(((method: string, args: unknown) => (method === "dated.act" ? (acts.push(args), new Promise((resolve, reject) => Object.assign(settle, { ok: resolve, fail: reject }))) : Promise.resolve({}))) as never);
    await act(async () => rowButton(1, "thread-dated-done-button").click());
    expect(acts).toEqual([expect.objectContaining({ id: 1, action: "done" })]);
    expect(rowButton(1, "thread-dated-done").getAttribute("aria-checked")).toBe("true");
    // the tick asks nothing more meanwhile
    await act(async () => rowButton(1, "thread-dated-done").click());
    expect(acts).toHaveLength(1);
    await act(async () => settle.fail!(new Error("stale")));
    expect(rowButton(1, "thread-dated-done").getAttribute("aria-checked")).toBe("false");
  });

  it("plan 388 (Codex review): a person waiting struck with the focus on its Done: the controls go, the focus to its tick", async () => {
    card = true;
    useApp.setState({ today: true } as never);
    const task = { kind: "waiting", threadId: 7, since: NOW - DAY, message: 3, rev: 1, name: "Lucas", noDay: true };
    useToday.setState({ rows: [{ id: "waiting:7", threadId: 7, task, entry: { why: { kind: "waiting", reply: { since: NOW - DAY, message: 3, rev: 1 } }, thread: { id: 7, lastDate: NOW - DAY } } }] as never });
    useFeedRow.setState({ opened: "waiting:7" });
    await render(7);
    await answer(0, []);
    rowButton(0, "thread-dated-done-button").focus();
    const { noteDone } = await import("~/state/today");
    await act(async () => noteDone(7, ["waiting:3"]));
    expect(document.querySelector("[data-testid=thread-dated-done-button]")).toBeNull();
    expect(document.activeElement).toBe(rowButton(0, "thread-dated-done"));
    useApp.setState({ today: false } as never);
  });

  it("the keys are the row's that holds the focus (Codex review, #2), let go when the focus leaves it or it goes", async () => {
    card = true;
    await render(7);
    await answer(0, [dated(1, 7, "Send Jess your draft", NOW + 2 * DAY), dated(2, 7, "Board meeting", NOW + DAY)]);
    expect(useReaderChoice.getState().held).toBeNull();
    await act(async () => rowButton(1, "thread-dated-done").focus());
    expect(useReaderChoice.getState().held).toMatchObject({ threadId: 7, item: { key: "dated:1" } });
    await act(async () => rowButton(0, "thread-dated-more").focus());
    expect(useReaderChoice.getState().held).toMatchObject({ threadId: 7, item: { key: "dated:2" } });
    await act(async () => rowButton(0, "thread-dated-more").blur());
    expect(useReaderChoice.getState().held).toBeNull();
    // the row goes holding them: let go
    await act(async () => rowButton(1, "thread-dated-done").focus());
    await act(async () => listeners.get("todayChanged")!());
    await answer(1, [dated(2, 7, "Board meeting", NOW + DAY)]);
    expect(useReaderChoice.getState().held).toBeNull();
  });
});

describe("plan 355 (Codex code review): the palette and an open row menu", () => {
  it("#1: the palette keeps the item whose line held the keys when it opened, though opening it takes the focus", async () => {
    const { useReaderHeld } = await import("~/state/today");
    let got: unknown = "unset";
    function Palette({ id }: { id: number | null }) {
      got = useReaderHeld(id);
      return null;
    }
    const host = document.createElement("div");
    document.body.append(host);
    const palette = createRoot(host);
    const item = { key: "dated:2" } as never;
    useApp.setState({ today: true } as never);
    useReaderChoice.setState({ held: { threadId: 7, item } });
    await act(async () => palette.render(<Palette id={7} />));
    expect(got).toBe(item);
    // the line lets go as the palette takes the focus: still the item it opened over
    await act(async () => useReaderChoice.setState({ held: null }));
    await act(async () => palette.render(<Palette id={7} />));
    expect(got).toBe(item);
    // closed and opened again: what holds the keys now
    await act(async () => palette.render(<Palette id={null} />));
    await act(async () => palette.render(<Palette id={7} />));
    expect(got).toBeNull();
    act(() => palette.unmount());
  });

  it("#2: an open row menu holds the app's keys however it opened, and a sibling going leaves them held", async () => {
    card = true;
    await render(7);
    await answer(0, [dated(1, 7, "Send Jess your draft", NOW + 2 * DAY), dated(2, 7, "Board meeting", NOW + DAY), dated(3, 7, "Pay the rent", NOW + 3 * DAY)]);
    await act(async () => rowButton(0, "thread-dated-more").click());
    expect(document.querySelector("[data-testid=thread-dated-menu]")).not.toBeNull();
    expect(useApp.getState().menuOpen).toBe(true);
    // the rent settled elsewhere: its row goes, the meeting's menu still open and holding the keys
    await act(async () => listeners.get("todayChanged")!());
    await answer(1, [dated(1, 7, "Send Jess your draft", NOW + 2 * DAY), dated(2, 7, "Board meeting", NOW + DAY)]);
    // (folding away, then gone)
    await vi.waitFor(() => expect(document.querySelectorAll("[data-testid=thread-dated] li")).toHaveLength(2));
    expect(useApp.getState().menuOpen).toBe(true);
    // closed: let go
    await act(async () => rowButton(0, "thread-dated-more").click());
    expect(useApp.getState().menuOpen).toBe(false);
  });
});

describe("plan 296: the reader's count of what the items card draws", () => {
  const item = { key: "a" } as never;
  const waitingRow = (task: unknown) => ({ id: "w", task }) as never;
  const model = (m: Partial<Model>): Model => ({ ready: true, top: null, others: [], targeted: false, waiting: null, waitingRow: null, shown: true, setShown() {}, ...m });
  it("nothing until it's read; then every line", () => {
    expect(readerItemCount(model({ ready: false, top: item, others: [item] }))).toBe(0);
    expect(readerItemCount(model({}))).toBe(0);
    expect(readerItemCount(model({ top: item, others: [item, item] }))).toBe(3);
  });
  it("a person waiting: counted where its line is drawn, never with no task to show", () => {
    expect(readerItemCount(model({ waiting: "top", waitingRow: waitingRow({ kind: "waiting" }), others: [item] }))).toBe(2);
    expect(readerItemCount(model({ waiting: "top", waitingRow: waitingRow(null) }))).toBe(0);
  });
});
