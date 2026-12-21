import { expect, it } from "vitest";
import { importPreview } from "./import-preview";

it("caps the review without expanding repeated events", () => {
  const events = Array.from({ length: 12 }, (_, i) => [
    "BEGIN:VEVENT", "UID:" + i, "SUMMARY:Review", "DTSTART:20261221T140000Z", "DTEND:20261221T150000Z", "RRULE:FREQ=DAILY", "END:VEVENT",
  ]).flat();
  const preview = importPreview(["BEGIN:VCALENDAR", "VERSION:2.0", ...events, "END:VCALENDAR"].join("\r\n"));
  expect(preview).toMatchObject({ cancels: false, more: 4, skipped: 0 });
  expect(preview.events).toHaveLength(8);
  const lateCancel = ["BEGIN:VCALENDAR", "VERSION:2.0", ...events, "END:VCALENDAR"].join("\r\n").replace("UID:11", "UID:11\r\nSTATUS:CANCELLED");
  expect(importPreview(lateCancel).cancels).toBe(true);
  expect(importPreview("invalid").events).toEqual([]);
});

it("recognizes a cancelled occurrence without DTSTART and rejects mixed UIDs", () => {
  const file = (...ids: string[]) => ["BEGIN:VCALENDAR", "VERSION:2.0", "METHOD:CANCEL", ...ids.flatMap((id) =>
    ["BEGIN:VEVENT", "UID:" + id, "RECURRENCE-ID:20261022T120000Z", "SUMMARY:Class", "END:VEVENT"]), "END:VCALENDAR"].join("\r\n");
  expect(importPreview(file("a"))).toMatchObject({ cancels: true, events: [{ title: "Class" }], skipped: 0 });
  expect(importPreview(file("a").replace("METHOD:CANCEL", "METHOD:CAN\r\n CEL"))).toMatchObject({ cancels: true, events: [{ title: "Class" }] });
  expect(importPreview(file("a", "b"))).toMatchObject({ cancels: false, events: [] });
});
