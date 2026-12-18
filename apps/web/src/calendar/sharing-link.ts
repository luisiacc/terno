import type { CalendarInfo } from "@terno/core";

// The provider owns the permission editor. Outlook offers a calendar chooser on its sharing page.
export function sharingLink(sharing: NonNullable<CalendarInfo["sharing"]>, email: string | undefined) {
  if (!email) return null;
  if (sharing.provider === "outlook") {
    const personal = /@(outlook|hotmail|live|msn)\./i.test(email);
    return personal ? "https://outlook.live.com/calendar/0/options/calendar/SharedCalendars" : "https://outlook.office.com/calendar/options/calendar/SharedCalendars";
  }
  const id = btoa(Array.from(new TextEncoder().encode(sharing.calendarId), (b) => String.fromCharCode(b)).join(""))
    .replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
  return `https://calendar.google.com/calendar/r/settings/calendar/${id}?authuser=${encodeURIComponent(email)}`;
}
