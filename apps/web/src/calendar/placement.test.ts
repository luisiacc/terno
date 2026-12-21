import { dayLayout } from "@terno/client/calendar/view";
import type { CalendarInstance } from "@terno/core";
import { describe, expect, it } from "vitest";
import { placeBlocks } from "./placement";

const DAY = new Date(2026, 9, 20).getTime();
const at = (h: number, m = 0) => DAY + (h * 60 + m) * 60_000;
const event = (id: number, from: number, to: number): CalendarInstance => ({ eventId: id, occurrenceKey: "", calendarId: 1, startMs: from, endMs: to, allDay: false, title: `e${id}`, location: null, status: "confirmed", myAnswer: null, busy: true, recurring: false });
const placed = (...events: CalendarInstance[]) => Object.fromEntries(placeBlocks(dayLayout(events, DAY)).map((p) => [p.instance.eventId, [p.left, p.width, p.height]]));

describe("Week and Day collision columns", () => {
  it("Day leaves the foot of both overlapping events in reach", () => {
    const items = dayLayout([event(1, at(15), at(16)), event(2, at(15, 30), at(16, 30))], DAY);
    expect(placeBlocks(items).map((p) => [p.left, p.width, p.height])).toEqual([[0, 50, 60], [50, 50, 60]]);
  });

  it("gives every short target 24 pixels of clearance without intercepting its neighbor", () => {
    const events = [event(1, at(8), at(8, 15)), event(2, at(9), at(9, 15)), event(3, at(9, 15), at(9, 30))];
    const blocks = placeBlocks(dayLayout(events, DAY, 30));
    expect(blocks.map((b) => b.height)).toEqual([30, 30, 30]);
    expect(blocks.map((b) => b.width)).toEqual([100, 50, 50]);
  });

  it("a lone event has the whole width", () => {
    expect(placed(event(1, at(9), at(10)))).toEqual({ 1: [0, 100, 60] });
  });

  it("keeps even deeply staggered starts separate until each event ends", () => {
    const items = Array.from({ length: 5 }, (_, n) => event(n, at(8 + n), at(14)));
    expect(placeBlocks(dayLayout(items, DAY)).map((p) => [p.left, p.width])).toEqual([[0, 20], [20, 20], [40, 20], [60, 20], [80, 20]]);
  });

  it("uses adjacent free space without crossing an event that starts later", () => {
    const items = [event(1, at(8), at(13)), event(2, at(9), at(10)), event(3, at(9), at(11)), event(4, at(10), at(11)), event(5, at(11), at(12))];
    const blocks = placeBlocks(dayLayout(items, DAY));
    expect(blocks.map((b) => b.width)).toEqual([100 / 3, 100 / 3, 100 / 3, 100 / 3, 200 / 3]);
  });

  it("ones that start together (under half an hour apart) go side by side", () => {
    expect(placed(event(1, at(15), at(16)), event(2, at(15, 15), at(16)))).toEqual({ 1: [0, 50, 60], 2: [50, 50, 45] });
  });

  it("one after another's end isn't indented", () => {
    expect(placed(event(1, at(9), at(10)), event(2, at(10), at(11)))).toEqual({ 1: [0, 100, 60], 2: [0, 100, 60] });
  });
});
