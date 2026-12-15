import { describe, expect, it } from "vitest";
import { addUnits, countsFor, relativeDay, withUnit } from "./relative-day";

// local time throughout, as the picker's days are
const local = (y: number, m: number, d: number, h = 0) => new Date(y, m - 1, d, h);
const show = (d: Date) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;

describe("addUnits (plan 469)", () => {
  it("days, weeks, months and years from any moment of today, at midnight", () => {
    const now = local(2026, 12, 15, 9);
    expect(show(addUnits(now, 2, "day"))).toBe("2026-12-17 0:00");
    expect(show(addUnits(now, 2, "week"))).toBe("2026-12-29 0:00");
    expect(show(addUnits(now, 2, "month"))).toBe("2027-2-15 0:00");
    expect(show(addUnits(now, 2, "year"))).toBe("2028-12-15 0:00");
  });

  it("a month or year past a shorter month's end lands on its last day", () => {
    expect(show(addUnits(local(2027, 1, 31), 1, "month"))).toBe("2027-2-28 0:00");
    expect(show(addUnits(local(2028, 1, 31), 1, "month"))).toBe("2028-2-29 0:00");
    expect(show(addUnits(local(2026, 10, 31), 1, "month"))).toBe("2026-11-30 0:00");
    expect(show(addUnits(local(2028, 2, 29), 1, "year"))).toBe("2029-2-28 0:00");
  });

  it("across a DST change, still midnight", () => {
    // whichever zone the run has, the constructor keeps local fields
    expect(show(addUnits(local(2026, 3, 7), 2, "day"))).toBe("2026-3-9 0:00");
    expect(show(addUnits(local(2026, 10, 30), 1, "week"))).toBe("2026-11-6 0:00");
  });
});

describe("relativeDay (plan 469)", () => {
  const today = local(2026, 12, 15, 14);

  it("in the unit last chosen when the day is a whole number of them", () => {
    expect(relativeDay(today, local(2026, 12, 29), "week")).toEqual({ count: 2, unit: "week" });
    expect(relativeDay(today, local(2027, 3, 15), "month")).toEqual({ count: 3, unit: "month" });
    expect(relativeDay(today, local(2028, 12, 15), "year")).toEqual({ count: 2, unit: "year" });
  });

  it("otherwise in days, however far", () => {
    expect(relativeDay(today, local(2026, 12, 29), "day")).toEqual({ count: 14, unit: "day" });
    expect(relativeDay(today, local(2026, 12, 25), "week")).toEqual({ count: 10, unit: "day" });
    expect(relativeDay(today, local(2027, 1, 29), "month")).toEqual({ count: 45, unit: "day" });
    // past the unit's list: in days
    expect(relativeDay(today, local(2032, 12, 15), "year")).toEqual({ count: 2192, unit: "day" });
  });

  it("a clamped month reads back as that month", () => {
    expect(relativeDay(local(2027, 1, 31), local(2027, 2, 28), "month")).toEqual({ count: 1, unit: "month" });
  });

  it("today and before read as nothing", () => {
    expect(relativeDay(today, local(2026, 12, 15), "day")).toBeNull();
    expect(relativeDay(today, local(2026, 12, 14), "week")).toBeNull();
  });

  it("whole days across a DST change", () => {
    expect(relativeDay(local(2026, 3, 7, 23), local(2026, 3, 9), "day")).toEqual({ count: 2, unit: "day" });
    expect(relativeDay(local(2026, 10, 31, 1), local(2026, 11, 7), "week")).toEqual({ count: 1, unit: "week" });
  });
});

describe("countsFor and withUnit (plan 469)", () => {
  it("each unit's list; a far day's count is added", () => {
    expect(countsFor("day")).toHaveLength(31);
    expect(countsFor("week").at(-1)).toBe(12);
    expect(countsFor("year")).toEqual([1, 2, 3, 4, 5]);
    expect(countsFor("day", 45).at(-1)).toBe(45);
    expect(countsFor("day", 20)).toHaveLength(31);
  });

  it("another unit keeps the count, capped there; from today, one", () => {
    expect(withUnit({ count: 20, unit: "day" }, "year")).toEqual({ count: 5, unit: "year" });
    expect(withUnit({ count: 3, unit: "week" }, "month")).toEqual({ count: 3, unit: "month" });
    expect(withUnit(null, "week")).toEqual({ count: 1, unit: "week" });
  });

  it("the unit shown chosen again moves nothing: a far day in days stays (Codex review)", () => {
    expect(withUnit({ count: 45, unit: "day" }, "day")).toBeNull();
  });
});
