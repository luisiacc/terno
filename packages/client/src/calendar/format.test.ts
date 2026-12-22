import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import es from "@terno/i18n/locales/es";
import { afterAll, describe, expect, it } from "vitest";
import { dayShort, freeTimeText, openingTime, eventDetails, eventWhen, timeText, weekdayNarrow } from "./format";

it("keeps day periods consistent on event labels", () => {
  const at = +new Date(2027, 2, 3, 15, 5);
  setLocale("en", en);
  expect(timeText(at)).toBe("3:05 PM");
  expect(timeText(at - 5 * 60_000)).toBe("3:00 PM");
  setLocale("es", es);
  expect(timeText(at)).toBe("15:05");
  setLocale("en", en);
});

/** Plan 475 stage 5: the phone's week strip names each day by its letter, in the app's language. */
describe("weekdayNarrow", () => {
  afterAll(() => setLocale("en", en));
  it("a day's letter, in the app's language", () => {
    const wednesday = new Date(2027, 2, 3).getTime();
    setLocale("en", en);
    expect(weekdayNarrow(wednesday)).toBe("W");
    setLocale("es", es);
    expect(weekdayNarrow(wednesday)).toBe("X");
  });
});


describe("details copied from Calendar", () => {
  afterAll(() => setLocale("en", en));
  it("preserves all-day dates and excludes the first day after the event", () => {
    setLocale("en", en);
    const day = { title: "Festival", allDay: true, startMs: Date.UTC(2027, 2, 1), endMs: Date.UTC(2027, 2, 2), location: "Studio A" };
    expect(eventDetails(day)).toBe("Festival\nMonday, March 1, 2027, All day\nStudio A");
    setLocale("es", es);
    expect(eventDetails({ ...day, endMs: Date.UTC(2027, 2, 4) })).toMatch(/1.*3.*2027, Todo el día/);
  });
  it("includes the next day's date when an appointment ends after midnight", () => {
    setLocale("en", en);
    expect(eventDetails({ title: "Flight", allDay: false, startMs: +new Date(2027, 2, 1, 23), endMs: +new Date(2027, 2, 2, 2), location: null }))
      .toMatch(/Flight\n.*Mar 1, 2027.*11:00.*Mar 2, 2027.*2:00/);
  });
});

it("shows the grid time first, retains the original zone and ends all-day ranges inclusively", () => {
  setLocale("en", en);
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone === "UTC" ? "Asia/Tokyo" : "UTC";
  const start = { kind: "zoned" as const, local: "2027-03-01T16:00", zone };
  const trip = eventWhen({ start, end: { ...start, local: "2027-03-01T17:00" }, allDay: false });
  expect(trip.scheduled).toMatch(/4:00.*5:00/);
  expect(trip.time).toContain(new Date(Date.UTC(2027, 2, 1, zone === "UTC" ? 16 : 7)).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).split(" ")[0]);
  const festival = eventWhen({ start: { kind: "date", date: "2027-03-01" }, end: { kind: "date", date: "2027-03-03" }, allDay: true });
  expect(festival.date).toMatch(/March 1.*March 2/);
  // the event's card, 300 px wide, says its days short (plan 531)
  expect(eventWhen({ start: { kind: "date", date: "2027-03-01" }, end: { kind: "date", date: "2027-03-03" }, allDay: true }, dayShort).date).toMatch(/^Mon, Mar 1.* – Tue, Mar 2/);
  expect(festival.time).toBe("All day");
});

it("distinguishes the two openings at 1:30 AM on the day the clocks go back, including in Mail", () => {
  const was = process.env.TZ;
  process.env.TZ = "America/New_York";
  try {
    setLocale("en", en);
    const first = Date.UTC(2026, 10, 1, 5, 30), second = first + 3_600_000;
    expect(openingTime(first)).toMatch(/1:30.*GMT-4/);
    expect(openingTime(second)).toMatch(/1:30.*GMT-5/);
    expect(freeTimeText({ startMs: first, endMs: second })).toMatch(/GMT-4.*GMT-5/);
  } finally {
    if (was === undefined) delete process.env.TZ;
    else process.env.TZ = was;
  }
});
