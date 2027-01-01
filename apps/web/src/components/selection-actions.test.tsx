// @vitest-environment jsdom
/** Plan 573: List's bar shows what's used most, the rest waits behind ⋯; Split's panel keeps every action in its order. */
import type { ThreadSummary } from "@terno/core";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

vi.hoisted(() => {
  (globalThis as Record<string, unknown>).matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
});
vi.mock("~/rpc/connection", () => ({ client: { call: () => Promise.resolve({}), on: () => () => {} } }));

const { splitActions, useSelection } = await import("./selection-actions");
const { setApp } = await import("~/state/app");
type AppState = import("~/state/app").AppState;
const { listKey, useList } = await import("~/state/list");

type Said = ReturnType<typeof useSelection>;
const row = (id: number, o: Partial<ThreadSummary> = {}) => ({ id, unread: false, starred: false, categoryIds: [], inInbox: true, ...o }) as ThreadSummary;
let off: (() => Promise<void>) | undefined;
afterEach(async () => { await off?.(); setApp({ view: "inbox", accountId: null, query: "", checked: new Set(), scope: null, gmailTab: null }); });

async function selection(state: Partial<AppState>, rows: ThreadSummary[] = [row(1), row(2), row(3)]): Promise<Said> {
  // (the rows after the view: another view's own go with it)
  setApp({ view: "inbox", query: "", checked: new Set([1, 2]), scope: null, ...state });
  useList.setState({ items: rows, index: new Map(rows.map((t, i) => [t.id, i])) });
  let said: Said | undefined;
  const Probe = () => { said = useSelection(); return null; };
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(<Probe />));
  off = () => act(async () => root.unmount());
  return said!;
}
const ids = (s: Said) => { const { first, rest } = splitActions(s.actions); return [first.map((a) => a.id), rest.map((a) => a.id)]; };
const find = (s: Said, id: string) => s.actions.find((a) => a.id === id)!;

it("the Inbox: Archive, Delete, Move to… and the read mark lead; the rest is in the menu, in the panel's order", async () => {
  const s = await selection({});
  expect(ids(s)).toEqual([["archive", "trash", "move", "unread"], ["star", "remind", "category", "spam"]]);
  expect(s.actions.map((a) => a.id)).toEqual(["archive", "trash", "unread", "star", "remind", "move", "category", "spam"]);
  expect(find(s, "unread").command).toBe("thread.toggleRead");
  expect(s.more).toBe(true);
});

it("read and unread mixed: Mark as read leads, Mark as unread is in the menu without ⌘⇧U, which would mark them read", async () => {
  const s = await selection({}, [row(1, { unread: true }), row(2)]);
  expect(ids(s)).toEqual([["archive", "trash", "move", "read"], ["unread", "star", "remind", "category", "spam"]]);
  expect(find(s, "unread").command).toBeUndefined();
  expect(s.more).toBe(false);
});

it("what brings mail back leads where the view has it", async () => {
  expect(ids(await selection({ view: "spam" }))[0]).toEqual(["inbox", "trash", "move", "unread"]);
  await off?.();
  const trash = await selection({ view: "trash" });
  expect(ids(trash)[0]).toEqual(["inbox", "trash", "move", "unread"]);
  expect(find(trash, "trash").disabled).toBe(true);
  await off?.();
  expect(ids(await selection({ accountId: 1, gmailTab: "promotions" }))[0]).toEqual(["inbox", "archive", "trash", "move", "unread"]);
});

it("“all N”: what needs the conversations' ids stays in its place, unavailable, and Star doesn't say a key that reads the loaded rows alone", async () => {
  const s = await selection({ scope: { key: listKey(), scope: { kind: "view", view: "inbox" } as never, label: "Inbox", count: 3948 } });
  expect(ids(s)).toEqual([["archive", "trash", "move", "read"], ["unread", "star", "remind", "category", "spam"]]);
  expect([find(s, "move").disabled, find(s, "remind").disabled, find(s, "category").disabled]).toEqual([true, true, undefined]);
  expect(find(s, "star").command).toBeUndefined();
  expect([s.title, s.count, s.more]).toEqual(["All 3,948 conversations in Inbox", 3948, false]);
});

it("plan 590: a narrow list's bar leads with as many as it has room for, and the rest wait in the menu, none lost", async () => {
  const s = await selection({ accountId: 1, gmailTab: "promotions" });
  const { first, rest } = splitActions(s.actions, 2);
  expect(first.map((a) => a.id)).toEqual(["inbox", "archive"]);
  expect([...first, ...rest].map((a) => a.id).sort()).toEqual(s.actions.map((a) => a.id).sort());
});
