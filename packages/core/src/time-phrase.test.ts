import { describe, expect, it } from "vitest";
import { parseWhen, type ParsedWhen, type WhenAmbiguity } from "./time-phrase";

// Expectations are written with explicit offsets, so they don't lean on the zone code under test.
const NY = "America/New_York";
const MADRID = "Europe/Madrid";
const when = (phrase: string, now: string, timeZone: string, weekStartsOn?: 0 | 1) => parseWhen(phrase, { now: Date.parse(now), timeZone, weekStartsOn });
const instant = (iso: string, allDay = false): ParsedWhen => ({ kind: "instant", at: Date.parse(iso), allDay });
const ambiguous = (reason: WhenAmbiguity, iso?: string): ParsedWhen => (iso ? { kind: "ambiguous", reason, at: Date.parse(iso) } : { kind: "ambiguous", reason });

// Tuesday 15 December 2026
const TUE_NY = "2026-12-15T10:00:00-05:00";
const TUE_MADRID = "2026-12-15T08:00:00+01:00";

describe("parseWhen, English (plan 446)", () => {
  it.each([
    ["tomorrow", instant("2026-12-16T09:00:00-05:00", true)],
    ["tomorrow at 10", instant("2026-12-16T10:00:00-05:00")],
    ["Tomorrow at 10.", instant("2026-12-16T10:00:00-05:00")],
    ["tomorrow at 7pm", instant("2026-12-16T19:00:00-05:00")],
    ["@ 4pm tomorrow", instant("2026-12-16T16:00:00-05:00")],
    ["tomorrow at noon", instant("2026-12-16T12:00:00-05:00")],
    ["noon tomorrow", instant("2026-12-16T12:00:00-05:00")],
    ["tomorrow at 12 noon", instant("2026-12-16T12:00:00-05:00")],
    ["tomorrow morning", instant("2026-12-16T09:00:00-05:00")],
    ["tomorrow afternoon", instant("2026-12-16T13:00:00-05:00")],
    ["tomorrow at 10 in the morning", instant("2026-12-16T10:00:00-05:00")],
    ["the day after tomorrow", instant("2026-12-17T09:00:00-05:00", true)],
    ["tonight", instant("2026-12-15T18:00:00-05:00")],
    ["tonight at 8", instant("2026-12-15T20:00:00-05:00")],
    ["this afternoon at 3", instant("2026-12-15T15:00:00-05:00")],
    ["today at 5:30pm", instant("2026-12-15T17:30:00-05:00")],
  ])("%s", (phrase, expected) => {
    expect(when(phrase, TUE_NY, NY)).toEqual(expected);
  });

  it.each([
    ["Friday", instant("2026-12-18T09:00:00-05:00", true)],
    ["on Friday", instant("2026-12-18T09:00:00-05:00", true)],
    ["fri", instant("2026-12-18T09:00:00-05:00", true)],
    ["Friday 9am", instant("2026-12-18T09:00:00-05:00")],
    ["Friday at 9", instant("2026-12-18T09:00:00-05:00")],
    ["Friday 10:30 a.m.", instant("2026-12-18T10:30:00-05:00")],
    ["this Friday", instant("2026-12-18T09:00:00-05:00", true)],
    ["this coming Friday", instant("2026-12-18T09:00:00-05:00", true)],
    ["Friday next week", instant("2026-12-25T09:00:00-05:00", true)],
    // the coming Friday is this week's: "next" could mean either
    ["next Friday", ambiguous("day", "2026-12-25T09:00:00-05:00")],
    // said on a Tuesday, the next Tuesday is next week's either way
    ["next Tuesday", instant("2026-12-22T09:00:00-05:00", true)],
    // a bare weekday said on that day: today or a week on?
    ["Tuesday", ambiguous("day", "2026-12-22T09:00:00-05:00")],
    ["Monday", instant("2026-12-21T09:00:00-05:00", true)],
    ["next week", instant("2026-12-21T09:00:00-05:00", true)],
    ["next week at 2pm", instant("2026-12-21T14:00:00-05:00")],
  ])("%s", (phrase, expected) => {
    expect(when(phrase, TUE_NY, NY)).toEqual(expected);
  });

  it("weekStartsOn decides next week's first day and which Friday is next week's", () => {
    expect(when("next week", TUE_NY, NY, 0)).toEqual(instant("2026-12-20T09:00:00-05:00", true));
    // Saturday 19 December: with a Sunday start, the coming Friday (the 25th) is next week's, so "next Friday" is plain
    const sat = "2026-12-19T10:00:00-05:00";
    expect(when("next Friday", sat, NY, 0)).toEqual(instant("2026-12-25T09:00:00-05:00", true));
    expect(when("next Friday", sat, NY, 1)).toEqual(instant("2026-12-25T09:00:00-05:00", true));
    // Sunday 20 December: with a Monday start this week ends today, so the 25th is next week's; with a Sunday start the
    // week began today, the 25th is in it, and "next Friday" may be 1 January
    const sun = "2026-12-20T10:00:00-05:00";
    expect(when("next Friday", sun, NY, 1)).toEqual(instant("2026-12-25T09:00:00-05:00", true));
    expect(when("next Friday", sun, NY, 0)).toEqual(ambiguous("day", "2027-01-01T09:00:00-05:00"));
    expect(when("next week", sun, NY, 1)).toEqual(instant("2026-12-21T09:00:00-05:00", true));
    expect(when("next week", sun, NY, 0)).toEqual(instant("2026-12-27T09:00:00-05:00", true));
  });

  it.each([
    ["in 2 hours", instant("2026-12-15T12:00:00-05:00")],
    ["in 2h", instant("2026-12-15T12:00:00-05:00")],
    ["in an hour", instant("2026-12-15T11:00:00-05:00")],
    ["in half an hour", instant("2026-12-15T10:30:00-05:00")],
    ["in 45 minutes", instant("2026-12-15T10:45:00-05:00")],
    ["in 3 days", instant("2026-12-18T09:00:00-05:00", true)],
    ["in 3 days at 4pm", instant("2026-12-18T16:00:00-05:00")],
    ["2 days from now", instant("2026-12-17T09:00:00-05:00", true)],
    ["in a week", instant("2026-12-22T09:00:00-05:00", true)],
    ["in two weeks", instant("2026-12-29T09:00:00-05:00", true)],
  ])("%s", (phrase, expected) => {
    expect(when(phrase, TUE_NY, NY)).toEqual(expected);
  });

  it.each([
    ["Dec 20", instant("2026-12-20T09:00:00-05:00", true)],
    ["December 20th at 5pm", instant("2026-12-20T17:00:00-05:00")],
    ["dec. 20, 2026", instant("2026-12-20T09:00:00-05:00", true)],
    ["20 December", instant("2026-12-20T09:00:00-05:00", true)],
    ["the 20th of December", instant("2026-12-20T09:00:00-05:00", true)],
    ["2026-12-20", instant("2026-12-20T09:00:00-05:00", true)],
    ["2026-12-20 at 17:00", instant("2026-12-20T17:00:00-05:00")],
    ["the 20th", instant("2026-12-20T09:00:00-05:00", true)],
    ["Friday the 18th", instant("2026-12-18T09:00:00-05:00", true)],
    // only month/day reads
    ["12/20", instant("2026-12-20T09:00:00-05:00", true)],
    // a date without a year that has passed is next year's
    ["Jan 5", instant("2027-01-05T09:00:00-05:00", true)],
    ["Dec 1", instant("2027-12-01T09:00:00-05:00", true)],
    // today's date, with its time still ahead
    ["Dec 15 at 3pm", instant("2026-12-15T15:00:00-05:00")],
  ])("%s", (phrase, expected) => {
    expect(when(phrase, TUE_NY, NY)).toEqual(expected);
  });

  it("reads a bare hour in working hours, 8:00–17:59, and leaves 6 and 7 open", () => {
    expect(when("at 3", TUE_NY, NY)).toEqual(instant("2026-12-15T15:00:00-05:00"));
    expect(when("tomorrow at 8", TUE_NY, NY)).toEqual(instant("2026-12-16T08:00:00-05:00"));
    expect(when("tomorrow at 5", TUE_NY, NY)).toEqual(instant("2026-12-16T17:00:00-05:00"));
    expect(when("tomorrow at 12", TUE_NY, NY)).toEqual(instant("2026-12-16T12:00:00-05:00"));
    expect(when("tomorrow at 5:30", TUE_NY, NY)).toEqual(instant("2026-12-16T17:30:00-05:00"));
    expect(when("tomorrow at seven", TUE_NY, NY)).toEqual(ambiguous("hour", "2026-12-16T07:00:00-05:00"));
    expect(when("tomorrow at 6", TUE_NY, NY)).toEqual(ambiguous("hour", "2026-12-16T06:00:00-05:00"));
    // today's 7:00 has gone: the guess is tonight's
    expect(when("at 7", TUE_NY, NY)).toEqual(ambiguous("hour", "2026-12-15T19:00:00-05:00"));
    // a clock that fixes the half is never ambiguous
    expect(when("tomorrow at 7am", TUE_NY, NY)).toEqual(instant("2026-12-16T07:00:00-05:00"));
    expect(when("tomorrow at 07:00", TUE_NY, NY)).toEqual(instant("2026-12-16T07:00:00-05:00"));
    expect(when("tomorrow at 7 in the evening", TUE_NY, NY)).toEqual(instant("2026-12-16T19:00:00-05:00"));
    expect(when("tomorrow at 12am", TUE_NY, NY)).toEqual(instant("2026-12-16T00:00:00-05:00"));
    expect(when("tomorrow at 0:30", TUE_NY, NY)).toEqual(instant("2026-12-16T00:30:00-05:00"));
  });

  it("with no day: today, or tomorrow once it's passed; a passed guess stays open", () => {
    expect(when("at 10am", TUE_NY, NY)).toEqual(instant("2026-12-16T10:00:00-05:00"));
    expect(when("at 9am", TUE_NY, NY)).toEqual(instant("2026-12-16T09:00:00-05:00"));
    expect(when("in the morning", TUE_NY, NY)).toEqual(instant("2026-12-16T09:00:00-05:00"));
    // 9:00 has passed, but 21:00 hasn't
    expect(when("at 9", TUE_NY, NY)).toEqual(ambiguous("hour", "2026-12-16T09:00:00-05:00"));
  });

  it.each([
    ["today", ambiguous("past", "2026-12-15T11:00:00-05:00")],
    ["today at 9am", ambiguous("past", "2026-12-15T11:00:00-05:00")],
    ["this morning", ambiguous("past", "2026-12-15T11:00:00-05:00")],
    ["yesterday", ambiguous("past")],
    ["2026-12-01", ambiguous("past")],
    ["Dec 1 2026", ambiguous("past")],
    ["in 0 minutes", ambiguous("past")],
  ])("past: %s", (phrase, expected) => {
    expect(when(phrase, TUE_NY, NY)).toEqual(expected);
  });

  it("now itself isn't the future", () => {
    expect(when("today at 10am", TUE_NY, NY)).toEqual(ambiguous("past", "2026-12-15T11:00:00-05:00"));
    expect(when("today", "2026-12-15T23:30:00-05:00", NY)).toEqual(ambiguous("past"));
  });

  it.each([
    ["soon", ambiguous("vague")],
    ["later", ambiguous("vague")],
    ["later today", ambiguous("vague")],
    ["in a bit", ambiguous("vague")],
    ["this week", ambiguous("vague")],
    ["next month", ambiguous("vague")],
    ["this weekend", ambiguous("vague", "2026-12-19T09:00:00-05:00")],
    ["tomorrow at midnight", ambiguous("hour", "2026-12-17T00:00:00-05:00")],
    ["3/4", ambiguous("day")],
    ["Feb 29", ambiguous("day")],
    ["Nov 31", ambiguous("day")],
    ["tomorrow Friday", ambiguous("conflict")],
    ["Friday Dec 19", ambiguous("conflict")],
    // the 9th isn't a Friday: "Friday 9" reads as a date, and disagrees
    ["Friday 9", ambiguous("conflict")],
    ["in 2 hours at 10", ambiguous("conflict")],
    ["tomorrow in 2 hours", ambiguous("conflict")],
    ["10pm in the morning", ambiguous("conflict")],
    ["17:00 am", ambiguous("conflict")],
    ["tomorrow pm", ambiguous("hour")],
  ])("ambiguous: %s", (phrase, expected) => {
    expect(when(phrase, TUE_NY, NY)).toEqual(expected);
  });

  it.each(["", "   ", "hello", "Sam", "about Jo's email", "the", "at", "next", "in", "10", "at once", "13/13", "25:00", "at 24", "10:75", "in December", "2027", "tomorrow and Sam", "a"])(
    "not a time: %j",
    (phrase) => {
      expect(when(phrase, TUE_NY, NY)).toBeNull();
    },
  );

  it("a long text isn't a when span", () => {
    expect(when("tomorrow ".repeat(20), TUE_NY, NY)).toBeNull();
    expect(when(`tomorrow at 10${" ".repeat(200)}`, TUE_NY, NY)).toBeNull();
    expect(when("9".repeat(10_000), TUE_NY, NY)).toBeNull();
  });
});

describe("parseWhen, Spanish (plan 446)", () => {
  it.each([
    ["mañana", instant("2026-12-16T09:00:00+01:00", true)],
    ["manana", instant("2026-12-16T09:00:00+01:00", true)],
    ["Mañana", instant("2026-12-16T09:00:00+01:00", true)],
    ["pasado mañana", instant("2026-12-17T09:00:00+01:00", true)],
    ["mañana a las 10", instant("2026-12-16T10:00:00+01:00")],
    ["mañana a las 10 de la mañana", instant("2026-12-16T10:00:00+01:00")],
    ["mañana por la mañana", instant("2026-12-16T09:00:00+01:00")],
    ["mañana por la tarde", instant("2026-12-16T13:00:00+01:00")],
    ["hoy a las 17:30", instant("2026-12-15T17:30:00+01:00")],
    ["esta noche", instant("2026-12-15T18:00:00+01:00")],
    ["esta tarde a las 4", instant("2026-12-15T16:00:00+01:00")],
    ["esta noche a las 10", instant("2026-12-15T22:00:00+01:00")],
  ])("%s", (phrase, expected) => {
    expect(when(phrase, TUE_MADRID, MADRID)).toEqual(expected);
  });

  it.each([
    ["el viernes", instant("2026-12-18T09:00:00+01:00", true)],
    ["viernes", instant("2026-12-18T09:00:00+01:00", true)],
    ["el viernes a las 9", instant("2026-12-18T09:00:00+01:00")],
    ["el miércoles a las 15:00", instant("2026-12-16T15:00:00+01:00")],
    ["este viernes", instant("2026-12-18T09:00:00+01:00", true)],
    ["el próximo viernes", ambiguous("day", "2026-12-25T09:00:00+01:00")],
    ["el viernes que viene", ambiguous("day", "2026-12-25T09:00:00+01:00")],
    ["el viernes de la semana que viene", instant("2026-12-25T09:00:00+01:00", true)],
    ["la semana que viene", instant("2026-12-21T09:00:00+01:00", true)],
    ["la próxima semana", instant("2026-12-21T09:00:00+01:00", true)],
    ["el martes", ambiguous("day", "2026-12-22T09:00:00+01:00")],
    ["viernes 18", instant("2026-12-18T09:00:00+01:00", true)],
    ["el lunes 21 de diciembre", instant("2026-12-21T09:00:00+01:00", true)],
    ["viernes 19", ambiguous("conflict")],
  ])("%s", (phrase, expected) => {
    expect(when(phrase, TUE_MADRID, MADRID)).toEqual(expected);
  });

  it.each([
    ["en 3 días", instant("2026-12-18T09:00:00+01:00", true)],
    ["en 3 dias a las 11", instant("2026-12-18T11:00:00+01:00")],
    ["en 2 horas", instant("2026-12-15T10:00:00+01:00")],
    ["dentro de 2 horas", instant("2026-12-15T10:00:00+01:00")],
    ["en media hora", instant("2026-12-15T08:30:00+01:00")],
    ["en una semana", instant("2026-12-22T09:00:00+01:00", true)],
    ["20 de diciembre", instant("2026-12-20T09:00:00+01:00", true)],
    ["el 20 de diciembre a las 17:00", instant("2026-12-20T17:00:00+01:00")],
    ["20 de diciembre de 2027", instant("2027-12-20T09:00:00+01:00", true)],
    ["el 20 dic", instant("2026-12-20T09:00:00+01:00", true)],
    ["el 20", instant("2026-12-20T09:00:00+01:00", true)],
    ["5 de enero", instant("2027-01-05T09:00:00+01:00", true)],
    // only day/month reads
    ["20/12", instant("2026-12-20T09:00:00+01:00", true)],
  ])("%s", (phrase, expected) => {
    expect(when(phrase, TUE_MADRID, MADRID)).toEqual(expected);
  });

  it.each([
    ["a las 10", instant("2026-12-15T10:00:00+01:00")],
    ["a las 10 de la mañana", instant("2026-12-15T10:00:00+01:00")],
    ["a las 3 de la tarde", instant("2026-12-15T15:00:00+01:00")],
    ["a las 9 de la noche", instant("2026-12-15T21:00:00+01:00")],
    ["a las 8 p. m.", instant("2026-12-15T20:00:00+01:00")],
    ["a la una de la tarde", instant("2026-12-15T13:00:00+01:00")],
    ["a las dos", instant("2026-12-15T14:00:00+01:00")],
    ["a mediodía", instant("2026-12-15T12:00:00+01:00")],
    ["mediodia", instant("2026-12-15T12:00:00+01:00")],
    ["a las 12 del mediodía", instant("2026-12-15T12:00:00+01:00")],
    ["a las 10 y media", instant("2026-12-15T10:30:00+01:00")],
    ["a las 10 y cuarto", instant("2026-12-15T10:15:00+01:00")],
    ["a las 10 menos cuarto", instant("2026-12-15T09:45:00+01:00")],
    ["a las 17 horas", instant("2026-12-15T17:00:00+01:00")],
    ["17h", instant("2026-12-15T17:00:00+01:00")],
    ["17h30", instant("2026-12-15T17:30:00+01:00")],
    ["10.30", instant("2026-12-15T10:30:00+01:00")],
    ["17:00", instant("2026-12-15T17:00:00+01:00")],
    ["a las 7", ambiguous("hour", "2026-12-15T19:00:00+01:00")],
    ["a las 7 de la mañana", instant("2026-12-16T07:00:00+01:00")],
    // the small hours: after midnight, most likely
    ["a las 2 de la noche", ambiguous("hour", "2026-12-16T02:00:00+01:00")],
    ["mañana a medianoche", ambiguous("hour", "2026-12-17T00:00:00+01:00")],
  ])("%s", (phrase, expected) => {
    expect(when(phrase, TUE_MADRID, MADRID)).toEqual(expected);
  });

  it.each([
    ["pronto", ambiguous("vague")],
    ["luego", ambiguous("vague")],
    ["más tarde", ambiguous("vague")],
    ["en un rato", ambiguous("vague")],
    ["esta semana", ambiguous("vague")],
    ["el mes que viene", ambiguous("vague")],
    ["el fin de semana", ambiguous("vague", "2026-12-19T09:00:00+01:00")],
    ["ayer", ambiguous("past")],
    ["hoy", instant("2026-12-15T09:00:00+01:00", true)],
    ["mañana a las 3 de la mañana de la tarde", ambiguous("conflict")],
    ["mañana el viernes", ambiguous("conflict")],
  ])("ambiguous: %s", (phrase, expected) => {
    expect(when(phrase, TUE_MADRID, MADRID)).toEqual(expected);
  });

  it("hoy once its morning has gone is past, prefilled with the next whole hour", () => {
    expect(when("hoy", "2026-12-15T15:20:00+01:00", MADRID)).toEqual(ambiguous("past", "2026-12-15T16:00:00+01:00"));
    expect(when("hoy a las 10", "2026-12-15T15:20:00+01:00", MADRID)).toEqual(ambiguous("past", "2026-12-15T16:00:00+01:00"));
  });

  it.each(["hola", "a Jo", "la", "el", "de la", "tarde", "en", "a las", "a las 25", "a las once y algo"])("not a time: %j", (phrase) => {
    expect(when(phrase, TUE_MADRID, MADRID)).toBeNull();
  });
});

describe("parseWhen across DST", () => {
  it("America/New_York, spring forward on 8 March 2026", () => {
    const sat = "2026-03-07T12:00:00-05:00";
    // wall-clock 10:00 on the far side of the change, not 24 hours on
    expect(when("tomorrow at 10", sat, NY)).toEqual(instant("2026-03-08T10:00:00-04:00"));
    expect(when("tomorrow", sat, NY)).toEqual(instant("2026-03-08T09:00:00-04:00", true));
    expect(when("in 24 hours", sat, NY)).toEqual(instant("2026-03-08T13:00:00-04:00"));
    // 2:30 doesn't exist that night: it moves on by the gap
    expect(when("tomorrow at 2:30am", sat, NY)).toEqual(instant("2026-03-08T03:30:00-04:00"));
    expect(when("Monday at 9am", sat, NY)).toEqual(instant("2026-03-09T09:00:00-04:00"));
    // asked on the night itself, before the change
    expect(when("at 10am", "2026-03-08T01:00:00-05:00", NY)).toEqual(instant("2026-03-08T10:00:00-04:00"));
  });

  it("America/New_York, fall back on 1 November 2026", () => {
    const sat = "2026-10-31T12:00:00-04:00";
    expect(when("tomorrow at 10", sat, NY)).toEqual(instant("2026-11-01T10:00:00-05:00"));
    expect(when("in 1 day", sat, NY)).toEqual(instant("2026-11-01T09:00:00-05:00", true));
    expect(when("in 24 hours", sat, NY)).toEqual(instant("2026-11-01T11:00:00-05:00"));
    // 1:30 happens twice: the first
    expect(when("tomorrow at 1:30am", sat, NY)).toEqual(instant("2026-11-01T01:30:00-04:00"));
    expect(when("next week", sat, NY)).toEqual(instant("2026-11-02T09:00:00-05:00", true));
  });

  it("Europe/Madrid, 29 March and 25 October 2026", () => {
    const spring = "2026-03-28T12:00:00+01:00";
    expect(when("mañana a las 10", spring, MADRID)).toEqual(instant("2026-03-29T10:00:00+02:00"));
    expect(when("en 2 días", spring, MADRID)).toEqual(instant("2026-03-30T09:00:00+02:00", true));
    expect(when("mañana a las 2:30", spring, MADRID)).toEqual(instant("2026-03-29T14:30:00+02:00"));
    expect(when("mañana a las 02:30", spring, MADRID)).toEqual(instant("2026-03-29T03:30:00+02:00"));
    const autumn = "2026-10-24T12:00:00+02:00";
    expect(when("mañana a las 10", autumn, MADRID)).toEqual(instant("2026-10-25T10:00:00+01:00"));
    expect(when("mañana a las 02:30", autumn, MADRID)).toEqual(instant("2026-10-25T02:30:00+02:00"));
    expect(when("el lunes", autumn, MADRID)).toEqual(instant("2026-10-26T09:00:00+01:00", true));
  });
});

describe("parseWhen at month and year ends, and by zone", () => {
  it("the last day of the year rolls into the next", () => {
    const eve = "2026-12-31T15:00:00-05:00"; // a Thursday
    expect(when("tomorrow", eve, NY)).toEqual(instant("2027-01-01T09:00:00-05:00", true));
    expect(when("tomorrow at 10", eve, NY)).toEqual(instant("2027-01-01T10:00:00-05:00"));
    expect(when("in 2 days", eve, NY)).toEqual(instant("2027-01-02T09:00:00-05:00", true));
    expect(when("Jan 1", eve, NY)).toEqual(instant("2027-01-01T09:00:00-05:00", true));
    expect(when("next week", eve, NY)).toEqual(instant("2027-01-04T09:00:00-05:00", true));
    expect(when("Friday", eve, NY)).toEqual(instant("2027-01-01T09:00:00-05:00", true));
    expect(when("at 10am", eve, NY)).toEqual(instant("2027-01-01T10:00:00-05:00"));
    expect(when("pasado mañana", eve, NY)).toEqual(instant("2027-01-02T09:00:00-05:00", true));
  });

  it("month ends: rollover, months clamp, a day of the month that this one lacks", () => {
    const jan31 = "2026-01-31T12:00:00-05:00";
    expect(when("tomorrow", jan31, NY)).toEqual(instant("2026-02-01T09:00:00-05:00", true));
    expect(when("in 1 month", jan31, NY)).toEqual(instant("2026-02-28T09:00:00-05:00", true));
    expect(when("en 2 meses", jan31, NY)).toEqual(instant("2026-03-31T09:00:00-04:00", true));
    expect(when("the 30th", jan31, NY)).toEqual(instant("2026-03-30T09:00:00-04:00", true));
    const apr30 = "2026-04-30T12:00:00+02:00";
    expect(when("el 31", apr30, MADRID)).toEqual(instant("2026-05-31T09:00:00+02:00", true));
    expect(when("el 1", apr30, MADRID)).toEqual(instant("2026-05-01T09:00:00+02:00", true));
    // a leap year has 29 February
    expect(when("Feb 29", "2028-01-10T12:00:00-05:00", NY)).toEqual(instant("2028-02-29T09:00:00-05:00", true));
  });

  it("today is the zone's today", () => {
    // 03:00 UTC on the 16th: still the 15th in New York, already the 16th in Madrid
    const now = "2026-12-16T03:00:00Z";
    expect(when("tomorrow", now, NY)).toEqual(instant("2026-12-16T09:00:00-05:00", true));
    expect(when("tomorrow", now, MADRID)).toEqual(instant("2026-12-17T09:00:00+01:00", true));
    expect(when("tomorrow at 10", now, "Asia/Kolkata")).toEqual(instant("2026-12-17T10:00:00+05:30"));
    expect(when("tomorrow at 10", now, "UTC")).toEqual(instant("2026-12-17T10:00:00Z"));
  });

  it("an unknown zone throws, as Intl does", () => {
    expect(() => when("tomorrow", TUE_NY, "Mars/Olympus")).toThrow(RangeError);
  });
});
