import { describe, expect, it } from "vitest";
import { findTimes, lengthIn, type MailTime } from "./find-times";
import { wroteSpanish } from "./language";

const zone = "America/Mexico_City"; // UTC-6, no daylight saving
/** Thursday, October 22, 2026, 10:00 there */
const sentAt = Date.UTC(2026, 9, 22, 16, 0);
const at = (ms: number) => new Date(ms - 6 * 3_600_000).toISOString().slice(5, 16).replace("T", " ");
const say = (t: MailTime) =>
  `${t.allDay ? at(t.startMs).slice(0, 5) : at(t.startMs)}${t.endMs ? `–${at(t.endMs).slice(6)}` : ""}${t.window ? " window" : ""}${t.sure ? "" : " ?"}${t.zone ? ` ${t.zone}` : ""}`;
const times = (text: string) => findTimes(text, { sentAt, zone }).map(say);

describe("the times an email names", () => {
  it.each([
    ["Can we meet Tuesday at 3 PM to review the new designs?", ["10-27 15:00"]],
    ["Are you free tomorrow at 10:30?", ["10-23 10:30"]],
    ["Let's do Thursday, October 29 at 4pm.", ["10-29 16:00"]],
    ["How about Oct. 29th, 2–3:30 pm?", ["10-29 14:00–15:30"]],
    ["I can do 11-1pm on Monday", ["10-26 11:00–13:00"]],
    ["Tuesday from 3 to 4 works on my side", ["10-27 15:00–16:00"]],
    ["I'm around between 2 and 5 on Friday the 30th", ["10-30 14:00–17:00 window"]],
    ["Could you do Tue at 2pm or Wed at 4pm?", ["10-27 14:00", "10-28 16:00"]],
    ["Monday or Tuesday at 10am would be great", ["10-26 10:00", "10-27 10:00"]],
    ["Monday at 3 or 4?", ["10-26 15:00", "10-26 16:00"]],
    ["Options:\n- Mon Oct 26, 9:00 AM\n- Tue Oct 27, 2:00 PM\n- Wed Oct 28, 11:00 AM", ["10-26 09:00", "10-27 14:00", "10-28 11:00"]],
    ["Are you free on Monday? 3pm works best for us.", ["10-26", "10-26 15:00"]],
    ["Could we talk at 3 about the launch on Monday?", ["10-26 15:00"]],
    ["¿Nos vemos el martes a las 16:00?", ["10-27 16:00"]],
    ["¿Puedes el lunes 26 a las 10 de la mañana?", ["10-26 10:00"]],
    ["El miércoles de 3 a 4 de la tarde me va bien", ["10-28 15:00–16:00"]],
    ["Puedo el martes a las 11 o el viernes 30 a las 5 de la tarde", ["10-27 11:00", "10-30 17:00"]],
    ["Mañana a las 9:30 en la oficina", ["10-23 09:30"]],
  ])("%s", (text, expected) => expect(times(text)).toEqual(expected));

  it("reads a zone named beside the clock, and isn't sure of one it can't place", () => {
    expect(times("Tuesday at 4 PM PT?")).toEqual(["10-27 17:00 America/Los_Angeles"]);
    expect(times("Tuesday at 4 PM London time")).toEqual(["10-27 10:00 Europe/London"]);
    expect(times("el martes a las 16:00 hora de Madrid")).toEqual(["10-27 09:00 Europe/Madrid"]);
    expect(times("Tuesday at 4 PM CST")).toEqual(["10-27 16:00 ?"]);
    expect(times("Tuesday at 4 PM my time")).toEqual(["10-27 16:00 ?"]);
    expect(times("Tuesday at 4 PM your time")).toEqual(["10-27 16:00"]);
  });

  it("reads a zone said once for every time, above or below them", () => {
    const eastern = ["10-27 12:00 America/New_York", "10-28 14:00 America/New_York"];
    const two = "Tuesday at 2 PM or Wednesday at 4 PM?";
    for (const text of [`All times ET.\n${two}`, `${two}\n(All times are in Eastern Time)`, `${two}\nTimes in New York`, `America/New_York\n${two}`]) expect(times(text), text).toEqual(eastern);
    expect(times("El martes a las 16:00 o el miércoles a las 17:00\n(Horario de Madrid)")).toEqual(["10-27 09:00 Europe/Madrid", "10-28 10:00 Europe/Madrid"]);
    // one beside a clock is that clock's, and one that reads two ways is no one's
    expect(times("All times ET\nTuesday at 4 PM PT")).toEqual(["10-27 17:00 America/Los_Angeles"]);
    expect(times(`All times CST\n${two}`)).toEqual(["10-27 14:00 ?", "10-28 16:00 ?"]);
    expect(times(`${two}\nMany times before\nBest, Pat`)).toEqual(["10-27 14:00", "10-28 16:00"]);
  });

  it("reads a zone said after the last of several, or typed with no capitals, and leaves a clock that's the reader's", () => {
    expect(times("Can we meet Tuesday at 3 PM or 4 PM ET?")).toEqual(["10-27 13:00 America/New_York", "10-27 14:00 America/New_York"]);
    expect(times("Tuesday at 2pm eastern time")).toEqual(["10-27 12:00 America/New_York"]);
    expect(times("Tuesday at 2pm pst works")).toEqual(["10-27 15:00 America/Los_Angeles"]);
    expect(times("Tuesday at 2pm london time")).toEqual(["10-27 08:00 Europe/London"]);
    expect(times("Tuesday at 2pm cst")).toEqual(["10-27 14:00 ?"]);
    expect(times("Tuesday at 10 AM your time or 11 AM ET")).toEqual(["10-27 10:00", "10-27 09:00 America/New_York"]);
    expect(times("Tuesday at 2pm at the cafe, this time inside")).toEqual(["10-27 14:00"]);
  });

  it("reads the zone under the times Find a time writes, in either language", () => {
    for (const under of ["(Madrid time)", "(hora de Madrid)"]) expect(times(`Fri, Oct 30, 4:00 PM\n${under}`), under).toEqual(["10-30 09:00 Europe/Madrid"]);
    expect(times("Fri, Oct 30, 4:00 PM\n(Guatemala time)")).toEqual(["10-30 16:00 America/Guatemala"]);
  });

  it("isn't sure of a day or an hour that reads two ways", () => {
    expect(times("next Friday at 11am")).toEqual(["10-30 11:00 ?"]);
    expect(times("Thursday at 3pm")).toEqual(["10-29 15:00 ?"]);
    expect(times("Monday at 7")).toEqual(["10-26 07:00 ?"]);
  });

  it.each([
    "We raised it from 3 to 4 people last quarter.",
    "Version 2.10 ships with 15 fixes.",
    "Call me at 555 0142 or 555 0143.",
    "The invoice is for $1,200.50.",
    "I may be late, the march was long and the sun was out.",
    "See page 12 and section 3.4.",
    "Yesterday at 3pm the server went down.",
    "Thanks, talk soon!",
  ])("finds none in: %s", (text) => expect(times(text)).toEqual([]));

  it("reads how long it takes, said once", () => {
    const min = (s: string) => (lengthIn(s) ?? 0) / 60_000;
    expect(min("Do you have 30 minutes on Tuesday?")).toBe(30);
    expect(min("A 45-min call")).toBe(45);
    expect(min("una reunión de media hora")).toBe(30);
    expect(min("an hour should do")).toBe(60);
    expect(min("por una hora y media")).toBe(90);
    expect(min("dos horas y media")).toBe(150);
    expect(min("2 hours and a half")).toBe(150);
    // "and a half" before "-hour" belongs to the next duration, not the first (Codex review)
    expect(min("45 minutes and a half-hour demo")).toBe(0);
    expect(min("2 hours and a half-hour break")).toBe(0);
    expect(min("I'll call in 30 minutes")).toBe(0);
    expect(min("30 minutes, or an hour if you have it")).toBe(0);
  });

  it("excludes short '2h' lengths as clocks, reads attached am/pm in half-past/quarter-to, and keeps midnight on DST days", () => {
    expect(times("Can we meet Tuesday at 3pm for 2h?")).toEqual(["10-27 15:00"]);
    expect(times("Can we meet Tuesday at 3pm for 2 h?")).toEqual(["10-27 15:00"]);
    expect(lengthIn("Can we meet Tuesday at 3pm for 2h?")).toBe(120 * 60_000);
    // Spanish clock list with "h" keeps every alternative (Codex review)
    expect(times("¿Nos vemos el martes a las 10h o 11h?")).toEqual(["10-27 10:00", "10-27 11:00"]);
    expect(times("Can we meet Tuesday at quarter to 3pm?")).toEqual(["10-27 14:45"]);
    expect(times("Can we meet Tuesday at half past 3pm?")).toEqual(["10-27 15:30"]);
    expect(times("Can we meet Tuesday at quarter to 12pm?")).toEqual(["10-27 11:45"]);
    // DST spring-forward and fall-back days in America/New_York: local midnight stays on that day
    const spring = findTimes("Can we meet on Sunday, March 14?", { sentAt: Date.UTC(2027, 2, 10, 15, 0), zone: "America/New_York" });
    expect(spring).toHaveLength(1);
    expect(spring[0]!.startMs).toBe(Date.UTC(2027, 2, 14, 5, 0));
    const fall = findTimes("Can we meet on Sunday, November 7?", { sentAt: Date.UTC(2027, 10, 3, 15, 0), zone: "America/New_York" });
    expect(fall).toHaveLength(1);
    expect(fall[0]!.startMs).toBe(Date.UTC(2027, 10, 7, 4, 0));
  });

  it("says nothing sure in the hour the clocks go back", () => {
    const o = { sentAt: Date.UTC(2026, 9, 29, 13), zone: "America/New_York" };
    expect(findTimes("Are you up Sunday, November 1 at 1:30 AM?", o)).toMatchObject([{ sure: false }]);
    expect(findTimes("Are you up Sunday, November 1 at 3:30 AM?", o)).toMatchObject([{ sure: true }]);
  });

  it("tells Spanish from English", () => {
    expect(wroteSpanish("Hola Sam, ¿podemos vernos el jueves a las 4?")).toBe(true);
    expect(wroteSpanish("Hi Sam, can we meet on Thursday at 4?")).toBe(false);
    expect(wroteSpanish("")).toBe(false);
  });
});
