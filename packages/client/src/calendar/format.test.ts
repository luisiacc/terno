import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import es from "@terno/i18n/locales/es";
import { afterAll, describe, expect, it } from "vitest";
import { eventDetails, weekdayNarrow } from "./format";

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
