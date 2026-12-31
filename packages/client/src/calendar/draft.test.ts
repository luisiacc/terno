import type { CalendarEventDraft } from "@terno/core";
import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import { describe, expect, it } from "vitest";
import { alertChoices, alertsOfChoice, allDayToggled, endAfterDay, endBeforeStart, lastDayOf, movedStart, otherZone, repeatChoiceOf, repeatChoices, repeatOfChoice, spanOfDraft } from "./draft";

setLocale("en", en);

const zoned = (local: string, zone = "Europe/Madrid") => ({ kind: "zoned" as const, local, zone });
const date = (d: string) => ({ kind: "date" as const, date: d });

describe("an event's fields as the editors change them (plan 475)", () => {
  it.each(["Europe/Madrid", "Asia/Tokyo"])("preserves the end seconds when moving a date with end zone %s", (zone) => {
    const before = { start: zoned("2027-03-01T09:15:45"), end: zoned("2027-03-01T21:00:15", zone) };
    expect(movedStart(before, zoned("2027-03-02T09:15:45")).end).toEqual(zoned("2027-03-02T21:00:15", zone));
  });

  it("a start moved keeps the length, on the event's own clock and zone", () => {
    expect(movedStart({ start: zoned("2027-03-01T09:00"), end: zoned("2027-03-01T10:30") }, zoned("2027-03-02T14:00"))).toEqual({ start: zoned("2027-03-02T14:00"), end: zoned("2027-03-02T15:30") });
  });

  it("an all-day event moved over a change of the clocks keeps its days, and a timed one its length (Astra's review of stage 5's phone tab, #11)", () => {
    const was = process.env.TZ;
    process.env.TZ = "America/New_York";
    try {
      // New York's clocks go forward on Mar 14, 2027: its local midnights are 23 hours apart there
      expect(movedStart({ start: date("2027-03-14"), end: date("2027-03-15") }, date("2027-03-16"))).toEqual({ start: date("2027-03-16"), end: date("2027-03-17") });
      expect(movedStart({ start: date("2027-03-12"), end: date("2027-03-15") }, date("2027-03-13"))).toEqual({ start: date("2027-03-13"), end: date("2027-03-16") });
      expect(movedStart({ start: zoned("2027-03-14T01:00", "America/New_York"), end: zoned("2027-03-14T04:00", "America/New_York") }, zoned("2027-03-15T01:00", "America/New_York"))).toEqual({ start: zoned("2027-03-15T01:00", "America/New_York"), end: zoned("2027-03-15T04:00", "America/New_York") });
    } finally {
      if (was === undefined) delete process.env.TZ;
      else process.env.TZ = was;
    }
  });

  it("an end before the start is refused; an all-day end must be after its start", () => {
    expect(endBeforeStart({ start: zoned("2027-03-01T09:00"), end: zoned("2027-03-01T08:59"), allDay: false })).toBe(true);
    expect(endBeforeStart({ start: zoned("2027-03-01T09:00"), end: zoned("2027-03-01T09:00"), allDay: false })).toBe(false);
    expect(endBeforeStart({ start: date("2027-03-01"), end: date("2027-03-01"), allDay: true })).toBe(true);
    expect(endBeforeStart({ start: date("2027-03-01"), end: date("2027-03-02"), allDay: true })).toBe(false);
  });

  it("All day on covers the days it was on (a midnight end belongs to the day before); off is nine to ten on this device's clock", () => {
    expect(allDayToggled({ start: zoned("2027-03-01T22:00"), end: zoned("2027-03-02T00:00") }, true, "UTC")).toEqual({ allDay: true, start: date("2027-03-01"), end: date("2027-03-02") });
    expect(allDayToggled({ start: zoned("2027-03-01T09:00"), end: zoned("2027-03-03T10:00") }, true, "UTC")).toEqual({ allDay: true, start: date("2027-03-01"), end: date("2027-03-04") });
    expect(allDayToggled({ start: date("2027-03-01"), end: date("2027-03-02") }, false, "America/Lima")).toEqual({ allDay: false, start: zoned("2027-03-01T09:00", "America/Lima"), end: zoned("2027-03-01T10:00", "America/Lima") });
    // off again: the times it had, on the day it's on now, each in its own zone (plan 538)
    const was = { start: zoned("2027-03-01T14:30"), end: zoned("2027-03-01T15:15") };
    expect(allDayToggled({ start: date("2027-03-01"), end: date("2027-03-02") }, false, "America/Lima", was)).toEqual({ allDay: false, ...was });
    expect(allDayToggled({ start: date("2027-03-04"), end: date("2027-03-07") }, false, "UTC", was)).toEqual({ allDay: false, start: zoned("2027-03-04T14:30"), end: zoned("2027-03-06T15:15") });
    const flight = { start: zoned("2027-03-01T22:00", "America/Lima"), end: zoned("2027-03-02T14:00", "Europe/Madrid") };
    expect(allDayToggled({ start: date("2027-03-03"), end: date("2027-03-05") }, false, "UTC", flight)).toEqual({ allDay: false, start: zoned("2027-03-03T22:00", "America/Lima"), end: zoned("2027-03-04T14:00", "Europe/Madrid") });
    // days added while it was all day stay
    expect(allDayToggled({ start: date("2027-03-01"), end: date("2027-03-04") }, false, "UTC", was)).toEqual({ allDay: false, start: was.start, end: zoned("2027-03-03T15:15") });
    // taken away too, unless it would end before it starts
    const night = { start: zoned("2027-03-01T22:00"), end: zoned("2027-03-02T06:00") };
    expect(allDayToggled({ start: date("2027-03-01"), end: date("2027-03-02") }, false, "UTC", night)).toEqual({ allDay: false, ...night });
  });

  it("places a draft as its event will be: an all-day one on its own dates, wherever the device is", () => {
    const day = { allDay: true, start: date("2027-03-02"), end: date("2027-03-03") };
    for (const device of ["Europe/Madrid", "America/Lima"]) expect(spanOfDraft(day, device)).toEqual({ allDay: true, startMs: Date.UTC(2027, 2, 2), endMs: Date.UTC(2027, 2, 3) });
    expect(spanOfDraft({ allDay: false, start: zoned("2027-03-02T09:00", "Europe/Madrid"), end: zoned("2027-03-02T10:00", "Europe/Madrid") }, "America/Lima")).toEqual({ allDay: false, startMs: Date.UTC(2027, 2, 2, 8), endMs: Date.UTC(2027, 2, 2, 9) });
    expect(spanOfDraft({ allDay: false, start: zoned("2027-03-02T09:00"), end: zoned("2027-03-02T08:00") }, "UTC")).toBeNull();
  });

  it("an all-day end shows as the last day it covers, and is stored as the day after", () => {
    expect(lastDayOf(date("2027-03-01"))).toEqual(date("2027-02-28"));
    expect(endAfterDay(date("2027-02-28"))).toEqual(date("2027-03-01"));
    expect(lastDayOf(zoned("2027-03-01T10:00"))).toEqual(zoned("2027-03-01T10:00"));
  });

  it("names the zone only when it isn't this device's", () => {
    expect(otherZone({ start: zoned("2027-03-01T09:00") }, "Europe/Madrid")).toBeNull();
    expect(otherZone({ start: zoned("2027-03-01T09:00") }, "America/Lima")).toBe("Europe/Madrid");
    expect(otherZone({ start: date("2027-03-01") }, "America/Lima")).toBeNull();
  });

  it("Repeat: a rule it can't show is Custom and kept as it is; Never clears it", () => {
    const d = (repeat: CalendarEventDraft["repeat"]) => ({ repeat });
    expect(repeatChoiceOf(d(undefined), "FREQ=WEEKLY;BYDAY=MO,WE")).toBe("custom");
    expect(repeatChoiceOf(d(null), null)).toBe("never");
    expect(repeatChoiceOf(d({ freq: "monthly", interval: 1 }), null)).toBe("monthly");
    expect(repeatOfChoice("custom")).toBeUndefined();
    expect(repeatOfChoice("never")).toBeNull();
    expect(repeatOfChoice("weekly")).toEqual({ freq: "weekly", interval: 1 });
    expect(repeatChoices(false).map((c) => c.value)).toEqual(["never", "daily", "weekly", "monthly", "yearly"]);
    expect(repeatChoices(true).at(-1)).toEqual({ value: "custom", label: "Custom" });
  });

  it("Alert: none is no alert; the rest in minutes before, said in words", () => {
    expect(alertsOfChoice(-1)).toEqual([]);
    expect(alertsOfChoice(0)).toEqual([0]);
    expect(alertChoices().map((c) => c.label)).toEqual(["None", "At the time", "5 minutes before", "10 minutes before", "15 minutes before", "30 minutes before", "1 hour before", "1 day before"]);
  });
});

it("compares a flight by instant and keeps its elapsed time when the clocks change in only one city", () => {
  const flight = { start: zoned("2027-03-01T10:00", "Europe/London"), end: zoned("2027-03-01T09:00", "America/New_York") };
  expect(endBeforeStart({ ...flight, allDay: false })).toBe(false);
  expect(endBeforeStart({ start: flight.end, end: flight.start, allDay: false })).toBe(true);
  expect(movedStart(flight, zoned("2027-03-16T10:00", "Europe/London")).end).toEqual(zoned("2027-03-16T10:00", "America/New_York"));
});
