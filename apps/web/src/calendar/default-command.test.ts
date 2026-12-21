import { expect, it } from "vitest";
import type { DisplayCalendar } from "./calendar-groups";
import { defaultCommand, destinations } from "./default-command";

it("recognizes the five calendar settings, preserving zero, automatic and IANA spelling", () => {
  expect(defaultCommand("always remind me 0 min before my events")).toEqual({ field: "reminder", value: 0 });
  expect(defaultCommand("DESACTIVA LOS RECORDATORIOS PREDETERMINADOS")).toEqual({ field: "reminder", value: null });
  expect(defaultCommand("Change my default event length to 4 hours")).toEqual({ field: "duration", value: 240 });
  expect(defaultCommand("Configura la duración predeterminada de eventos a 75 minutos.")).toEqual({ field: "duration", value: 75 });
  expect(defaultCommand("Start my week on Sunday")).toEqual({ field: "weekStart", value: 0 });
  expect(defaultCommand("Empieza la semana el lunes")).toEqual({ field: "weekStart", value: 1 });
  expect(defaultCommand("Reset week start")).toEqual({ field: "weekStart", value: null });
  expect(defaultCommand("Set default time zone to america/costa rica")).toEqual({ field: "zone", value: "America/Costa_Rica" });
  expect(defaultCommand("Cambia mi zona horaria predeterminada a UTC")).toEqual({ field: "zone", value: "UTC" });
  expect(defaultCommand("Set my default time zone to device")).toEqual({ field: "zone", value: null });
  expect(defaultCommand("Configura mi calendario predeterminado en Diseño")).toEqual({ field: "calendarId", name: "diseno" });
  expect(defaultCommand("Reset default calendar")).toEqual({ field: "calendarId", name: null });
});

it("keeps unsupported requests local and leaves other mail and calendar searches alone", () => {
  for (const query of ["set default duration to 14 minutes", "set default length to 255 min", "start my week on Friday",
    "set my default time zone to CST", "always remind me 25 hours before my events", "set default reminder to 10 months before"])
    expect(defaultCommand(query)).toHaveProperty("invalid");
  for (const query of ["Start my week on Monday?", "what is my default calendar", "meeting for 45 minutes",
    "always remind me 10 minutes before my interview", "don't change my default calendar to Studio"])
    expect(defaultCommand(query)).toBeUndefined();
});

it("requires exact calendar names and preserves qualified choices when names repeat", () => {
  const first = { id: 1, visible: true, writable: true, name: "Diseño", rowName: "Diseño", label: "Diseño · Ana" } as DisplayCalendar;
  const second = { ...first, id: 2, label: "Diseño · Luis" };
  const rows = [first, second, { ...first, visible: false }, { ...first, writable: false }];
  expect(destinations(rows, "diseno")).toEqual([first, second]);
  expect(destinations(rows, "diseno · luis")).toEqual([second]);
  expect(destinations(rows, "dis")).toEqual([]);
});
