import { dayLayout } from "@terno/client/calendar/view";
import type { CalendarInstance } from "@terno/core";
import { describe, expect, it } from "vitest";
import { cardTop, grown, openingMinute, placeBlocks, offHours } from "./placement";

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
    expect(blocks[0]).toMatchObject({ hitAbove: 0, hitBelow: 12 });
    expect(blocks[1]).toMatchObject({ hitAbove: 12, hitBelow: 0 });
    expect(blocks[2]).toMatchObject({ hitAbove: 0, hitBelow: 0.4 });
    expect(blocks[3]).toMatchObject({ hitAbove: 0.4, hitBelow: 5.6 });
  });

  it("uses the gaps above and below concurrent meetings in each lane", () => {
    const trio = [1, 2, 3].map((id) => event(id, at(9), at(9, 15)));
    const alone = placeBlocks(dayLayout(trio, DAY));
    expect(alone.map((b) => [b.hitAbove, b.hitBelow])).toEqual([[0, 12], [0, 12], [0, 12]]);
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

describe("Week's stepped overlaps (plan 529)", () => {
  const stepped = (...events: CalendarInstance[]) => placeBlocks(dayLayout(events, DAY, 0), true).map((p) => [p.instance.eventId, p.left, p.width, p.clear]);

  it("a later start steps in and keeps its width; the earlier one knows where it's covered", () => {
    expect(stepped(event(1, at(15), at(16)), event(2, at(15, 30), at(16, 30)))).toEqual([[1, 0, 100, 30], [2, 20, 80, 60]]);
  });

  it("steps count what overlaps, not the whole group", () => {
    expect(stepped(event(1, at(9), at(10)), event(2, at(9, 30), at(12)), event(3, at(10), at(11)), event(4, at(12), at(13))))
      .toEqual([[1, 0, 100, 30], [2, 20, 80, 30], [3, 40, 60, 60], [4, 0, 100, undefined]]);
  });

  it("events that start together, or five deep, still share the width", () => {
    expect(stepped(event(1, at(15), at(16)), event(2, at(15, 15), at(16))).map((b) => b[2])).toEqual([50, 50]);
    expect(stepped(...[0, 1, 2, 3, 4].map((n) => event(n, at(8 + n), at(14)))).map((b) => b[2])).toEqual([20, 20, 20, 20, 20]);
  });

  it("a short event over a longer one grows down, never up over its title", () => {
    const [, short] = placeBlocks(dayLayout([event(1, at(9), at(11)), event(2, at(10), at(10, 15))], DAY, 0), true);
    expect(short).toMatchObject({ hitAbove: 0, hitBelow: 12 });
    expect(grown(short!)).toEqual({ above: 0, below: 8 });
  });

  it("a short event keeps its start line with another a quarter of an hour after it", () => {
    const [short] = placeBlocks(dayLayout([event(1, at(9, 30), at(9, 45)), event(2, at(10), at(11))], DAY));
    expect(grown(short!)).toEqual({ above: 0, below: 6 });
    const [, tight] = placeBlocks(dayLayout([event(1, at(8), at(9)), event(2, at(9, 30), at(9, 45)), event(3, at(9, 45), at(11))], DAY));
    expect(grown(tight!)).toEqual({ above: 6, below: 0 });
  });
});

describe("where the hours open (plan 529)", () => {
  const h = (hours: number) => hours * 60;
  it("half an hour before work, or before an earlier event", () => {
    expect(openingMinute({ room: h(12) })).toBe(h(7.5));
    expect(openingMinute({ work: { start: h(9), end: h(17) }, room: h(12) })).toBe(h(8.5));
    expect(openingMinute({ first: h(7), room: h(12) })).toBe(h(6.5));
  });
  it("a night event doesn't pull it before six", () => {
    expect(openingMinute({ first: h(1), room: h(14) })).toBe(h(5.5));
  });
  it("gives up early hours for the evening, but never the start of work", () => {
    expect(openingMinute({ first: h(6), last: h(20), room: h(13) })).toBe(h(7.5));
    expect(openingMinute({ first: h(6), last: h(22), room: h(8) })).toBe(h(7.5));
  });
  it("always shows now", () => {
    expect(openingMinute({ now: h(5), room: h(12) })).toBe(h(4));
    expect(openingMinute({ now: h(21), room: h(8) })).toBe(h(14.5));
    expect(openingMinute({ now: h(23.5), room: h(8) })).toBe(h(16));
  });
});

describe("the hours outside work (plan 529)", () => {
  const work = { enabled: true, start: 540, end: 1080 };
  it("are either side of the day's work, or all of a day off", () => {
    const day = new Date(2026, 9, 22).getTime();
    expect(offHours(work, day)).toEqual([[0, 540], [1080, 1440]]);
    expect(offHours({ ...work, enabled: false }, day)).toEqual([[0, 1440]]);
    expect(offHours(undefined, day)).toEqual([]);
  });
  it("meet the events on the day the clocks change", () => {
    const before = process.env.TZ;
    try {
      process.env.TZ = "America/New_York";
      const day = new Date(2027, 2, 14).getTime();
      const startMs = new Date(2027, 2, 14, 9).getTime();
      const event = { eventId: 1, occurrenceKey: "", calendarId: 1, startMs, endMs: startMs + 1_800_000, allDay: false } as unknown as CalendarInstance;
      expect(offHours(work, day)[0]![1]).toBeCloseTo(dayLayout([event], day)[0]!.top);
    } finally {
      if (before === undefined) delete process.env.TZ;
      else process.env.TZ = before;
    }
  });
});

describe("the card beside its block (plan 531)", () => {
  const place = { height: 280, resting: 280, reserve: 196, top: 100, foot: 1000 };
  const block = (top: number, height = 48) => ({ top, height });
  const topOf = (at: Parameters<typeof cardTop>[0]) => cardTop(at).top;
  it("is centred on it, and higher only to keep room for a section", () => {
    expect(topOf({ ...place, anchor: block(300) })).toBe(184);
    expect(topOf({ ...place, anchor: block(650) })).toBe(524);
  });
  it("never ends above its block, however low", () => {
    for (let top = 100; top <= 940; top += 10) {
      for (const height of [12, 48, 96]) {
        const bottom = topOf({ ...place, anchor: block(top, height) }) + place.resting;
        expect(bottom).toBeGreaterThanOrEqual(Math.min(place.foot, top + height));
        expect(bottom).toBeLessThanOrEqual(place.foot);
      }
    }
    expect(topOf({ ...place, anchor: block(800) })).toBe(568);
  });
  it("opens downwards, then rises once it reaches the foot", () => {
    expect(topOf({ ...place, anchor: block(800), height: 400 })).toBe(568);
    expect(topOf({ ...place, anchor: block(800), height: 476 })).toBe(524);
  });
  it("stays risen as an open section gets shorter, as far as its block lets it, and comes back once it's closed", () => {
    const { top, lift } = cardTop({ ...place, anchor: block(800), height: 520 });
    expect(top).toBe(480);
    expect(topOf({ ...place, anchor: block(800), height: 440, lift })).toBe(480);
    expect(topOf({ ...place, anchor: block(800), height: 300, lift })).toBe(548);
    expect(topOf({ ...place, anchor: block(800), height: 300, lift, leaving: true })).toBe(480);
    expect(topOf({ ...place, anchor: block(800), height: 440 })).toBe(560);
    expect(topOf({ ...place, anchor: block(800) })).toBe(568);
  });
  it("rises over a notice only when the notice would cover it", () => {
    expect(topOf({ ...place, anchor: block(800), foot: 940, clear: 1000 })).toBe(568);
    expect(topOf({ ...place, anchor: block(940), foot: 940, clear: 1000 })).toBe(660);
  });
  it("stays under the day headings beside an early or a very long block", () => {
    expect(topOf({ ...place, anchor: block(100) })).toBe(100);
    expect(topOf({ ...place, anchor: block(-400, 1000) })).toBe(100);
  });
});
