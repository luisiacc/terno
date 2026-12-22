import type { CalendarInstance } from "@terno/core";
import { describe, expect, it } from "vitest";
import { pairEvents } from "./pair-events";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** a time makes its key, as the backend's does */
const at = (eventId: number, startMs: number, more: Partial<CalendarInstance> = {}): CalendarInstance =>
  ({ eventId, occurrenceKey: `k${startMs}`, startMs, endMs: startMs + HOUR, allDay: false, title: `E${eventId}`, ...more }) as CalendarInstance;
const starts = ({ moved, gone, came }: ReturnType<typeof pairEvents>) => ({ moved: moved.map(([a, b]) => [a.startMs, b.startMs]), gone: gone.map((i) => i.startMs), came: came.map((i) => i.startMs) });
const STILL = { moved: [], gone: [], came: [] };

describe("which event is which between two reads (plan 535)", () => {
  it("the same events again, renamed or not: nothing moves", () => {
    expect(starts(pairEvents([at(1, 0), at(2, HOUR)], [at(2, HOUR, { title: "Other" }), at(1, 0)]))).toEqual(STILL);
  });

  it("a single event moved or made longer, its key with it", () => {
    expect(starts(pairEvents([at(1, 0), at(2, HOUR)], [at(1, 5 * HOUR), at(2, HOUR)]))).toEqual({ ...STILL, moved: [[0, 5 * HOUR]] });
    expect(pairEvents([at(1, 0)], [at(1, 0, { endMs: 2 * HOUR })]).moved).toHaveLength(1);
  });

  it("a whole series an hour later: each occurrence to its own day", () => {
    const week = [0, 1, 2].map((d) => at(1, d * DAY));
    expect(starts(pairEvents(week, week.map((i) => at(1, i.startMs + HOUR)).reverse())).moved).toEqual([[0, HOUR], [DAY, DAY + HOUR], [2 * DAY, 2 * DAY + HOUR]]);
  });

  it("a daily series a day later keeps most of its keys: its first goes and its last comes, none crosses the week", () => {
    expect(starts(pairEvents([at(1, 0), at(1, DAY)], [at(1, DAY), at(1, 2 * DAY)]))).toEqual({ moved: [], gone: [0], came: [2 * DAY] });
  });

  it("one occurrence moved keeps its key", () => {
    expect(starts(pairEvents([at(1, 0), at(1, DAY)], [at(1, 3 * HOUR, { occurrenceKey: "k0" }), at(1, DAY)]))).toEqual({ ...STILL, moved: [[0, 3 * HOUR]] });
  });

  it("deleted, and brought back; a calendar's events with it", () => {
    expect(starts(pairEvents([at(1, 0), at(2, HOUR)], [at(2, HOUR)]))).toEqual({ ...STILL, gone: [0] });
    expect(starts(pairEvents([], [at(1, 0), at(2, HOUR)]))).toEqual({ ...STILL, came: [0, HOUR] });
  });

  it("a series split where its events already are: another id, nothing moves; undone, the one that went is the one that came", () => {
    expect(starts(pairEvents([at(1, 0), at(1, DAY)], [at(1, 0), at(9, DAY, { title: "E1" })]))).toEqual(STILL);
    expect(starts(pairEvents([at(9, HOUR, { title: "E1" })], [at(1, 0)]))).toEqual({ ...STILL, moved: [[HOUR, 0]] });
    // one calendar shown instead of another, each with an event of that name
    for (const hour of [0, 1]) {
      expect(starts(pairEvents([at(1, 0, { title: "Lunch", calendarId: 1 })], [at(2, hour * HOUR, { title: "Lunch", calendarId: 2 })]))).toEqual({ moved: [], gone: [0], came: [hour * HOUR] });
    }
    // two of another name aren't each other
    expect(starts(pairEvents([at(9, HOUR)], [at(1, 0)]))).toEqual({ moved: [], gone: [HOUR], came: [0] });
  });
});
