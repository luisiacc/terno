import type { TodayTask } from "@terno/client/dated";
import type { DatedRow } from "@terno/core";
import { describe, expect, it } from "vitest";
import type { ReaderItem } from "~/lib/reader-items";
import { calendarItemOf, datedSpan } from "./items";

describe("a dated item in the calendar (plan 475 §6.2)", () => {
  it("a time the mail gave: an hour from it; a day alone: that whole local day", () => {
    const at = new Date(2027, 2, 4, 14, 30).getTime();
    expect(datedSpan({ dueDay: "2027-03-04", dueAt: at, timed: true })).toEqual({ startMs: at, endMs: at + 3_600_000, allDay: false });
    expect(datedSpan({ dueDay: "2027-03-04", dueAt: at, timed: false })).toEqual({ startMs: new Date(2027, 2, 4).getTime(), endMs: new Date(2027, 2, 5).getTime(), allDay: true });
    expect(datedSpan({ dueDay: "nope", dueAt: at, timed: false })).toBeNull();
  });

  it("only an open item with a day is offered: no ask, no alert without a day, no promise, no waiting conversation", () => {
    const dated = (dated: boolean): TodayTask => ({ kind: "dated", item: { id: 7, revision: 0, kind: "pay", dueDay: "2027-03-04", timed: false, dated }, when: null, due: null, dueAt: 0 });
    expect(calendarItemOf({ task: dated(true) })).toBe(7);
    expect(calendarItemOf({ task: dated(false) })).toBeNull();
    expect(calendarItemOf({ task: { kind: "promise", id: 3, revision: 0, when: null, due: null } })).toBeNull();
    expect(calendarItemOf({ task: { kind: "waiting", threadId: 1, since: 0, message: 1, rev: 0, name: "Ana", noDay: true } })).toBeNull();
    const line = (open: boolean, isDated: boolean) => ({ key: "dated:9", ref: { source: "dated", id: 9 }, open, missed: false, dueAt: 0, source: "dated", row: { id: 9, dated: isDated } as DatedRow }) as ReaderItem;
    expect(calendarItemOf({ item: line(true, true) })).toBe(9);
    expect(calendarItemOf({ item: line(false, true) })).toBeNull();
    expect(calendarItemOf({ item: line(true, false) })).toBeNull();
  });
});
