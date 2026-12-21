import { expect, it } from "vitest";
import { quickEntry } from "./quick-entry";

it("suggests a slot and an optional place in English and Spanish, without guessing invalid dates", () => {
  const parse = (title: string) => quickEntry(title, new Date(2027, 0, 4).getTime(), "Europe/Madrid");
  expect(parse("Strategy call with Elena tomorrow 2pm-3pm at Blue Bottle")).toMatchObject({
    title: "Strategy call with Elena", location: "Blue Bottle", start: { local: "2027-01-05T14:00" }, end: { local: "2027-01-05T15:00" },
  });
  expect(parse("Lunch tomorrow 1pm to 2pm at Cafe Central")).toEqual(parse("Lunch tomorrow 1pm-2pm at Cafe Central"));
  expect(parse("Almuerzo mañana 13:00 a 14:00 en Centro")?.end).toMatchObject({ local: "2027-01-05T14:00" });
  expect(parse("Brand audit with Nadia Friday 2:30pm for 45 min at Cafe Milo")).toMatchObject({
    title: "Brand audit with Nadia", location: "Cafe Milo", start: { local: "2027-01-08T14:30" }, end: { local: "2027-01-08T15:15" },
  });
  expect(parse("Viaje viernes 14:30 durante 45 minutos")?.end).toMatchObject({ local: "2027-01-08T15:15" });
  expect(parse("Travel tue 4:45am 45 min")?.end).toMatchObject({ local: "2027-01-05T05:30" });
  expect(parse("Viaje mañana a las 23:30 1 hora en Madrid")?.end).toMatchObject({ local: "2027-01-06T00:30" });
  expect(parse("Lunch today 12-1pm")?.start).toMatchObject({ local: "2027-01-04T12:00" });
  expect(parse("Event today 25:30")).toBeNull();
  expect(parse("Project 22")).toBeNull();
  expect(parse("Launch Mar 15")).toBeNull();
  expect(parse("Launch Mar 15 for 2 hours")).toBeNull();
  expect(parse("Launch Friday at 15 for 2 hours")?.end).toMatchObject({ local: "2027-01-08T17:00" });
  expect(parse("Agenda mar 15:00")?.start).toMatchObject({ local: "2027-01-05T15:00" });
  expect(parse("2 hours of planning tomorrow 9am 15 min")?.end).toMatchObject({ local: "2027-01-05T09:15" });
});

it("uses the chosen time zone's day and duration unless a length was typed", () => {
  const parse = (text: string) => quickEntry(text, Date.parse("2027-01-04T23:30Z"), "Asia/Tokyo", 30);
  expect(parse("Lunch today 1pm")).toMatchObject({ start: { zone: "Asia/Tokyo", local: "2027-01-05T13:00" }, end: { local: "2027-01-05T13:30" } });
  expect(parse("Lunch today 1pm for 45 min")?.end).toMatchObject({ local: "2027-01-05T13:45" });
});
