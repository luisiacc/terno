import type { CalendarInstance } from "@terno/core";
import { describe, expect, it } from "vitest";
import { addDays, bandLayout, dateDay, dayLayout, dayStart, onDay, snapped, stepAnchor, viewRange, weekStartFor } from "./view";

// local times, so the tests hold in any zone the machine is in
const at = (d: number, h = 0, m = 0) => new Date(2027, 0, d, h, m).getTime();
const utcDate = (d: number) => Date.UTC(2027, 0, d);
let n = 0;
const inst = (startMs: number, endMs: number, o: Partial<CalendarInstance> = {}): CalendarInstance => ({ eventId: ++n, occurrenceKey: String(startMs), calendarId: 1, startMs, endMs, allDay: false, title: `e${n}`, location: null, status: "confirmed", myAnswer: null, busy: true, recurring: false, ...o });

describe("the days a view shows (plan 475)", () => {
  it("uses whole calendar weeks even across a clock change, with a fixed phone sheet", () => {
    const feb = new Date(2027, 1, 1).getTime();
    expect(viewRange("month", feb, 1).days).toHaveLength(28);
    expect(viewRange("month", feb, 0).days).toHaveLength(35);
    expect(viewRange("month", feb, 1, true).days).toHaveLength(42);
    expect(viewRange("month", at(20), 0).days).toHaveLength(42);
    const march = viewRange("month", new Date(2026, 2, 8).getTime(), 0);
    expect(march.days).toHaveLength(35);
    expect(march.toMs).toBe(new Date(2026, 3, 5).getTime());
  });

  it("a week from its first day, a month's weeks, a day, and List's stretch", () => {
    // 6 January 2027 is a Wednesday
    const week = viewRange("week", at(6, 15), 1);
    expect(week.days.map((d) => new Date(d).getDate())).toEqual([4, 5, 6, 7, 8, 9, 10]);
    expect([week.fromMs, week.toMs]).toEqual([at(4), at(11)]);
    expect(viewRange("week", at(6), 0).days[0]).toBe(at(3));
    const month = viewRange("month", at(20), 1);
    expect(month.days).toHaveLength(35);
    expect(new Date(month.days[0]!).getDate()).toBe(28); // Monday 28 December 2026
    expect(viewRange("day", at(6, 23, 59), 1).days).toEqual([at(6)]);
    expect(viewRange("list", at(6, 9), 1).days).toHaveLength(42);
  });

  it("steps by a day, a week or a month (the 31st to the month's last day)", () => {
    expect(stepAnchor("day", at(6), -1)).toBe(at(5));
    expect(stepAnchor("week", at(6), 1)).toBe(at(13));
    expect(stepAnchor("month", at(31), 1)).toBe(new Date(2027, 1, 28).getTime());
  });

  it("whole days stay whole across a clock change", () => {
    const march = new Date(2027, 2, 27).getTime();
    expect(new Date(addDays(march, 2)).getDate()).toBe(29);
    expect(new Date(addDays(march, 2)).getHours()).toBe(0);
    expect(dayStart(new Date(2027, 2, 28, 12).getTime())).toBe(new Date(2027, 2, 28).getTime());
  });

  it("the week's first day by locale", () => {
    expect([0, 1]).toContain(weekStartFor("en-US"));
    expect(weekStartFor("es-ES")).toBe(1);
  });
});

describe("where instances land (plan 475)", () => {
  it("overlapping instances share the width; one that starts after the cluster ends takes it all", () => {
    const day = at(5);
    const a = inst(at(5, 9), at(5, 10));
    const b = inst(at(5, 9, 30), at(5, 11));
    const c = inst(at(5, 10), at(5, 10, 30));
    const d = inst(at(5, 12), at(5, 13));
    const items = dayLayout([d, c, b, a], day);
    const of = (i: CalendarInstance) => items.find((x) => x.instance === i)!;
    expect([of(a).column, of(b).column, of(c).column]).toEqual([0, 1, 0]);
    expect([of(a).columns, of(b).columns, of(c).columns, of(d).columns]).toEqual([2, 2, 2, 1]);
    expect([of(a).top, of(a).height]).toEqual([540, 60]);
  });

  it("over midnight, each day shows its part; a short one is drawn at least the step tall", () => {
    const night = inst(at(5, 22), at(6, 2));
    expect(dayLayout([night], at(5))[0]).toMatchObject({ top: 1320, height: 120, continuedAfter: true, continuedBefore: false });
    expect(dayLayout([night], at(6))[0]).toMatchObject({ top: 0, height: 120, continuedBefore: true });
    expect(dayLayout([inst(at(5, 9), at(5, 9, 5))], at(5))[0]!.height).toBe(15);
    expect(dayLayout([inst(at(5, 9), at(5, 9))], at(5))).toHaveLength(1);
  });

  it("the band: all-day dates on their days whatever the zone, a day or longer timed one too, in as few rows as fit", () => {
    const { days } = viewRange("week", at(6), 1); // 4–10 January
    const trip = inst(utcDate(5), utcDate(8), { allDay: true }); // 5, 6, 7
    const holiday = inst(utcDate(9), utcDate(10), { allDay: true });
    const flight = inst(at(6, 20), at(7, 22)); // timed, 26 h
    const meeting = inst(at(6, 9), at(6, 10));
    const band = bandLayout([meeting, holiday, flight, trip], days);
    expect(band.map((b) => [b.instance.title, b.first, b.last, b.row])).toEqual([
      [trip.title, 1, 3, 0],
      [flight.title, 2, 3, 1],
      [holiday.title, 5, 5, 0],
    ]);
    expect(dateDay(utcDate(5))).toBe(at(5));
  });

  it("a day's instances for Month and List: band ones first, then by start; an all-day end date is exclusive", () => {
    const trip = inst(utcDate(5), utcDate(7), { allDay: true });
    const late = inst(at(6, 18), at(6, 19));
    const early = inst(at(6, 8), at(6, 9));
    expect(onDay([late, early, trip], at(6)).map((i) => i.title)).toEqual([trip.title, early.title, late.title]);
    expect(onDay([trip], at(7))).toEqual([]);
  });

  it("a moment on the grid snaps to 15 minutes", () => {
    expect(snapped(at(5), 9 * 60 + 7)).toBe(at(5, 9, 0));
    expect(snapped(at(5), 9 * 60 + 8)).toBe(at(5, 9, 15));
  });
});
