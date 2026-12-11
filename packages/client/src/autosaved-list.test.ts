/**
 * Plan 382: the autosaved list on plain cells, as the phone holds it (the web's adapter is tested through snippets.test.ts):
 * one save in flight per item, the latest content winning; a conflict waits; delete's Undo puts the same item back.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { autosavedList, cell, newItemId, SAVE_DELAY_MS, type Item, type SaveStatus } from "./autosaved-list";
import { createUndo, runOnce, type Undo } from "./undo";

type Thing = Item & { text: string };
type Call = { method: string; args: unknown[]; resolve: (v: unknown) => void; reject: (e: unknown) => void };
const calls: Call[] = [];
const pending = (method: string, ...args: unknown[]) => new Promise<never>((resolve, reject) => calls.push({ method, args, resolve: resolve as (v: unknown) => void, reject }));
const thing = (id: string, text: string, updatedAt: number): Thing => ({ id, name: text, text, createdAt: 1, updatedAt });

const said: string[] = [];
const undos: Undo[] = [];
let cells: { list: ReturnType<typeof cell<Thing[] | null>>; status: ReturnType<typeof cell<Record<string, SaveStatus>>>; unsaved: ReturnType<typeof cell<Record<string, { text: string }>>> };
let list: ReturnType<typeof autosavedList<Thing, { text: string }, string>>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  calls.length = 0;
  said.length = 0;
  undos.length = 0;
  cells = { list: cell<Thing[] | null>(null), status: cell<Record<string, SaveStatus>>({}), unsaved: cell<Record<string, { text: string }>>({}) };
  list = autosavedList<Thing, { text: string }, string>(
    {
      list: () => pending("list"),
      save: (id, fields, base, force) => pending("save", id, fields.text, base, force),
      remove: (id) => pending("remove", id),
      restore: (id, fields, removed) => pending("restore", id, fields.text, removed),
      fieldsOf: (x) => ({ text: x.text }),
    },
    cells,
    {
      error: (text) => said.push(text),
      undo: (run) => {
        const u = createUndo(run);
        undos.push(u);
        return u;
      },
    },
  );
});
afterEach(() => vi.useRealTimers());

it("saves once after the last change, one at a time, on the version the last save gave", async () => {
  let heard = 0;
  cells.list.subscribe(() => heard++);
  list.beginEdit("t_1", null);
  list.queueSave("t_1", { text: "a" });
  list.queueSave("t_1", { text: "ab" });
  vi.advanceTimersByTime(SAVE_DELAY_MS);
  expect(calls.map((c) => c.args)).toEqual([["t_1", "ab", null, false]]);
  list.queueSave("t_1", { text: "abc" }, true);
  expect(calls).toHaveLength(1);
  expect(cells.status.get().t_1).toBe("saving");
  calls[0]!.resolve(thing("t_1", "ab", 7));
  await vi.waitFor(() => expect(calls).toHaveLength(2));
  expect(calls[1]!.args).toEqual(["t_1", "abc", 7, false]);
  calls[1]!.resolve(thing("t_1", "abc", 8));
  await vi.waitFor(() => expect(cells.status.get().t_1).toBe("saved"));
  expect(cells.list.get()?.map((x) => x.text)).toEqual(["abc"]);
  expect(heard).toBeGreaterThan(0);
});

it("holds a conflict's content until Keep mine saves it over the other device's", async () => {
  list.beginEdit("t_1", 5);
  list.queueSave("t_1", { text: "mine" }, true);
  calls[0]!.reject(Object.assign(new Error("changed"), { code: "STALE" }));
  await vi.waitFor(() => expect(cells.status.get().t_1).toBe("conflict"));
  expect(cells.unsaved.get().t_1).toEqual({ text: "mine" });
  list.queueSave("t_1", { text: "mine2" });
  vi.advanceTimersByTime(SAVE_DELAY_MS);
  expect(calls).toHaveLength(1);
  list.keepMine("t_1");
  expect(calls[1]!.args).toEqual(["t_1", "mine2", 5, true]);
});

it("deletes at once and its Undo puts the same item back, with what was typed", async () => {
  cells.list.set([thing("t_1", "old", 5)]);
  list.beginEdit("t_1", 5);
  list.queueSave("t_1", { text: "typed" });
  const removing = list.remove(thing("t_1", "old", 5));
  await vi.waitFor(() => expect(calls).toHaveLength(1));
  expect(calls[0]!.method).toBe("remove");
  calls[0]!.resolve("cleared");
  const undo = await removing;
  expect(cells.list.get()).toEqual([]);
  expect(undo).toBe(undos[0]);
  const running = runOnce(undo!);
  await vi.waitFor(() => expect(calls).toHaveLength(2));
  expect(calls[1]!.args).toEqual(["t_1", "typed", "cleared"]);
  calls[1]!.resolve(thing("t_1", "typed", 9));
  await running;
  expect(cells.list.get()?.map((x) => x.text)).toEqual(["typed"]);
});

it("a failed first listing shows an empty list and says why; a later failure keeps what's there", async () => {
  list.load();
  calls[0]!.reject(new Error("engine closed"));
  await vi.waitFor(() => expect(said).toEqual(["engine closed"]));
  expect(cells.list.get()).toEqual([]);
  list.load();
  calls[1]!.reject(new Error("again"));
  await Promise.resolve();
  expect(said).toEqual(["engine closed"]);
});

it("makes ids with its prefix and 12 characters", () => {
  expect(newItemId("s_")).toMatch(/^s_[A-Za-z0-9_-]{12}$/);
});

it("lets go of a new item whose first save failed: its unsaved work and status go, nothing more is saved (Astra's review, 6)", async () => {
  list.beginEdit("t_1", null);
  list.queueSave("t_1", { text: "draft" });
  vi.advanceTimersByTime(SAVE_DELAY_MS);
  calls.shift()!.reject(new Error("refused"));
  await Promise.resolve();
  await Promise.resolve();
  expect(cells.status.get()["t_1"]).toBe("failed");
  expect(cells.unsaved.get()).toEqual({ t_1: { text: "draft" } });
  expect(list.waiting()).toEqual(["t_1"]);
  list.discard("t_1");
  expect(cells.unsaved.get()).toEqual({});
  expect(cells.status.get()["t_1"]).toBeUndefined();
  expect(list.waiting()).toEqual([]);
  expect(list.unsavedContent("t_1")).toBeNull();
  // nothing left to save: a put-away is free
  expect(await list.saved(10)).toBe(true);
  expect(calls).toEqual([]);
});
