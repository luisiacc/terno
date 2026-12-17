import { dayDate } from "@terno/client/calendar/view";
import { expect, it } from "vitest";
import { eventDates } from "./event-date-picker";

const dates = (zone: string, now: string) => Object.values(
  eventDates({ kind: "zoned", local: "2026-10-22T10:15", zone }, Date.parse(now)),
).map((d) => dayDate(d.getTime()));

it("bases shortcuts on the field's date, including year boundaries and shorter months", () => {
  const now = "2027-01-01T03:00Z";
  expect(dates("America/Los_Angeles", now)).toEqual(["2026-12-31", "2027-01-01", "2027-01-07", "2027-01-14", "2027-01-31"]);
  expect(dates("Asia/Tokyo", now)[0]).toBe("2027-01-01");
  expect(dates("UTC", "2028-01-31T23:59Z")[4]).toBe("2028-02-29");
  expect(dates("UTC", "2027-01-31T12:00Z")[4]).toBe("2027-02-28");
});

it("uses civil days across a clock change and the device date for all-day and floating times", () => {
  expect(dates("America/New_York", "2026-11-01T04:30Z")).toEqual(["2026-11-01", "2026-11-02", "2026-11-08", "2026-11-15", "2026-12-01"]);
  const now = new Date(2026, 11, 31, 23, 59).getTime();
  for (const time of [{ kind: "date", date: "2026-08-04" }, { kind: "floating", local: "2026-08-04T01:00" }] as const)
    expect(eventDates(time, now).tomorrow).toEqual(new Date(2027, 0, 1));
});
