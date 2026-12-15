import { DIGEST_FEED_ROW, type DigestRow, type TodayHistoryItem, type TodayItem, type TodayList, type TodaySection } from "@terno/core";
import { describe, expect, it } from "vitest";
import { comingUpCount, digestLabel, drawn, feedRows } from "./feed";

const NOW = new Date(2026, 11, 10, 9, 0).getTime();

const item = (id: string, threadId: number): TodayItem => ({ id, thread: { id: threadId, fromName: "Ana", fromEmail: "ana@x.example" }, why: { kind: "reminder", dueAt: NOW } }) as unknown as TodayItem;
const section = (kind: TodaySection["kind"], items: TodayItem[], o: Partial<TodaySection> = {}): TodaySection => ({ kind, items, ...o });
const line = (id: string, threadId: number): TodayHistoryItem => ({ id, thread: { id: threadId }, outcome: "done", kind: "pay", text: "Pay", key: { at: NOW - 1, src: 0, id: 1 } }) as unknown as TodayHistoryItem;
const issue = (threadId: number) => ({ threadId, messageId: threadId, lastDate: NOW, messageCount: 1, from: "Morning Brew", subject: "Today", line: null });
const digest = { day: "2026-12-10", state: "ready", items: [issue(90)], automated: false, liveIds: [90] } as unknown as DigestRow;

// the backend's sections in an order the feed doesn't keep: the feed puts them in its own
const list: TodayList = {
  now: NOW,
  counts: { missed: 1, today: 1, waiting: 1, overdue: 0 },
  digest,
  sections: [
    section("comingUp", [item("c", 6)], { day: "2026-12-14", bucket: "2026-12-14" }),
    section("ahead", [item("h", 5)]),
    section("today", [item("d", 4)], { day: "2026-12-11", bucket: "2026-12-11" }),
    section("today", [item("w", 3)], { part: "waiting" }),
    section("today", [item("t", 2)], { day: "2026-12-10" }),
    section("missed", [item("m", 1)]),
  ],
  history: { items: [line("x", 7), line("t", 2)], next: null },
} as unknown as TodayList;

describe("feedRows (plan 375: the desktop's and the phone's What matters)", () => {
  it("orders Missed, Today, Waiting on you, a day ahead and Ahead, then the digest and the history; Coming up only while open", () => {
    expect(feedRows(list, { comingUpOpen: false, now: NOW }).map((r) => r.id)).toEqual(["m", "t", "w", "d", "h", DIGEST_FEED_ROW, "x"]);
    const open = feedRows(list, { comingUpOpen: true, now: NOW });
    expect(open.map((r) => r.id)).toEqual(["m", "t", "w", "d", "h", DIGEST_FEED_ROW, "c", "x"]);
    expect(open.find((r) => r.id === "c")?.ahead).toBe(true);
    expect(comingUpCount(list)).toBe(1);
  });

  it("keeps a held row where it was, words only", () => {
    const before = feedRows(list, { comingUpOpen: false, now: NOW });
    const gone = { ...list, sections: list.sections.filter((s) => s.kind !== "today" || s.part !== "waiting") };
    const rows = feedRows(gone, { comingUpOpen: false, now: NOW, prior: before, held: new Set(["w"]) });
    expect(rows.map((r) => r.id)).toEqual(["m", "t", "w", "d", "h", DIGEST_FEED_ROW, "x"]);
    expect(rows[2]).toMatchObject({ id: "w", held: true });
    expect(rows[2]!.task).toBeUndefined();
  });

  it("draws the pills after the open part and the digest, before what they open", () => {
    const keys = drawn(feedRows(list, { comingUpOpen: true, now: NOW }), false).map((d) => d.type);
    expect(keys).toEqual(["item", "item", "item", "item", "item", "digest", "pills", "item", "item"]);
  });

  it("draws no digest row when a ready digest lists nothing (it said \"0 archived\" and opened an empty page)", () => {
    const empty = { ...digest, items: [], liveIds: [], readIds: [] } as DigestRow;
    expect(feedRows({ ...list, digest: empty }, { comingUpOpen: false, now: NOW }).map((r) => r.id)).toEqual(["m", "t", "w", "d", "h", "x"]);
    // still drawn while it's being made or has failed, each saying so
    for (const state of ["pending", "failed"] as const) expect(feedRows({ ...list, digest: { ...empty, state } }, { comingUpOpen: false, now: NOW }).some((r) => r.id === DIGEST_FEED_ROW)).toBe(true);
  });

  it("draws Automated mail's row only while some of it is still in the Inbox, read or not (plan 312, as the backend)", () => {
    const automated = (liveIds: number[], readIds: number[]) => feedRows({ ...list, digest: { ...digest, automated: true, items: [issue(1), issue(2)], liveIds, readIds } }, { comingUpOpen: false, now: NOW }).some((r) => r.id === DIGEST_FEED_ROW);
    expect(automated([1], [])).toBe(true);
    expect(automated([], [2])).toBe(true);
    expect(automated([], [])).toBe(false);
  });
});

describe("digestLabel", () => {
  it("counts what's in the Inbox, read or not, and else every item listed as archived", () => {
    expect(digestLabel({ ...digest, items: [issue(1), issue(2), issue(3)], liveIds: [1], readIds: [2] })).toBe("2 newsletters · today's digest");
    // read, not archived: still in the Inbox, so counted there, never as archived
    expect(digestLabel({ ...digest, items: [issue(1), issue(2)], liveIds: [], readIds: [1, 2] })).toBe("2 newsletters · today's digest");
    expect(digestLabel({ ...digest, items: [issue(1), issue(2)], liveIds: [], readIds: [] })).toBe("2 archived");
  });
});
