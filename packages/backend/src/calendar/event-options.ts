import type { CalendarAttendee, CalendarVisibility } from "@terno/core";
import type { CalendarEvent } from "@terno/calendar/model";

export const visibilityOf = (v: unknown): CalendarVisibility =>
  v === "public" || v === "private" || v === "confidential" ? v : "default";

export function eventVisibility(detail: Record<string, unknown>): CalendarVisibility {
  const g = detail.google;
  return visibilityOf(detail.visibility ?? (g && typeof g === "object" && "visibility" in g ? g.visibility : undefined));
}

export const emailLeads = (e: CalendarEvent) => [...new Set(e.alerts
  .filter((a) => a.action === "email" && a.minutesBefore >= 0 && a.minutesBefore <= 40_320)
  .map((a) => a.minutesBefore))];

export function meetingOf(google: unknown): string | undefined {
  if (!google || typeof google !== "object" || !("hangoutLink" in google)) return;
  const url = google.hangoutLink;
  if (typeof url === "string" && /^https:\/\/meet\.google\.com\/[a-z]{3}-[a-z]{4}-[a-z]{3}$/.test(url)) return url;
}

/** Only the fields already present on the user's copy. Never infer a hidden guest list. */
export function providerGuests(value: unknown): CalendarAttendee[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 100).flatMap((a): CalendarAttendee[] => {
    if (!a || typeof a.email !== "string") return [];
    const answer = a.answer === "accepted" || a.answer === "declined" || a.answer === "tentative" ? a.answer : "needsAction";
    return [{ email: a.email, name: typeof a.name === "string" ? a.name : null, answer, ...(a.role === "optional" && { optional: true }) }];
  });
}
