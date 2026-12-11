import { createMemoryTransportPair, RpcClient } from "@terno/core/rpc";
import { describe, expect, it } from "vitest";
import { createDemoServer, type DemoSnapshot } from "./server";
import { daysBetween, shiftDays } from "./shift";

const TAKEN = new Date(2026, 9, 22, 9, 0).getTime();
const NOW = new Date(2026, 11, 10, 18, 30).getTime();
const AT_ONE = new Date(2026, 9, 22, 13, 0).getTime();

const thread = (id: number, unread = true) => ({ id, accountId: 1, subject: `Subject ${id}`, snippet: "", lastDate: TAKEN - id * 60_000, fromName: `Person ${id}`, fromEmail: `p${id}@x.example`, messageCount: 1, unread, starred: false, hasAttachments: false, categoryIds: [], inInbox: true, inSpam: false, inTrash: false });
const detail = (id: number) => ({ thread: thread(id), messages: [{ id: id * 10, threadId: id, from: { name: `Person ${id}`, email: `p${id}@x.example` }, date: TAKEN - id * 60_000, bodyText: "Hello", isRead: false }] });

const snapshot = {
  version: 1,
  now: TAKEN,
  inbox: { items: [thread(1), thread(2), thread(3)], nextCursor: null },
  threads: { 1: detail(1), 2: detail(2), 3: detail(3) },
  today: {
    now: TAKEN,
    counts: { missed: 0, today: 1, waiting: 1, overdue: 0 },
    digest: null,
    sections: [
      { kind: "today", day: "2026-10-22", items: [{ id: "dated:7", thread: thread(1), why: { kind: "dated", text: "Pay the bill", dueAt: AT_ONE, item: { id: 7, revision: 2, kind: "pay", dueDay: "2026-10-22", timed: true, dated: true } } }] },
      { kind: "today", part: "waiting", items: [{ id: "waiting:2", thread: thread(2), why: { kind: "waiting", reply: { since: TAKEN - 3_600_000, rev: 0, message: 20 } } }] },
      { kind: "comingUp", day: "2026-11-09", bucket: "week:2026-11-09", items: [{ id: "promise:4", thread: thread(3), why: { kind: "promise", text: "send the deck", dueAt: TAKEN + 18 * 86_400_000, promise: { id: 4, revision: 1, dated: true } } }] },
    ],
    history: { items: [], next: null },
  },
} as unknown as DemoSnapshot;

function connect() {
  let now = NOW;
  const server = createDemoServer(snapshot, () => now);
  const [c, s] = createMemoryTransportPair();
  server.connect(s, { clientId: "phone", origin: "renderer" });
  const client = new RpcClient(c, { defaultTimeoutMs: 500 });
  const events: string[] = [];
  client.on("changed", () => events.push("changed"));
  client.on("todayChanged", () => events.push("todayChanged"));
  return { client, events, tick: (ms: number) => (now += ms) };
}

const ids = (list: { sections: { items: { id: string }[] }[] }) => list.sections.flatMap((s) => s.items.map((i) => i.id));

describe("the phone's demo server (plan 375)", () => {
  it("moves the snapshot to today by whole days: hours kept, days and week buckets worked out again", async () => {
    expect(daysBetween(TAKEN, NOW)).toBe(49);
    const { client } = connect();
    const list = await client.call("today.list", {});
    const pay = list.sections[0]!.items[0]!;
    expect(new Date(pay.why.dueAt!).getHours()).toBe(13);
    expect(pay.why.item!.dueDay).toBe("2026-12-10");
    expect(list.sections[0]!.day).toBe("2026-12-10");
    // 18 days on: past the days' headings, its week's Monday
    const coming = list.sections[2]!;
    expect(coming.day).toBe("2026-12-28");
    expect(coming.bucket).toBe("week:2026-12-28");
    // ids, revisions and counts never move
    expect(pay.why.item!.id).toBe(7);
    expect(shiftDays({ size: 1200, id: 7 }, 49, "2026-12-10")).toEqual({ size: 1200, id: 7 });
  });

  it("opening a conversation marks it read everywhere, with an exact Undo", async () => {
    const { client, events } = connect();
    const { undoId } = await client.call("threads.act", { threadIds: [1], action: "markRead" });
    expect((await client.call("threads.list", { view: "inbox" })).items.find((t) => t.id === 1)!.unread).toBe(false);
    expect((await client.call("threads.get", { threadId: 1 })).messages.every((m) => m.isRead)).toBe(true);
    expect((await client.call("today.list", {})).sections[0]!.items[0]!.thread.unread).toBe(false);
    expect(events).toContain("changed");
    await client.call("threads.undo", { undoId: undoId! });
    expect((await client.call("threads.get", { threadId: 1 })).thread.unread).toBe(true);
    await expect(client.call("threads.get", { threadId: 99 })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("Done takes a row to Earlier and out of the count; Undo puts it back where it was", async () => {
    const { client, events } = connect();
    const { undoId } = await client.call("dated.act", { id: 7, revision: 2, action: "done" });
    let list = await client.call("today.list", {});
    expect(ids(list)).toEqual(["waiting:2", "promise:4"]);
    expect(list.counts).toMatchObject({ today: 0, waiting: 1 });
    expect(list.history!.items[0]).toMatchObject({ id: "dated:7", outcome: "done", kind: "pay", text: "Pay the bill" });
    expect(events).toContain("todayChanged");
    await client.call("dated.undo", { undoId: undoId! });
    list = await client.call("today.list", {});
    expect(ids(list)).toEqual(["dated:7", "waiting:2", "promise:4"]);
    expect(list.counts).toMatchObject({ today: 1, waiting: 1 });
    expect(list.history!.items).toEqual([]);
    // an act at a revision that's gone is refused
    await expect(client.call("dated.act", { id: 7, revision: 1, action: "done" })).rejects.toMatchObject({ code: "STALE" });
  });

  it("Later puts a row in Coming up on its day; Remove on a waiting row leaves no line in Earlier", async () => {
    const { client } = connect();
    const until = new Date(2026, 11, 12, 9, 0).getTime();
    const later = await client.call("followups.act", { id: 4, revision: 1, action: "later", dueAt: until });
    expect(later.undoId).toBeTruthy();
    let list = await client.call("today.list", {});
    const moved = list.sections.find((s) => s.items.some((i) => i.id === "promise:4"))!;
    expect(moved).toMatchObject({ kind: "comingUp", day: "2026-12-12" });
    expect(moved.items[0]!.why.back).toBe(until);
    const removed = await client.call("today.waitingAct", { threadId: 2, since: list.sections.find((s) => s.part === "waiting")!.items[0]!.why.reply!.since, message: 20, rev: 0, action: "remove" });
    list = await client.call("today.list", {});
    expect(ids(list)).toEqual(["dated:7", "promise:4"]);
    expect(list.counts.waiting).toBe(0);
    expect(list.history!.items).toEqual([]);
    await client.call("today.waitingUndo", { undoId: removed.undoId });
    await client.call("followups.undo", { undoId: later.undoId! });
    list = await client.call("today.list", {});
    expect(ids(list)).toEqual(["dated:7", "waiting:2", "promise:4"]);
    expect(list.sections.find((s) => s.day === "2026-12-12")).toBeUndefined();
  });

  it("a method the demo doesn't serve fails as an unknown one", async () => {
    const { client } = connect();
    await expect(client.call("counts.get", {})).rejects.toMatchObject({ code: "UNKNOWN_METHOD" });
  });
});
