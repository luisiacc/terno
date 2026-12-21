import { describe, expect, it } from "vitest";
import { findTimes } from "./find-times";

const zone = "America/Mexico_City";
/** Thursday, October 22, 2026, 10:00 there */
const sentAt = Date.UTC(2026, 9, 22, 16);
const read = (text: string) => findTimes(text, { sentAt, zone }).filter((t) => !t.allDay).map((t) => new Date(t.startMs - 6 * 3_600_000).toISOString().slice(5, 16).replace("T", " "));

describe("a list of clocks is each of them (plan 523)", () => {
  it.each([
    ["Would tomorrow at 1pm, 2pm or 3pm work?", ["10-23 13:00", "10-23 14:00", "10-23 15:00"]],
    ["Tuesday 1pm, 2pm, or 3pm", ["10-27 13:00", "10-27 14:00", "10-27 15:00"]],
    ["Tuesday 1pm/2pm/3pm", ["10-27 13:00", "10-27 14:00", "10-27 15:00"]],
    ["Friday at 9, 10, 11?", ["10-23 09:00", "10-23 10:00", "10-23 11:00"]],
    ["Tuesday: 1pm / 2pm / 3pm", ["10-27 13:00", "10-27 14:00", "10-27 15:00"]],
    ["Tuesday at 9, 10 or 11?", ["10-27 09:00", "10-27 10:00", "10-27 11:00"]],
    ["¿Podría el martes a la 1, 2 o 3 p. m.?", ["10-27 13:00", "10-27 14:00", "10-27 15:00"]],
    ["los viernes a las 10, 11 o 12", ["10-23 10:00", "10-23 11:00", "10-23 12:00"]],
    ["Fri at 1pm, 2 or 3", ["10-23 13:00", "10-23 14:00", "10-23 15:00"]],
    // the half said once is the nearest one's, before noon or after
    ["fri 10, 12 or 2pm", ["10-23 10:00", "10-23 12:00", "10-23 14:00"]],
    ["Friday at 11, 12 or 1pm", ["10-23 11:00", "10-23 12:00", "10-23 13:00"]],
    ["Friday at 3, 2 or 1pm", ["10-23 15:00", "10-23 14:00", "10-23 13:00"]],
    ["Friday at 8 or 9pm", ["10-23 20:00", "10-23 21:00"]],
    ["Friday at 9 or 4pm", ["10-23 09:00", "10-23 16:00"]],
    // the day at the end is every one's
    ["Could we do 10am, 11am or 12pm on Friday?", ["10-23 10:00", "10-23 11:00", "10-23 12:00"]],
    ["¿Podemos a las 10:00 / 11:00 / 12:00 el viernes?", ["10-23 10:00", "10-23 11:00", "10-23 12:00"]],
    ["3pm or Friday at 2pm", ["10-23 14:00"]],
    ["Wednesday at 1pm, 2pm or Friday at 3pm", ["10-28 13:00", "10-28 14:00", "10-23 15:00"]],
    // Astra's review: a date before its clocks, a list with commas alone, one beside a range
    ["¿Nos vemos el viernes 6, a las 7 u 8 pm?", ["11-06 19:00", "11-06 20:00"]],
    ["Can we meet on Friday at 8, 9, 10pm?", ["10-23 20:00", "10-23 21:00", "10-23 22:00"]],
    ["Can we meet Friday at 7, 8 or 9pm or Saturday from 3 to 4pm?", ["10-23 19:00", "10-23 20:00", "10-23 21:00", "10-24 15:00"]],
    // a deadline isn't their day
    ["Can we meet at 4pm or 5pm before Friday?", []],
    ["Can we meet at 4pm, before Friday?", []],
    ["Would 1pm, 2pm or 3pm work for you on Friday?", ["10-23 13:00", "10-23 14:00", "10-23 15:00"]],
    // a date's number, and what isn't a clock
    ["viernes 6, 4 o 5 pm", ["11-06 16:00", "11-06 17:00"]],
    ["Tue 10/27, 3pm", ["10-27 15:00"]],
    ["Friday at 7pm for 2, 3 or 4 people", ["10-23 19:00"]],
    ["Friday at 7pm, bring 2 or 3 things", ["10-23 19:00"]],
  ])("%s", (text, expected) => expect(read(text)).toEqual(expected));
});
