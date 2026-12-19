import { expect, it } from "vitest";
import { downloadRoster, feedUrl, rosterRows } from "./feeds";
import type { CalendarRecord } from "@terno/store";

it("reads only an explicit HTTPS roster, without redirects, cookies, alerts or organizer rights", async () => {
  expect(() => feedUrl("file:///tmp/roster")).toThrow();
  expect(() => feedUrl("https://user:pass@example.org/")).toThrow();
  const url = "https://roster.example.org/team.ics";
  const read = await downloadRoster(async (_, init) => {
    expect(init).toMatchObject({ redirect: "error", credentials: "omit" });
    return new Response(["BEGIN:VCALENDAR", "VERSION:2.0", "BEGIN:VEVENT", "UID:season", "DTSTART:20270505T120000Z",
      "DTEND:20270505T130000Z", "RRULE:FREQ=DAILY;COUNT=2", "ORGANIZER:mailto:example@example.org",
      "BEGIN:VALARM", "ACTION:DISPLAY", "TRIGGER:-PT15M", "END:VALARM", "END:VEVENT", "END:VCALENDAR", ""].join("\r\n"));
  }, url);
  const [saved] = await rosterRows(read, { id: 1, zone: "UTC" } as CalendarRecord, Date.UTC(2027, 0), () => "sync", async () => {});
  expect(saved?.input).toMatchObject({ organizer: null, detail: { alerts: [] } });
  expect(saved?.instances).toHaveLength(2);
  await expect(downloadRoster(async () => new Response("BEGIN:VCALENDAR"), url)).rejects.toMatchObject({ code: "BAD_REQUEST" });
});
