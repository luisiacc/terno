import { describe, expect, it } from "vitest";
import { bookedFor } from "./booked";

const own = ["dev.okafor", "Dev Okafor"];

describe("the name a booking is under (plan 523)", () => {
  it.each([
    ["Reservation confirmed\nName Brandt\nParty of 3\nTime 1:00 PM", "Brandt"],
    ["Name: Mr. Jonathan Hale\nDate: Wednesday, November 4", "Hale"],
    ["Guest name:\nHale\nWhen: 1 PM", "Hale"],
    ["Name\nLena Brandt\n1:00 PM", "Brandt"],
    ["Guest: Ms. María de la Peña", "Peña"],
    ["Nombre de la reserva: Peña", "Peña"],
    ["Your table for 3 is under the name Brandt.", "Brandt"],
    ["La mesa está a nombre de Lena Brandt, a la 1 p. m.", "Brandt"],
    // the user's own tells nothing apart, however it's written; another name in the mail still does
    ["Name: Dev Okafor", null],
    ["Name: OKAFOR\nGuest: Hale", "Hale"],
    // no name at all
    ["Name your price for Wednesday at 1 PM", null],
    ["Guest Services\nWednesday at 1 PM", null],
    ["See you at 1 PM, Lena", null],
  ])("%s", (text, name) => expect(bookedFor(text, own)).toBe(name));
});
