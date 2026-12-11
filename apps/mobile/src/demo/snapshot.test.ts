import { readFileSync } from "node:fs";
import { DATED_KINDS, type ThreadDetail, type TodayList } from "@terno/core";
import type { ThreadPage } from "@terno/core/rpc";
import { describe, expect, it } from "vitest";

/** Plan 375 §2: the phone's demo data (scripts/demo-snapshot.ts) holds everything "What matters" can show. */
interface Snapshot {
  version: 1;
  now: number;
  today: TodayList;
  inbox: ThreadPage;
  threads: Record<string, ThreadDetail>;
}

const snapshot = JSON.parse(readFileSync(new URL("./snapshot.json", import.meta.url), "utf8")) as Snapshot;
const { today, inbox, threads } = snapshot;
const rows = today.sections.flatMap((section) => section.items.map((item) => ({ section, item })));

describe("the demo snapshot (plan 375)", () => {
  it("is this version, at its fixed clock, as the list answered it", () => {
    expect(snapshot.version).toBe(1);
    expect(today.now).toBe(snapshot.now);
    expect(inbox.items.length).toBeGreaterThan(20);
  });

  it("has an open item of every dated kind", () => {
    const kinds = new Set(rows.flatMap(({ item }) => (item.why.item ? [item.why.item.kind] : [])));
    expect([...DATED_KINDS].filter((k) => !kinds.has(k))).toEqual([]);
  });

  it("has promises with a day and without, a broken one, conversations waiting on you, Missed, days ahead and Coming up", () => {
    const promises = rows.filter(({ item }) => item.why.kind === "promise");
    expect(promises.some(({ item }) => item.why.promise?.dated !== false)).toBe(true);
    expect(promises.some(({ item }) => item.why.promise?.dated === false)).toBe(true);
    // broken: the day it said first is past (Waiting on you's overdue)
    expect(promises.some(({ item }) => item.why.promise?.said)).toBe(true);
    expect(today.counts.overdue).toBeGreaterThanOrEqual(1);
    expect(rows.filter(({ item }) => item.why.kind === "waiting").length).toBeGreaterThanOrEqual(2);
    expect(rows.some(({ section }) => section.kind === "missed")).toBe(true);
    expect(rows.some(({ section }) => section.kind === "day")).toBe(true);
    expect(rows.some(({ section }) => section.kind === "comingUp")).toBe(true);
    // put off with Later: Coming up says when it's back
    expect(rows.some(({ section, item }) => section.kind === "comingUp" && item.why.back)).toBe(true);
  });

  it("has the newsletters digest, ready, each with its line", () => {
    expect(today.digest?.state).toBe("ready");
    expect(today.digest?.items.length).toBeGreaterThanOrEqual(4);
    expect(today.digest?.items.every((i) => i.line)).toBe(true);
  });

  it("has Earlier with done, dismissed and over, and a waiting conversation marked Done", () => {
    const outcomes = new Set(today.history?.items.map((i) => i.outcome));
    for (const outcome of ["done", "dismissed", "over"] as const) expect(outcomes).toContain(outcome);
    expect(today.history?.items.some((i) => i.kind === "waiting" && i.outcome === "done")).toBe(true);
  });

  it("has every conversation the lists name, with its messages", () => {
    const named = [...inbox.items.map((t) => t.id), ...rows.map(({ item }) => item.thread.id), ...(today.history?.items.map((i) => i.thread.id) ?? []), ...(today.digest?.items.map((i) => i.threadId) ?? [])];
    expect(named.filter((id) => threads[id]?.thread.id !== id)).toEqual([]);
    expect(Object.values(threads).every((t) => t.messages.length > 0)).toBe(true);
  });
});
