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

  it("paints quarter hours at scale and limits click padding to free space", () => {
    const events = [event(1, at(8), at(8, 15)), event(2, at(9), at(9, 15)), event(3, at(9, 15), at(9, 30)),
      event(4, at(9, 31), at(9, 46)), event(5, at(10), at(11))];
    const blocks = placeBlocks(dayLayout(events, DAY, 0));
    expect(blocks.map((b) => b.height)).toEqual([15, 15, 15, 15, 60]);
    expect(blocks.every((b) => b.width === 100)).toBe(true);
    expect(blocks[0]).toMatchObject({ hitAbove: 6, hitBelow: 6 });
    expect(blocks[1]).toMatchObject({ hitAbove: 12, hitBelow: 0 });
    expect(blocks[2]).toMatchObject({ hitAbove: 0, hitBelow: 0.4 });
    expect(blocks[3]).toMatchObject({ hitAbove: 0.4, hitBelow: 5.6 });
  });

  it("uses the gaps above and below concurrent meetings in each lane", () => {
    const trio = [1, 2, 3].map((id) => event(id, at(9), at(9, 15)));
    const alone = placeBlocks(dayLayout(trio, DAY));
    expect(alone.map((b) => [b.hitAbove, b.hitBelow])).toEqual([[6, 6], [6, 6], [6, 6]]);
    const followed = placeBlocks(dayLayout([...trio, event(4, at(9, 15), at(10))], DAY));
    expect(followed.slice(0, 3).every((b) => b.hitAbove === 12 && b.hitBelow === 0)).toBe(true);
  });

  it("keeps a full-width target out of the latest ending lane", () => {
    const events = [event(1, at(9), at(10)), event(2, at(9, 30), at(9, 45)), event(3, at(10), at(10, 15))];
    expect(placeBlocks(dayLayout(events, DAY))[2]).toMatchObject({ hitAbove: 0, hitBelow: 12 });
  });

  it("keeps sub-quarter starts and midnight fragments on their own intervals", () => {
    const events = [event(1, at(8), at(8, 5)), event(2, at(8, 5), at(8, 10)), event(3, at(23, 57), at(24, 5))];
    const blocks = placeBlocks(dayLayout(events, DAY, 0));
    expect(blocks.map((b) => [b.top, b.height, b.width])).toEqual([[480, 5, 100], [485, 5, 100], [1437, 3, 100]]);
    expect(blocks[2]!.hitBelow).toBe(0);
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
