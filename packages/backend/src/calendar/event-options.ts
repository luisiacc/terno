import { meetingLink, CALENDAR_GUESTS_MAX, type CalendarAttendee, type CalendarVisibility } from "@terno/core";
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
function conferenceUrl(value: unknown) {
  const link = meetingLink(value);
  return link?.provider ? link.href : undefined;
}

export function outlookConference(graph: unknown): string | undefined {
  if (!record(graph)) return;
  return conferenceUrl(record(graph.onlineMeeting) ? graph.onlineMeeting.joinUrl : undefined) ?? conferenceUrl(graph.onlineMeetingUrl);
}

export function meetingOf(google: unknown): string | undefined {
  if (!record(google)) return;
  const link = conferenceUrl(google.hangoutLink);
  if (link || !record(google.conferenceData)) return link;
  const entries = google.conferenceData.entryPoints;
  if (!Array.isArray(entries)) return;
  for (const entry of entries) {
    if (!record(entry) || entry.entryPointType !== "video") continue;
    const url = conferenceUrl(entry.uri);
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
