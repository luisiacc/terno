import { dayLayout } from "@terno/client/calendar/view";
import type { CalendarInstance } from "@terno/core";
import { describe, expect, it } from "vitest";
import { placeBlocks } from "./placement";

const DAY = new Date(2026, 9, 20).getTime();
const at = (h: number, m = 0) => DAY + (h * 60 + m) * 60_000;
const event = (id: number, from: number, to: number): CalendarInstance => ({ eventId: id, occurrenceKey: "", calendarId: 1, startMs: from, endMs: to, allDay: false, title: `e${id}`, location: null, status: "confirmed", myAnswer: null, busy: true, recurring: false });
const placed = (...events: CalendarInstance[]) => Object.fromEntries(placeBlocks(dayLayout(events, DAY)).map((p) => [p.instance.eventId, [p.left, p.width, p.clear]]));

describe("plan 475: Week's blocks across a day", () => {
  it("Day leaves the foot of both overlapping events in reach", () => {
    const items = dayLayout([event(1, at(15), at(16)), event(2, at(15, 30), at(16, 30))], DAY);
    expect(placeBlocks(items, true).map((p) => [p.left, p.width, p.clear])).toEqual([[0, 50, 60], [50, 50, 60]]);
  });

  it("a lone event has the whole width", () => {
    expect(placed(event(1, at(9), at(10)))).toEqual({ 1: [0, 100, 60] });
  });

  it("one starting half an hour or more into another stacks over it, indented, so both titles read (the one under keeps its time on its title's line)", () => {
    expect(placed(event(1, at(15), at(16)), event(2, at(15, 30), at(16, 30)))).toEqual({ 1: [0, 100, 30], 2: [20, 80, 60] });
    // a third over both steps in again
    expect(placed(event(1, at(9), at(12)), event(2, at(10), at(12)), event(3, at(11), at(12)))).toEqual({ 1: [0, 100, 60], 2: [20, 80, 60], 3: [40, 60, 60] });
  });

  it("ones that start together (under half an hour apart) go side by side", () => {
    expect(placed(event(1, at(15), at(16)), event(2, at(15, 15), at(16)))).toEqual({ 1: [0, 50, 60], 2: [50, 50, 45] });
  });

  it("one after another's end isn't indented", () => {
    expect(placed(event(1, at(9), at(10)), event(2, at(10), at(11)))).toEqual({ 1: [0, 100, 60], 2: [0, 100, 60] });
  });
});
