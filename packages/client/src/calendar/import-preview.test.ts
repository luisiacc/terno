import { expect, it } from "vitest";
import { importPreview } from "./import-preview";

it("reports cancellations and caps the review without expanding repeated events", () => {
  const events = Array.from({ length: 12 }, (_, i) => [
    "BEGIN:VEVENT", "UID:" + i, "SUMMARY:Review", "DTSTART:20261221T140000Z", "DTEND:20261221T150000Z", "RRULE:FREQ=DAILY", "END:VEVENT",
  ]).flat();
  const preview = importPreview(["BEGIN:VCALENDAR", "VERSION:2.0", "METHOD:CANCEL", ...events, "END:VCALENDAR"].join("\r\n"));
  expect(preview).toMatchObject({ cancels: true, more: 4, skipped: 0 });
  expect(preview.events).toHaveLength(8);
  expect(importPreview("invalid").events).toEqual([]);
});
