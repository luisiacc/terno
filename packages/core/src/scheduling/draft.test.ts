import { describe, expect, it } from "vitest";
import { draftTimes, type OfferedTime } from "./draft";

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
    // plan 523: each clock of a list, and the length it says
    ["Tomorrow at 1pm, 2pm or 3pm works for me.", ["10-23 13:00–13:30", "10-23 14:00–14:30", "10-23 15:00–15:30"]],
    ["fri 10, 12 or 2pm works", ["10-23 10:00–10:30", "10-23 12:00–12:30", "10-23 14:00–14:30"]],
    ["Tomorrow 3:45 works for 15 min", ["10-23 15:45–16:00"]],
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

  describe("in a reply to a time the line shows (plan 523)", () => {
    /** 3:45 to 4 PM on Wednesday the 28th */
    const offer = { startMs: Date.UTC(2026, 9, 28, 21, 45), endMs: Date.UTC(2026, 9, 28, 22), window: false };
    const later = { startMs: Date.UTC(2026, 9, 29, 21), endMs: null, window: false };
    const reply = (text: string, offered: OfferedTime[] = [offer]) => draftTimes(text, { sentAt, zone, offered }).map((t) => `${at(t.startMs)}–${at(t.endMs).slice(6)}`);
    it.each([
      // on its day, and as long as it is
      ["3:45 works for me.", ["10-28 15:45–16:00"]],
      ["Wednesday at 3:45pm works.", ["10-28 15:45–16:00"]],
      ["4pm works for me!", ["10-28 16:00–16:30"]],
      ["Could we do 5:30pm before?", ["10-28 17:30–18:00"]],
      ["4pm", ["10-28 16:00–16:30"]],
      ["¿Te va bien a las 5?", ["10-28 17:00–17:30"]],
      // the draft's own length counts before the offer's
      ["3:45 works for 45 min", ["10-28 15:45–16:30"]],
      ["3:45 works for 45 minutes", ["10-28 15:45–16:30"]],
      ["4pm works for an hour", ["10-28 16:00–17:00"]],
      // only the clock that answers (Astra's review)
      ["I can do 3pm but I leave at 4pm.", ["10-28 15:00–15:30"]],
      ["Yes, I leave at 4pm.", []],
      ["Yes, 4pm!", ["10-28 16:00–16:30"]],
      ["I can do 3pm or 4pm.", ["10-28 15:00–15:30", "10-28 16:00–16:30"]],
      ["Perfecto, a las 4 entonces.", ["10-28 16:00–16:30"]],
      ["Puedo a las 4 pero salgo a las 5.", ["10-28 16:00–16:30"]],
      // a day it names is the one it means
      ["Friday at 4pm works.", ["10-23 16:00–16:30"]],
      ["I leave at 4pm.", []],
      ["My flight lands at 4pm.", []],
      ["No, 4pm is too late.", []],
      ["4pm no me funciona.", []],
      ["Mañana a las 4 no me funciona.", []],
      ["4pm doesn't work.", []],
    ])("%s", (text, expected) => expect(reply(text)).toEqual(expected));
    it("offers on several days say nothing of a clock's", () => {
      expect(reply("4pm works for me!", [offer, later])).toEqual([]);
      expect(reply("4pm works for me!", [])).toEqual([]);
    });
  });

  it("claims neither day of a weekday written on itself", () => {
    expect(draftTimes("Thursday at 5pm works for me.", { sentAt: Date.UTC(2026, 9, 22, 15), zone: "America/Mexico_City" })).toEqual([]);
  });
});
