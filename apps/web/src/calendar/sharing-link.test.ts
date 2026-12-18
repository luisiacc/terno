import { expect, it } from "vitest";
import { sharingLink } from "./sharing-link";

it("targets the Google calendar and account without treating IDs as URL syntax", () => {
  const google = { provider: "google", calendarId: "team+work@group.calendar.google.com" } as const;
  const url = new URL(sharingLink(google, "sam+team@example.com")!);
  expect(url.origin).toBe("https://calendar.google.com");
  expect(url.pathname).toBe("/calendar/r/settings/calendar/" + btoa(google.calendarId).replace(/=+$/, ""));
  expect(url.searchParams.get("authuser")).toBe("sam+team@example.com");
  expect(sharingLink(google, undefined)).toBeNull();
});

it("opens the provider's shared calendars page for personal and work accounts", () => {
  const outlook = { provider: "outlook", tenant: "consumers" } as const;
  expect(sharingLink(outlook, "sam@custom.example")).toBe("https://outlook.live.com/calendar/0/options/calendar/SharedCalendars");
  expect(sharingLink({ ...outlook, tenant: "organizations" }, "sam@example.com")).toBe("https://outlook.office.com/calendar/options/calendar/SharedCalendars");
  expect(sharingLink(outlook, undefined)).toBeNull();
});
