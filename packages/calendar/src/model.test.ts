import { describe, expect, it } from "vitest";
import { attendeeAnswerOf, attendeeRoleOf, eventShape, eventStatusOf, isLong, readCalendar, readEvent, readEventTime } from "./model";

const good = {
  id: "e1", calendarId: "c1", uid: "u@x", recurrenceId: null,
  start: { kind: "zoned", local: "2024-05-01T09:00:00", zone: "Europe/Madrid" },
  end: { kind: "zoned", local: "2024-05-01T10:00:00", zone: "Europe/Madrid" },
  recurrence: { rrule: "FREQ=WEEKLY", rdates: [], exdates: [{ kind: "zoned", local: "2024-05-08T09:00:00", zone: "Europe/Madrid" }] },
  status: "confirmed", busy: true, title: "Standup", location: null, description: null,
  organizer: { email: "Ana@Example.com", name: "Ana" },
  attendees: [{ email: "bo@example.com", name: null, answer: "accepted", role: "required", rsvp: true }],
  alerts: [{ action: "display", minutesBefore: 10 }], sequence: 2, stampMs: 1_700_000_000_000, remoteId: null, etag: null, extra: {},
};

describe("the calendar model", () => {
  it("reads a stored event back as it was (addresses lower case)", () => {
    const e = readEvent(good)!;
    expect(e).toMatchObject({ ...good, organizer: { email: "ana@example.com", name: "Ana" } });
    expect(eventShape(e)).toBe("master");
  });

  it("reads values it doesn't know as unknown, never refusing the event (plan 267)", () => {
    const e = readEvent({ ...good, status: "postponed", attendees: [{ email: "x@y.z", name: null, answer: "maybe-later", role: "observer", rsvp: false }], alerts: [{ action: "pigeon", minutesBefore: 5 }] })!;
    expect(e.status).toBe("unknown");
    expect(e.attendees[0]).toMatchObject({ answer: "unknown", role: "unknown" });
    expect(e.alerts[0]!.action).toBe("unknown");
    expect([eventStatusOf("cancelled"), attendeeAnswerOf("declined"), attendeeRoleOf("chair"), eventStatusOf(7)]).toEqual(["cancelled", "declined", "chair", "unknown"]);
  });

  it("refuses broken structure: impossible times, unknown zones, a date ending a timed event, a series that is also an override", () => {
    expect(readEvent({ ...good, start: { kind: "zoned", local: "2024-02-30T09:00:00", zone: "Europe/Madrid" } })).toBeNull();
    expect(readEvent({ ...good, start: { kind: "zoned", local: "2024-05-01T09:00:00", zone: "CEST" } })).toBeNull();
    expect(readEvent({ ...good, end: { kind: "date", date: "2024-05-02" } })).toBeNull();
    expect(readEvent({ ...good, recurrenceId: good.start })).toBeNull();
    expect(readEvent({ ...good, id: "" })).toBeNull();
    expect(readEvent({ ...good, recurrence: { rrule: null, rdates: [{ kind: "nope" }], exdates: [] } })).toBeNull();
    expect(readEventTime({ kind: "date", date: "2024-13-01" })).toBeNull();
    expect(readEventTime({ kind: "floating", local: "2024-01-01T00:00:00" })).toEqual({ kind: "floating", local: "2024-01-01T00:00:00" });
  });

  it("an override and a single event have their shapes", () => {
    expect(eventShape({ recurrenceId: good.start as never, recurrence: null })).toBe("override");
    expect(eventShape({ recurrenceId: null, recurrence: null })).toBe("single");
  });

  it("long means more than 24 hours", () => {
    expect(isLong(0, 86_400_000)).toBe(false);
    expect(isLong(0, 86_400_001)).toBe(true);
  });

  it("reads a calendar; an unknown source is refused, an unknown access is unknown", () => {
    const cal = { id: "c1", source: "google", accountId: 3, remoteId: "primary", name: "Work", color: "blue", zone: "Europe/Madrid", access: "owner", primary: true, visible: true, position: 0 };
    expect(readCalendar(cal)).toEqual(cal);
    expect(readCalendar({ ...cal, source: "caldav" })).toBeNull();
    expect(readCalendar({ ...cal, access: "delegate" })!.access).toBe("unknown");
    expect(readCalendar({ ...cal, zone: "Nowhere/Place" })!.zone).toBeNull();
  });
});
