import { parseComponents, parseInvitation, vtimezoneOffset } from "@terno/core";
import { describe, expect, it } from "vitest";
import { readIcal } from "./ical-read";
import { ICAL_TAIL, escapeText, icalEvents, icalHead, vtimezoneLines, writeIcal } from "./ical-write";
import type { CalendarEvent, EventTime } from "./model";
import { zoneTimeline } from "./zone-time";

const MADRID = "Europe/Madrid";
const NOW = Date.UTC(2026, 11, 15, 12, 0, 0);
const zoned = (local: string, zone = MADRID): EventTime => ({ kind: "zoned", local, zone });

function event(more: Partial<CalendarEvent> = {}): CalendarEvent {
  return {
    id: "u-1@terno", calendarId: "", uid: "u-1@terno", recurrenceId: null,
    start: zoned("2027-03-10T09:30:00"), end: zoned("2027-03-10T10:15:00"), recurrence: null,
    status: "confirmed", busy: true, title: "Design review", location: "Room 4, 2nd floor", description: "Agenda:\n1. Grid; 2. Inspector\\notes",
    organizer: { email: "ana@example.com", name: "Ana Ruiz" },
    attendees: [
      { email: "ana@example.com", name: "Ana Ruiz", answer: "accepted", role: "chair", rsvp: false },
      { email: "bo@example.org", name: "Bo, the reviewer", answer: "needs-action", role: "required", rsvp: true },
      { email: "cy@example.net", name: null, answer: "tentative", role: "optional", rsvp: true },
    ],
    alerts: [{ action: "display", minutesBefore: 15 }], sequence: 3, stampMs: NOW, remoteId: null, etag: null, extra: {}, ...more,
  };
}

describe("writing iCalendar", () => {
  it("core's invitation reader reads a REQUEST back to the same event", () => {
    const text = writeIcal([event({ recurrence: { rrule: "FREQ=WEEKLY;BYDAY=WE;COUNT=6", rdates: [], exdates: [] } })], { method: "REQUEST", nowMs: NOW });
    const inv = parseInvitation(text)!;
    expect(inv).not.toBeNull();
    expect(inv.method).toBe("REQUEST");
    expect(inv.uid).toBe("u-1@terno");
    const e = inv.events[0]!;
    expect(e.start).toMatchObject({ kind: "instant", ms: Date.UTC(2027, 2, 10, 8, 30), zone: MADRID });
    expect(e.end).toMatchObject({ kind: "instant", ms: Date.UTC(2027, 2, 10, 9, 15) });
    expect(e.summary).toBe("Design review");
    expect(e.location).toBe("Room 4, 2nd floor");
    expect(e.status).toBe("CONFIRMED");
    expect(e.sequence).toBe(3);
    expect(e.stamp).toBe("20261215T120000Z");
    expect(e.repeats).toEqual({ freq: "WEEKLY", interval: 1 });
    expect(e.organizer).toEqual({ email: "ana@example.com", name: "Ana Ruiz" });
    expect(e.attendees.map((a) => [a.email, a.name, a.partstat, a.prop.params.RSVP?.[0] ?? null])).toEqual([
      ["ana@example.com", "Ana Ruiz", "ACCEPTED", null],
      ["bo@example.org", "Bo, the reviewer", "NEEDS-ACTION", "TRUE"],
      ["cy@example.net", null, "TENTATIVE", "TRUE"],
    ]);
    expect(inv.zones.has(MADRID)).toBe(true);
  });

  it("round-trips through its own reader: series, override, EXDATE, RDATE, all-day, floating, UTC, alerts, escaping", () => {
    const series = event({ extra: { visibility: "private" }, recurrence: { rrule: "FREQ=WEEKLY;BYDAY=WE;UNTIL=20270630T000000Z", rdates: [zoned("2027-03-12T09:30:00")], exdates: [zoned("2027-03-17T09:30:00")] } });
    const moved = event({ id: "u-1@terno#20270324T083000Z", recurrenceId: zoned("2027-03-24T09:30:00"), start: zoned("2027-03-25T16:00:00"), end: zoned("2027-03-25T17:00:00"), title: "Design review (moved)", alerts: [] });
    const allDay = event({ id: "u-2", uid: "u-2", start: { kind: "date", date: "2027-04-01" }, end: { kind: "date", date: "2027-04-03" }, organizer: null, attendees: [], alerts: [{ action: "audio", minutesBefore: 1440 }], busy: false, location: null, description: null, status: "tentative" });
    const floating = event({ id: "u-3", uid: "u-3", start: { kind: "floating", local: "2027-05-01T07:00:00" }, end: { kind: "floating", local: "2027-05-01T07:30:00" }, organizer: null, attendees: [], alerts: [], title: "Run, then \\ coffee; maybe", location: null, description: "multi\nline\ntext" });
    const utc = event({ id: "u-4", uid: "u-4", start: zoned("2027-06-01T12:00:00", "UTC"), end: zoned("2027-06-01T13:00:00", "UTC"), organizer: null, attendees: [], alerts: [{ action: "display", minutesBefore: -5 }], location: null, description: null, status: "cancelled" });
    const written = [series, moved, allDay, floating, utc];
    const back = readIcal(writeIcal(written, { method: "PUBLISH", nowMs: NOW, name: "Work, mine" }));
    expect(back.kind).toBe("ok");
    if (back.kind !== "ok") return;
    expect(back.name).toBe("Work, mine");
    expect(back.skipped).toBe(0);
    const all = back.series.flatMap((s) => [s.master, ...s.overrides]).filter((e) => e !== null);
    // DTSTAMP is when it was written, which is what stampMs reads back
    expect(all).toEqual(written.map((e) => ({ ...e, stampMs: NOW })));
    expect(back.series.map((s) => [s.uid, s.overrides.length])).toEqual([["u-1@terno", 1], ["u-2", 0], ["u-3", 0], ["u-4", 0]]);
  });

  it("written in slices (head, events a batch at a time, tail), a file is the same as written at once", () => {
    const events = Array.from({ length: 7 }, (_, i) => event({ id: `u${i}`, uid: `u${i}`, start: zoned(`2027-0${i + 1}-10T09:30:00`), end: zoned(`2027-0${i + 1}-10T10:00:00`) }));
    const opts = { method: "PUBLISH", nowMs: NOW, name: "All" } as const;
    const sliced = icalHead(events, opts) + icalEvents(events.slice(0, 3), opts) + icalEvents(events.slice(3), opts) + icalEvents([], opts) + ICAL_TAIL;
    expect(sliced).toBe(writeIcal(events, opts));
  });

  it("CANCEL marks the event cancelled and drops alerts", () => {
    const text = writeIcal([event()], { method: "CANCEL", nowMs: NOW });
    expect(text).toContain("METHOD:CANCEL\r\n");
    expect(text).toContain("STATUS:CANCELLED\r\n");
    expect(text).not.toContain("BEGIN:VALARM");
    expect(parseInvitation(text)!.events[0]!.status).toBe("CANCELLED");
  });

  it("folds every line at 75 octets without splitting a character, and unfolds to the same text", () => {
    const title = `${"Planificación trimestral ".repeat(6)}👩🏽‍💻 ünïcødé`;
    const text = writeIcal([event({ title, description: "x".repeat(400) })], { method: "PUBLISH", nowMs: NOW });
    const enc = new TextEncoder();
    for (const line of text.split("\r\n")) expect(enc.encode(line).length).toBeLessThanOrEqual(75);
    expect(text.endsWith("\r\n")).toBe(true);
    expect(parseInvitation(text)!.events[0]!.summary).toBe(title);
  });

  it("no value can start another property: line breaks are escaped, controls dropped, a bad RRULE left out", () => {
    const evil = event({ title: "Hi\r\nATTENDEE:mailto:evil@x.org", location: "a\u0000b", recurrence: { rrule: "FREQ=DAILY\r\nATTENDEE:mailto:evil@x.org", rdates: [], exdates: [] } });
    const text = writeIcal([evil], { method: "REQUEST", nowMs: NOW });
    expect(text).not.toMatch(/\r\nATTENDEE:mailto:evil/);
    expect(text).not.toMatch(/^RRULE:FREQ=DAILY/m);
    const inv = parseInvitation(text)!;
    expect(inv.events[0]!.summary).toBe("Hi\nATTENDEE:mailto:evil@x.org");
    expect(inv.events[0]!.location).toBe("ab");
    expect(inv.events[0]!.attendees.map((a) => a.email)).not.toContain("evil@x.org");
    expect(escapeText("a,b;c\\d\ne")).toBe("a\\,b\\;c\\\\d\\ne");
    // a line break of any kind is one \n (it reads back as LF)
    expect(escapeText("a\r\nb\rc")).toBe("a\\nb\\nc");
  });

  it("writes a VTIMEZONE for each zone a time names (not for UTC), and only those", () => {
    const text = writeIcal([event(), event({ id: "b", uid: "b", start: zoned("2027-01-01T10:00:00", "America/New_York"), end: zoned("2027-01-01T11:00:00", "America/New_York") }), event({ id: "c", uid: "c", start: zoned("2027-01-01T10:00:00", "UTC"), end: zoned("2027-01-01T11:00:00", "UTC") })], { method: "PUBLISH", nowMs: NOW });
    const tzids = [...text.matchAll(/^TZID:(.+)$/gm)].map((m) => m[1]);
    expect(tzids.sort()).toEqual(["America/New_York", MADRID]);
  });
});

describe("generated VTIMEZONEs", () => {
  const ms = (iso: string) => Date.parse(iso);

  function component(zone: string, from: string, to: string) {
    const text = `BEGIN:VCALENDAR\r\n${vtimezoneLines(zoneTimeline(zone)!, ms(from), ms(to)).join("\r\n")}\r\nEND:VCALENDAR\r\n`;
    return parseComponents(text)![0]!.children[0]!;
  }

  it.each(["Europe/Madrid", "America/New_York", "Australia/Sydney", "America/Santiago", "Asia/Tehran"])("%s: core's reader gets the right offset every week of the span and years past it", (zone) => {
    const vtz = component(zone, "2026-06-01T00:00:00Z", "2027-06-01T00:00:00Z");
    const tl = zoneTimeline(zone)!;
    // a regular zone's yearly rule reaches past the span; an irregular one's explicit changes cover the span and a year
    for (let t = ms("2026-01-01T00:00:00Z"); t < ms("2028-06-01T00:00:00Z"); t += 7 * 86_400_000) expect(vtimezoneOffset(vtz, tl.wallAt(t)), `${zone} ${new Date(t).toISOString()}`).toBe(tl.offsetAt(t));
  });

  it("a regular zone ends in two yearly rules, which hold years later", () => {
    const vtz = component("Europe/Madrid", "2026-06-01T00:00:00Z", "2026-07-01T00:00:00Z");
    const rules = vtz.children.flatMap((o) => o.props.filter((p) => p.name === "RRULE").map((p) => `${o.name} ${p.value}`));
    expect(rules.sort()).toEqual(["DAYLIGHT FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU", "STANDARD FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU"]);
    const tl = zoneTimeline("Europe/Madrid")!;
    for (const iso of ["2035-01-15T12:00:00Z", "2035-07-15T12:00:00Z", "2041-03-31T00:30:00Z", "2041-03-31T01:30:00Z"]) expect(vtimezoneOffset(vtz, tl.wallAt(ms(iso))), iso).toBe(tl.offsetAt(ms(iso)));
  });

  it("a zone without changes has one observance", () => {
    const vtz = component("Asia/Tokyo", "2026-06-01T00:00:00Z", "2027-06-01T00:00:00Z");
    expect(vtz.children.map((c) => c.name)).toEqual(["STANDARD"]);
    expect(vtimezoneOffset(vtz, Date.UTC(2030, 0, 1))).toBe(9 * 3_600_000);
  });
});
