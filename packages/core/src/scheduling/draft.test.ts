import { describe, expect, it } from "vitest";
import { draftTimes } from "./draft";

const zone = "America/Mexico_City";
/** Thursday, October 22, 2026, 10:00 there */
const sentAt = Date.UTC(2026, 9, 22, 16);
const at = (ms: number) => new Date(ms - 6 * 3_600_000).toISOString().slice(5, 16).replace("T", " ");
const read = (text: string) => draftTimes(text, { sentAt, zone }).map((t) => `${at(t.startMs)}${t.window ? "~" : "–"}${at(t.endMs).slice(6)}`);

describe("the times a draft offers or agrees to (plan 511)", () => {
  it.each([
    ["Thursday, October 29 at 3:00 PM works for me.", ["10-29 15:00–15:30"]],
    ["Me va bien el jueves, 29 de octubre a las 15:00.", ["10-29 15:00–15:30"]],
    ["Could we do Tuesday at 2 pm for an hour?", ["10-27 14:00–15:00"]],
    ["Could we do one of these instead?\nAmerica/Mexico_City\nFri, Oct 30, 9:00 – 9:45 AM\nFri, Oct 30, 1:00 – 1:45 PM", ["10-30 09:00–09:45", "10-30 13:00–13:45"]],
    ["Can we move our call to Friday, October 30 at 10 AM?", ["10-30 10:00–10:30"]],
    // plan 514, the test team's third round: the writer's clock, a bare day and time, and the one after a no
    ["Could we do Monday at 11:30am my time?", ["10-26 11:30–12:00"]],
    ["el lunes a las 10", ["10-26 10:00–10:30"]],
    ["9am PT is tight for me, how about 1pm PT on Monday?", ["10-26 14:00–14:30"]],
    // plan 517: a window is checked as one, and each of a few times in a short draft
    ["Tuesday between 2 and 4 works.", ["10-27 14:00~16:00"]],
    ["I'm free Friday, October 30 between 2 and 5 PM.", ["10-30 14:00~17:00"]],
    ["Tue 10am or Wed 11am?", ["10-27 10:00–10:30", "10-28 11:00–11:30"]],
    // a yes to a window, and windows said without "I" (Astra's review)
    ["Yes, Tuesday between 2 and 4.", ["10-27 14:00~16:00"]],
    ["Sí, el martes entre las 2 y las 4.", ["10-27 14:00~16:00"]],
    ["Let's meet Tuesday between 2 and 4.", ["10-27 14:00~16:00"]],
    ["Tengo libre el martes entre las 2 y las 4.", ["10-27 14:00~16:00"]],
    ["Tue 10am, Wed 11am, Fri 1pm, Mon 2pm", ["10-23 13:00–13:30", "10-26 14:00–14:30", "10-27 10:00–10:30", "10-28 11:00–11:30"]],
  ])("%s", (text, expected) => expect(read(text)).toEqual(expected));

  it.each([
    "Sorry, I can't do Thursday, October 29 at 3 PM.",
    "We met on Tuesday at 3 PM and it went well.",
    "The report is due Friday, October 30 at 5 PM.",
    "Sorry, Tuesday between 2 and 4 doesn't work for me.",
    // a no the rules don't read, and someone else's free time (Astra's critique)
    "Friday between 2 and 5 PM is bad.",
    "She is free Friday, October 30 between 2 and 5 PM.",
    "I checked. She is free Friday, October 30 between 2 and 5 PM.",
    "Tue 10am, Wed 11am are bad.",
    "Tue 10am, Wed 11am are no good.",
    "Can we talk today at 9 AM?",
    "The report is due Monday at 5 PM.",
    "Happy to help with anything else!",
  ])("nothing: %s", (text) => expect(read(text)).toEqual([]));

  it("says a window is one (plan 517)", () => {
    expect(draftTimes("Tuesday between 2 and 4 works.", { sentAt, zone })).toEqual([{ startMs: Date.UTC(2026, 9, 27, 20), endMs: Date.UTC(2026, 9, 27, 22), window: true }]);
  });

  it("claims neither day of a weekday written on itself", () => {
    expect(draftTimes("Thursday at 5pm works for me.", { sentAt: Date.UTC(2026, 9, 22, 15), zone: "America/Mexico_City" })).toEqual([]);
  });
});
