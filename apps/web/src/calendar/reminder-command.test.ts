import { expect, it } from "vitest";
import { reminderCommand } from "./reminder-command";

it("recognizes explicit reminder defaults in English and Spanish", () => {
  expect(reminderCommand("always set reminders 10 min before my events")).toBe(10);
  expect(reminderCommand("Always remind me 1 hour before each event.")).toBe(60);
  expect(reminderCommand("Set my default reminder to 20 minutes before")).toBe(20);
  expect(reminderCommand("Recuérdame siempre 1 día antes de mis eventos")).toBe(1440);
  expect(reminderCommand("Configura el recordatorio predeterminado 0 min antes")).toBe(0);
  expect(reminderCommand("Turn off default reminders")).toBeNull();
  expect(reminderCommand("Desactiva los recordatorios predeterminados")).toBeNull();
});

it("leaves searches, ambiguity, questions and exceptions alone", () => {
  expect(reminderCommand("set default reminder 10 months before")).toBe("invalid");
  expect(reminderCommand("always remind me 2 weeks before my events")).toBe("invalid");
  expect(reminderCommand("always remind me 2 days before")).toBe("invalid");
  for (const text of ["remind me 10 min before", "always remind me 30 min before my interview", "always remind me 10 minutes before my event",
    "don't always remind me 10 min before", "always remind me 15 min before?", "always remind me 5 or 10 min before",
    "recuérdame siempre 1 hora antes de la cena", "a".repeat(500)])
    expect(reminderCommand(text)).toBeUndefined();
});
