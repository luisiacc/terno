import { describe, expect, it } from "vitest";
import { DAY_MS, civilOf, dayNumber, formatDate, formatLocal, monthLength, parseDate, parseLocal, weekdayOf } from "./wall";

describe("wall-clock arithmetic", () => {
  it("day numbers agree with Date.UTC over four centuries, both ways", () => {
    for (let d = dayNumber(1900, 1, 1); d < dayNumber(2300, 1, 1); d += 13) {
      const date = new Date(d * DAY_MS);
      expect(civilOf(d)).toEqual({ year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() });
      expect(dayNumber(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate())).toBe(d);
      expect(weekdayOf(d)).toBe(date.getUTCDay());
    }
    expect(weekdayOf(dayNumber(1969, 12, 31))).toBe(3);
  });

  it("month lengths know leap years (2000 is one, 1900 and 2100 aren't)", () => {
    expect([2000, 1900, 2100, 2024, 2023].map((y) => monthLength(y, 2))).toEqual([29, 28, 28, 29, 28]);
  });

  it("parses only real wall times and dates, and formats them back", () => {
    expect(parseLocal("2024-02-29T23:59:59")).toBe(Date.UTC(2024, 1, 29, 23, 59, 59));
    for (const bad of ["2023-02-29T10:00:00", "2024-01-01T24:00:00", "2024-01-01T10:60:00", "2024-01-01T10:00:60", "2024-1-01T10:00:00", "2024-01-01 10:00:00"]) expect(parseLocal(bad), bad).toBeNull();
    expect(parseDate("2024-04-31")).toBeNull();
    expect(parseDate("2024-13-01")).toBeNull();
    expect(formatLocal(Date.UTC(1997, 8, 2, 9, 5, 7))).toBe("1997-09-02T09:05:07");
    expect(formatDate(parseDate("0099-12-31")!)).toBe("0099-12-31");
  });
});
