import { dayKeyOf } from "@terno/core";
import { createMemoryTransportPair, RpcClient } from "@terno/core/rpc";
import { translate } from "@terno/i18n";
import { afterEach, describe, expect, it } from "vitest";
import { createDemoServer, UNDOS_KEPT, type DemoSnapshot } from "./server";
import { daysFromSnapshot, londonOffset, shiftDays } from "./shift";

// the snapshot's clock is London's: 09:00 BST on Thursday 22 October 2026
const TAKEN = Date.UTC(2026, 9, 22, 8, 0);
const AT_ONE = Date.UTC(2026, 9, 22, 12, 0);
const HOUR = 3_600_000;

const thread = (id: number, unread = true) => ({ id, accountId: 1, subject: `Subject ${id}`, snippet: "", lastDate: TAKEN - id * 60_000, fromName: `Person ${id}`, fromEmail: `p${id}@x.example`, messageCount: 1, unread, starred: false, hasAttachments: false, categoryIds: [], inInbox: true, inSpam: false, inTrash: false });
const detail = (id: number, unread = true) => ({ thread: thread(id, unread), messages: [{ id: id * 10, threadId: id, from: { name: `Person ${id}`, email: `p${id}@x.example` }, date: TAKEN - id * 60_000, bodyText: "Hello", isRead: !unread }] });
const letter = (id: number) => ({ threadId: id, messageId: id * 10, lastDate: TAKEN, messageCount: 1, from: `Person ${id}`, fromEmail: `p${id}@x.example`, subject: `Subject ${id}`, line: "News" });

const snapshot = {
  version: 1,
  now: TAKEN,
  inbox: { items: [thread(1), thread(2), thread(3), thread(5), thread(6, false)], nextCursor: null },
  threads: { 1: detail(1), 2: detail(2), 3: detail(3), 5: detail(5), 6: detail(6, false) },
  today: {
    now: TAKEN,
    counts: { missed: 0, today: 1, waiting: 2, overdue: 1 },
    digest: { day: "2026-10-22", state: "ready", automated: false, items: [letter(5), letter(6)], liveIds: [5], readIds: [6] },
    sections: [
      { kind: "today", day: "2026-10-22", items: [{ id: "dated:7", thread: thread(1), why: { kind: "dated", text: "Pay the bill", dueAt: AT_ONE, item: { id: 7, revision: 2, kind: "pay", dueDay: "2026-10-22", timed: true, dated: true } } }] },
      {
        kind: "today",
        part: "waiting",
        items: [
          // a promise broken and needed on a day ahead: waiting, and overdue
          { id: "promise:5", thread: thread(3), why: { kind: "promise", text: "send the figures", dueAt: TAKEN - 2 * 86_400_000, promise: { id: 5, revision: 1, dated: true, said: TAKEN - 2 * 86_400_000, needed: TAKEN + 3 * 86_400_000 } } },
          { id: "waiting:2", thread: thread(2), why: { kind: "waiting", reply: { since: TAKEN - HOUR, rev: 0, message: 20 } } },
        ],
      },
      { kind: "comingUp", day: "2026-11-09", bucket: "week:2026-11-09", items: [{ id: "promise:4", thread: thread(3), why: { kind: "promise", text: "send the deck", dueAt: TAKEN + 18 * 86_400_000, promise: { id: 4, revision: 1, dated: true } } }] },
    ],
    history: { items: [], next: null },
  },
} as unknown as DemoSnapshot;

function connect(now = new Date(2026, 11, 10, 18, 30).getTime()) {
  const server = createDemoServer(snapshot, () => now);
  const [c, s] = createMemoryTransportPair();
  server.connect(s, { clientId: "phone", origin: "renderer" });
  const client = new RpcClient(c, { defaultTimeoutMs: 500, translate });
  const events: string[] = [];
  client.on("changed", () => events.push("changed"));
  client.on("todayChanged", () => events.push("todayChanged"));
  return { client, events, tick: (ms: number) => (now += ms), now: () => now };
}

const ids = (list: { sections: { items: { id: string }[] }[] }) => list.sections.flatMap((s) => s.items.map((i) => i.id));

const zone = process.env.TZ;
afterEach(() => {
  if (zone === undefined) delete process.env.TZ;
  else process.env.TZ = zone;
});

describe("the demo's clock (plan 375)", () => {
  it("knows London's summer time as Intl does", () => {
    const fmt = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hour: "2-digit", hourCycle: "h23" });
    for (let ms = Date.UTC(2025, 0, 1); ms < Date.UTC(2028, 0, 1); ms += 5 * HOUR + 17 * 60_000) {
      expect(Number(fmt.format(ms)), new Date(ms).toISOString()).toBe(new Date(ms + londonOffset(ms)).getUTCHours());
    }
  });

  // Astra's review, 6: a zone behind London took the snapshot's day as the day before, a day off; and 12:00 in London read 5:00 AM in Chicago
  it.each(["Europe/London", "Pacific/Honolulu", "America/Chicago", "Asia/Tokyo", "Pacific/Kiritimati"])("moves it to today in %s: London's wall clock kept, days and week buckets worked out again", async (tz) => {
    process.env.TZ = tz;
    const now = new Date(2026, 11, 10, 18, 30).getTime();
    expect(daysFromSnapshot(TAKEN, now)).toBe(49);
    const { client } = connect(now);
    const list = await client.call("today.list", {});
    const pay = list.sections[0]!.items[0]!;
    expect(new Date(pay.why.dueAt!).getHours()).toBe(13);
    expect(pay.why.item!.dueDay).toBe("2026-12-10");
    expect(dayKeyOf(pay.why.dueAt!)).toBe("2026-12-10");
    expect(list.sections[0]!.day).toBe("2026-12-10");
    // 18 days on: past the days' headings, its week's Monday
    const coming = list.sections.at(-1)!;
    expect(coming.day).toBe("2026-12-28");
    expect(coming.bucket).toBe("week:2026-12-28");
  });

  it("never moves ids, revisions, counts or sizes", () => {
    expect(shiftDays({ size: 1200, id: 7 }, 49, "2026-12-10")).toEqual({ size: 1200, id: 7 });
  });
});

describe("the phone's demo server (plan 375)", () => {
  it("opening a conversation marks it read everywhere, with an exact Undo", async () => {
    const { client, events } = connect();
    const { undoId } = await client.call("threads.act", { threadIds: [1], action: "markRead" });
    expect((await client.call("threads.list", { view: "inbox" })).items.find((t) => t.id === 1)!.unread).toBe(false);
    expect((await client.call("threads.get", { threadId: 1 })).messages.every((m) => m.isRead)).toBe(true);
    expect((await client.call("today.list", {})).sections[0]!.items[0]!.thread.unread).toBe(false);
    expect(events).toContain("changed");
    await client.call("threads.undo", { undoId: undoId! });
    expect((await client.call("threads.get", { threadId: 1 })).thread.unread).toBe(true);
  });

  // Astra's review, 3: Archive's Undo put back the whole state it took, reading the conversation unread again
  it("an Undo puts back only what its act changed, and only while its act still holds it", async () => {
    const { client } = connect();
    const archived = await client.call("threads.act", { threadIds: [1], action: "archive" });
    await client.call("threads.act", { threadIds: [1], action: "markRead" });
    expect(await client.call("threads.undo", { undoId: archived.undoId! })).toEqual({ restored: 1 });
    const t = (await client.call("threads.get", { threadId: 1 })).thread;
    expect(t).toMatchObject({ inInbox: true, unread: false });
    // Astra's review: archived, back, archived again: the first Archive's Undo no longer holds it
    const first = await client.call("threads.act", { threadIds: [2], action: "archive" });
    await client.call("threads.act", { threadIds: [2], action: "moveToInbox" });
    await client.call("threads.act", { threadIds: [2], action: "archive" });
    expect(await client.call("threads.undo", { undoId: first.undoId! })).toEqual({ restored: 0 });
    expect((await client.call("threads.get", { threadId: 2 })).thread.inInbox).toBe(false);
    // nothing to change, nothing to undo
    expect(await client.call("threads.act", { threadIds: [1], action: "markRead" })).toEqual({ affected: 0, undoId: null });
  });

  it("Done takes a row to Earlier and out of the count; Undo puts it back where it was", async () => {
    const { client, events } = connect();
    const { undoId } = await client.call("dated.act", { id: 7, revision: 2, action: "done" });
    let list = await client.call("today.list", {});
    expect(ids(list)).toEqual(["promise:5", "waiting:2", "promise:4"]);
    expect(list.counts).toEqual({ missed: 0, today: 0, waiting: 2, overdue: 1 });
    expect(list.history!.items[0]).toMatchObject({ id: "dated:7", outcome: "done", kind: "pay", text: "Pay the bill" });
    expect(events).toContain("todayChanged");
    await client.call("dated.undo", { undoId: undoId! });
    list = await client.call("today.list", {});
    expect(ids(list)).toEqual(["dated:7", "promise:5", "waiting:2", "promise:4"]);
    expect(list.counts).toEqual(snapshot.today.counts);
    expect(list.history!.items).toEqual([]);
    // an act at a revision that's gone is refused
    await expect(client.call("dated.act", { id: 7, revision: 1, action: "done" })).rejects.toMatchObject({ code: "STALE" });
  });

  // Astra's review, 7: overdue was only ever capped by waiting, never taken down with its own row
  it("counts what's shown: Done on the overdue promise takes it out of waiting and overdue", async () => {
    const { client } = connect();
    expect((await client.call("today.list", {})).counts).toEqual(snapshot.today.counts);
    await client.call("followups.act", { id: 5, revision: 1, action: "done" });
    expect((await client.call("today.list", {})).counts).toEqual({ missed: 0, today: 1, waiting: 1, overdue: 0 });
  });

  it("Later puts a row in Coming up on its day; Remove on a waiting row leaves no line in Earlier", async () => {
    const { client } = connect();
    const until = new Date(2026, 11, 12, 9, 0).getTime();
    const later = await client.call("followups.act", { id: 4, revision: 1, action: "later", dueAt: until });
    let list = await client.call("today.list", {});
    const moved = list.sections.find((s) => s.items.some((i) => i.id === "promise:4"))!;
    expect(moved).toMatchObject({ kind: "comingUp", day: "2026-12-12" });
    expect(moved.items[0]!.why.back).toBe(until);
    const since = list.sections.find((s) => s.part === "waiting")!.items[1]!.why.reply!.since;
    const removed = await client.call("today.waitingAct", { threadId: 2, since, message: 20, rev: 0, action: "remove" });
    list = await client.call("today.list", {});
    expect(ids(list)).toEqual(["dated:7", "promise:5", "promise:4"]);
    expect(list.counts.waiting).toBe(1);
    expect(list.history!.items).toEqual([]);
    await client.call("today.waitingUndo", { undoId: removed.undoId });
    await client.call("followups.undo", { undoId: later.undoId! });
    list = await client.call("today.list", {});
    expect(ids(list)).toEqual(["dated:7", "promise:5", "waiting:2", "promise:4"]);
    expect(list.sections.find((s) => s.day === "2026-12-12")).toBeUndefined();
    // Later is a time ahead
    await expect(client.call("dated.act", { id: 7, revision: 2, action: "later", until: 1 })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  // Astra's review, 5: a row put off never came back
  it("a row put off comes back to its own place, and its count, when its time comes", async () => {
    const { client, tick, now } = connect();
    await client.call("dated.act", { id: 7, revision: 2, action: "later", until: now() + HOUR });
    let list = await client.call("today.list", {});
    expect(list.sections.find((s) => s.kind === "comingUp" && s.items.some((i) => i.id === "dated:7"))).toBeDefined();
    expect(list.counts.today).toBe(0);
    tick(2 * HOUR);
    list = await client.call("today.list", {});
    expect(list.sections[0]!.items.map((i) => i.id)).toEqual(["dated:7"]);
    expect(list.counts).toEqual(snapshot.today.counts);
  });

  // Astra's review, 2: an old Undo spliced whatever row it found, or the wrong one
  it("an Undo whose act was replaced since is refused, and the newer act's Undo puts back what it replaced", async () => {
    const { client, tick, now } = connect();
    const later = await client.call("dated.act", { id: 7, revision: 2, action: "later", until: now() + HOUR });
    tick(2 * HOUR);
    // Astra's review: an act at the revision drawn before the last one is refused
    await expect(client.call("dated.act", { id: 7, revision: 2, action: "done" })).rejects.toMatchObject({ code: "STALE" });
    const revision = (await client.call("today.list", {})).sections[0]!.items[0]!.why.item!.revision;
    expect(revision).toBe(3);
    const done = await client.call("dated.act", { id: 7, revision, action: "done" });
    await expect(client.call("dated.undo", { undoId: later.undoId! })).rejects.toMatchObject({ code: "STALE", message: "This item changed in the meantime. Look at it again." });
    await client.call("dated.undo", { undoId: done.undoId! });
    const list = await client.call("today.list", {});
    // back as it was before Done: its Later over, in its own place
    expect(list.sections[0]!.items.map((i) => i.id)).toEqual(["dated:7"]);
    expect(list.history!.items).toEqual([]);
    // the refused Undo wasn't spent: its act is the row's again, so it runs now (Astra's review)
    await client.call("dated.undo", { undoId: later.undoId! });
    expect((await client.call("today.list", {})).sections[0]!.items[0]!.why.item!.revision).toBe(6);
  });

  // Astra's review, 1 and 8: Archive all took newsletters read since, and Not a newsletter left the digest's numbers behind
  it("the newsletters' rows follow the threads: Archive all takes only what's unread now; Not a newsletter takes a sender's rows out", async () => {
    const { client } = connect();
    let digest = (await client.call("today.list", {})).digest!;
    expect(digest).toMatchObject({ liveIds: [5], readIds: [6] });
    await client.call("threads.act", { threadIds: [5], action: "markRead" });
    digest = (await client.call("today.list", {})).digest!;
    expect(digest).toMatchObject({ liveIds: [], readIds: [5, 6] });
    await client.call("threads.act", { threadIds: [5], action: "markUnread" });
    const archived = await client.call("today.digestArchive", { items: digest.items.map((i) => ({ threadId: i.threadId, messageId: i.messageId, lastDate: i.lastDate, messageCount: i.messageCount })) });
    expect(archived).toMatchObject({ archived: 1, archivedIds: [5], spared: 1 });
    expect((await client.call("today.list", {})).digest).toMatchObject({ liveIds: [], readIds: [6] });
    await client.call("threads.undo", { undoId: archived.undoId! });
    expect((await client.call("today.list", {})).digest).toMatchObject({ liveIds: [5], readIds: [6] });

    // Astra's review: Archive all on a list drawn before a sender was said not to be a newsletter leaves theirs alone
    const drawn = (await client.call("today.list", {})).digest!.items.map((i) => ({ threadId: i.threadId, messageId: i.messageId, lastDate: i.lastDate, messageCount: i.messageCount }));
    await client.call("today.notNewsletter", { senders: [{ email: "p5@x.example", name: "Person 5" }] });
    expect(await client.call("today.digestArchive", { items: [...drawn, ...drawn] })).toMatchObject({ archived: 0, spared: 2 });
    expect((await client.call("threads.get", { threadId: 5 })).thread.inInbox).toBe(true);
    await client.call("today.newsletterAgain", { email: "p5@x.example" });

    const { added } = await client.call("today.notNewsletter", { senders: [{ email: "P6@x.example", name: "Person 6" }] });
    digest = (await client.call("today.list", {})).digest!;
    expect(digest.items.map((i) => i.threadId)).toEqual([5]);
    expect(digest.readIds).toEqual([]);
    // an Undo names its own entry
    expect(await client.call("today.newsletterAgain", { email: "p6@x.example", id: "another" })).toEqual({ removed: null });
    expect(await client.call("today.newsletterAgain", { email: "p6@x.example", id: added[0]!.id })).toEqual({ removed: added[0] });
    expect((await client.call("today.list", {})).digest!.items).toHaveLength(2);
  });

  // Astra's review, 11: every Undo was kept for good
  it("keeps the last Undos only", async () => {
    const { client } = connect();
    const first = await client.call("threads.act", { threadIds: [3], action: "markRead" });
    for (let i = 0; i < UNDOS_KEPT; i++) await client.call("threads.act", { threadIds: [3], action: i % 2 ? "markRead" : "markUnread" });
    await expect(client.call("threads.undo", { undoId: first.undoId! })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  // Astra's review, 12: its failures were English only
  it("fails in the catalog's words, in the phone's language", async () => {
    const { client } = connect();
    await expect(client.call("threads.get", { threadId: 99 })).rejects.toMatchObject({ code: "NOT_FOUND", message: "That conversation no longer exists.", i18n: { key: "errors.threadGone" } });
    await expect(client.call("threads.list", { view: "sent" })).rejects.toMatchObject({ i18n: { key: "mobile.demo.notHere" } });
  });

  it("a method the demo doesn't serve fails as an unknown one", async () => {
    const { client } = connect();
    await expect(client.call("counts.get", {})).rejects.toMatchObject({ code: "UNKNOWN_METHOD" });
  });
});
