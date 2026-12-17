import { CALENDAR_GUESTS_MAX, type CalendarAttendee, type CalendarVisibility } from "@terno/core";
import type { CalendarEvent } from "@terno/calendar/model";

export const visibilityOf = (v: unknown): CalendarVisibility =>
  v === "public" || v === "private" || v === "confidential" ? v : "default";

export function eventVisibility(detail: Record<string, unknown>): CalendarVisibility {
  const g = detail.google;
  return visibilityOf(detail.visibility ?? (record(g) ? g.visibility : undefined));
}

export const emailLeads = (e: CalendarEvent) => [...new Set(e.alerts
  .filter((a) => a.action === "email" && a.minutesBefore >= 0 && a.minutesBefore <= 40_320)
  .map((a) => a.minutesBefore))];

const record = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const meetUrl = (url: unknown) => typeof url === "string" && /^https:\/\/meet\.google\.com\/[a-z]{3}-[a-z]{4}-[a-z]{3}$/.test(url) ? url : undefined;

export function meetingOf(google: unknown): string | undefined {
  if (!record(google)) return;
  const link = meetUrl(google.hangoutLink);
  if (link || !record(google.conferenceData)) return link;
  const entries = google.conferenceData.entryPoints;
  if (!Array.isArray(entries)) return;
  for (const entry of entries) {
    if (!record(entry) || entry.entryPointType !== "video") continue;
    const url = meetUrl(entry.uri);
    if (url) return url;
  }
}

/** Only the fields already present on the user's copy. Never infer a hidden guest list. */
export function providerGuests(value: unknown): CalendarAttendee[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, CALENDAR_GUESTS_MAX).flatMap((a): CalendarAttendee[] => {
    if (!a || typeof a.email !== "string") return [];
    const answer = a.answer === "accepted" || a.answer === "declined" || a.answer === "tentative" ? a.answer : "needsAction";
    return [{ email: a.email, name: typeof a.name === "string" ? a.name : null, answer, ...(a.role === "optional" && { optional: true }) }];
  });
}
