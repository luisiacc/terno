import { describe, expect, it } from "vitest";
import { calendarFromGoogle, eventFromGoogle, eventToGoogle, googleEventId, selfAnswer, timeFromGoogle, type GoogleEvent } from "./google";
import { recurrenceOf } from "./ical-read";

// Shapes as Google's Events and CalendarList references document them (API v3).
const at = { calendarId: "c1", calendarZone: "Europe/Madrid" };

const SERIES: GoogleEvent = {
  kind: "calendar#event",
  etag: '"3181161784712000"',
  id: "abc123def456",
  status: "confirmed",
  htmlLink: "https://www.google.com/calendar/event?eid=x",
  created: "2026-12-01T10:00:00.000Z",
  updated: "2026-12-02T10:00:00.000Z",
  summary: "Standup",
  location: "Room 4",
  description: "Daily",
  colorId: "5",
  creator: { email: "ana@example.org" },
  organizer: { email: "Ana@Example.org", displayName: "Ana Ruiz" },
  start: { dateTime: "2027-01-04T09:30:00+01:00", timeZone: "Europe/Madrid" },
  end: { dateTime: "2027-01-04T09:45:00+01:00", timeZone: "Europe/Madrid" },
  recurrence: ["RRULE:FREQ=WEEKLY;BYDAY=MO,WE", "EXDATE;TZID=Europe/Madrid:20270111T093000"],
  iCalUID: "abc123def456@google.com",
  sequence: 2,
  attendees: [
    { email: "ana@example.org", displayName: "Ana Ruiz", organizer: true, responseStatus: "accepted" },
    { email: "sam@example.com", self: true, responseStatus: "tentative" },
    { email: "room@resource.calendar.google.com", resource: true, responseStatus: "accepted" },
    { email: "ben@example.org", optional: true, responseStatus: "somethingNew" },
  ],
  conferenceData: { conferenceId: "aaa-bbbb-ccc" },
  reminders: { useDefault: false, overrides: [{ method: "popup", minutes: 10 }, { method: "email", minutes: 60 }] },
  eventType: "default",
};

describe("Google's events as the model's (plan 475 stage 2)", () => {
  it("a series: its times on its zone's clock, its rule and exclusions, people, answers and reminders; what Terno doesn't model is kept", () => {
    const e = eventFromGoogle(SERIES, at)!;
    expect(e).toMatchObject({
      id: "abc123def456@google.com",
      uid: "abc123def456@google.com",
      remoteId: "abc123def456",
      etag: '"3181161784712000"',
      recurrenceId: null,
      start: { kind: "zoned", local: "2027-01-04T09:30:00", zone: "Europe/Madrid" },
      end: { kind: "zoned", local: "2027-01-04T09:45:00", zone: "Europe/Madrid" },
      recurrence: { rrule: "FREQ=WEEKLY;BYDAY=MO,WE", rdates: [], exdates: [{ kind: "zoned", local: "2027-01-11T09:30:00", zone: "Europe/Madrid" }] },
      status: "confirmed",
      busy: true,
      title: "Standup",
      location: "Room 4",
      organizer: { email: "ana@example.org", name: "Ana Ruiz" },
      alerts: [{ action: "display", minutesBefore: 10 }, { action: "email", minutesBefore: 60 }],
      sequence: 2,
      stampMs: Date.parse("2026-12-02T10:00:00.000Z"),
    });
    expect(e.attendees.map((a) => [a.email, a.role, a.answer])).toEqual([
      ["ana@example.org", "chair", "accepted"],
      ["sam@example.com", "required", "tentative"],
      ["room@resource.calendar.google.com", "non-participant", "accepted"],
      ["ben@example.org", "optional", "unknown"],
    ]);
    expect(e.extra).toEqual({ colorId: "5", conferenceData: { conferenceId: "aaa-bbbb-ccc" }, eventType: "default" });
    expect(selfAnswer(SERIES)).toBe("tentative");
  });

  it("an override names its occurrence; a cancelled one is an occurrence taken out; a deletion read from a sync has only its id", () => {
    const moved = eventFromGoogle({ id: "abc123def456_20270106T083000Z", iCalUID: "abc123def456@google.com", recurringEventId: "abc123def456", originalStartTime: { dateTime: "2027-01-06T09:30:00+01:00", timeZone: "Europe/Madrid" }, start: { dateTime: "2027-01-06T11:00:00+01:00", timeZone: "Europe/Madrid" }, end: { dateTime: "2027-01-06T11:15:00+01:00", timeZone: "Europe/Madrid" }, summary: "Standup (late)" }, at)!;
    expect(moved).toMatchObject({ uid: "abc123def456@google.com", recurrenceId: { kind: "zoned", local: "2027-01-06T09:30:00", zone: "Europe/Madrid" }, start: { local: "2027-01-06T11:00:00" }, recurrence: null });
    expect(moved.id).toMatch(/^abc123def456@google\.com#/);
    const out = eventFromGoogle({ id: "abc123def456_20270113T083000Z", status: "cancelled", recurringEventId: "abc123def456", originalStartTime: { dateTime: "2027-01-13T09:30:00+01:00", timeZone: "Europe/Madrid" } }, at)!;
    expect(out).toMatchObject({ status: "cancelled", recurrenceId: { local: "2027-01-13T09:30:00" }, start: { local: "2027-01-13T09:30:00" } });
    expect(eventFromGoogle({ id: "gone", status: "cancelled" }, at)).toBeNull();
    expect(eventFromGoogle({ status: "confirmed", start: { date: "2027-01-01" } }, at)).toBeNull();
  });

  it("times: a whole day; a time with an offset and no zone, in the calendar's zone; a zone-less time beside its zone; free time; reminders by default", () => {
    const day = eventFromGoogle({ id: "d1", start: { date: "2027-01-05" }, end: { date: "2027-01-06" }, transparency: "transparent", reminders: { useDefault: true } }, { ...at, defaultReminders: [{ method: "popup", minutes: 30 }] })!;
    expect(day).toMatchObject({ start: { kind: "date", date: "2027-01-05" }, end: { kind: "date", date: "2027-01-06" }, busy: false, alerts: [{ action: "display", minutesBefore: 30 }] });
    expect(timeFromGoogle({ dateTime: "2027-07-01T12:00:00Z" }, "Europe/Madrid")).toEqual({ kind: "zoned", local: "2027-07-01T14:00:00", zone: "Europe/Madrid" });
    expect(timeFromGoogle({ dateTime: "2027-07-01T12:00:00Z" }, null)).toEqual({ kind: "zoned", local: "2027-07-01T12:00:00", zone: "UTC" });
    expect(timeFromGoogle({ dateTime: "2027-07-01T09:00:00", timeZone: "America/New_York" }, "Europe/Madrid")).toEqual({ kind: "zoned", local: "2027-07-01T09:00:00", zone: "America/New_York" });
    // without an offset and without a zone, it isn't a time
    expect(timeFromGoogle({ dateTime: "2027-07-01T09:00:00" }, "Europe/Madrid")).toBeNull();
    expect(timeFromGoogle({ date: "2027-02-30" }, null)).toBeNull();
  });

  it("recurrence lines: RRULE, RDATE and EXDATE of every form; nothing else, and nothing that breaks out of its line", () => {
    expect(recurrenceOf(["RRULE:FREQ=DAILY;COUNT=5", "EXDATE;VALUE=DATE:20270105,20270107", "RDATE:20270110T120000Z", "DTSTART:20270101T000000Z", "RRULE:FREQ=DAILY\r\nATTENDEE:mailto:x@y"])).toEqual({
      rrule: "FREQ=DAILY;COUNT=5",
      rdates: [{ kind: "zoned", local: "2027-01-10T12:00:00", zone: "UTC" }],
      exdates: [{ kind: "date", date: "2027-01-05" }, { kind: "date", date: "2027-01-07" }],
    });
    expect(recurrenceOf(["X-FOO:1"])).toBeNull();
  });
});

describe("the model's events as Google's (plan 475 stage 2)", () => {
  it("round-trips a series: times with their zone, rule lines, people, reminders, and Google's own fields as they were", () => {
    const e = eventFromGoogle(SERIES, at)!;
    const g = eventToGoogle(e, "Europe/Madrid");
    expect(g).toMatchObject({
      summary: "Standup",
      location: "Room 4",
      description: "Daily",
      start: { dateTime: "2027-01-04T09:30:00", timeZone: "Europe/Madrid" },
      end: { dateTime: "2027-01-04T09:45:00", timeZone: "Europe/Madrid" },
      recurrence: ["RRULE:FREQ=WEEKLY;BYDAY=MO,WE", "EXDATE;TZID=Europe/Madrid:20270111T093000"],
      status: "confirmed",
      transparency: "opaque",
      reminders: { useDefault: false, overrides: [{ method: "popup", minutes: 10 }, { method: "email", minutes: 60 }] },
      colorId: "5",
      conferenceData: { conferenceId: "aaa-bbbb-ccc" },
      sequence: 2,
    });
    // an existing event keeps its iCalUID; an attendee answer Terno doesn't know isn't invented
    expect(g.iCalUID).toBeUndefined();
    expect(g.attendees).toContainEqual({ email: "ben@example.org", optional: true });
    expect(eventFromGoogle({ ...g, id: "abc123def456", iCalUID: "abc123def456@google.com" }, at)).toMatchObject({ start: e.start, end: e.end, recurrence: e.recurrence, alerts: e.alerts });
  });

  it("a new event names its UID; a floating time goes in the calendar's zone; at most five reminders; a client id is base32hex", () => {
    const e = eventFromGoogle({ id: "x", start: { dateTime: "2027-01-05T10:00:00Z" }, end: { dateTime: "2027-01-05T11:00:00Z" } }, at)!;
    const fresh = { ...e, remoteId: null, uid: "u-1@terno", start: { kind: "floating" as const, local: "2027-01-05T10:00:00" }, alerts: Array.from({ length: 7 }, (_, i) => ({ action: "display" as const, minutesBefore: i })) };
    const g = eventToGoogle(fresh, "Europe/Madrid");
    expect(g).toMatchObject({ iCalUID: "u-1@terno", start: { dateTime: "2027-01-05T10:00:00", timeZone: "Europe/Madrid" } });
    expect(g.reminders!.overrides).toHaveLength(5);
    expect(googleEventId("1B4E28BA-2FA1-11D2-883F-0016D3CCA427")).toBe("1b4e28ba2fa111d2883f0016d3cca427");
    expect(googleEventId("not-an-id!")).toBeNull();
  });
});

describe("Google's calendar list (plan 475 stage 2)", () => {
  it("each entry: its name (the user's own first), zone, access, primary, shown as Google shows it; a deleted one isn't one", () => {
    expect(calendarFromGoogle({ id: "sam@example.com", summary: "sam@example.com", summaryOverride: "Mine", timeZone: "Europe/Madrid", accessRole: "owner", primary: true, selected: true, defaultReminders: [{ method: "popup", minutes: 10 }] }, { accountId: 3, position: 0 })).toEqual({
      source: "google",
      accountId: 3,
      remoteId: "sam@example.com",
      name: "Mine",
      color: null,
      zone: "Europe/Madrid",
      access: "owner",
      primary: true,
      visible: true,
      position: 0,
      defaultReminders: [{ method: "popup", minutes: 10 }],
    });
    expect(calendarFromGoogle({ id: "es.spain#holiday@group.v.calendar.google.com", summary: "Holidays", accessRole: "reader" }, { accountId: 3, position: 1 })).toMatchObject({ access: "reader", primary: false, visible: false });
    expect(calendarFromGoogle({ id: "x", summary: "Team", accessRole: "freeBusyReader", selected: true }, { accountId: 3, position: 2 })).toMatchObject({ access: "freeBusy", visible: true });
    expect(calendarFromGoogle({ id: "y", deleted: true }, { accountId: 3, position: 3 })).toBeNull();
  });
});
