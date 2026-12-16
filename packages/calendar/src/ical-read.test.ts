import { GOOGLE_INVITE, ICLOUD_INVITE, OUTLOOK_INVITE } from "@terno/core/ics-fixtures";
import { describe, expect, it } from "vitest";
import { readIcal } from "./ical-read";
import { expandAll } from "./recurrence";

const cal = (body: string, head = "METHOD:PUBLISH") => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//x//y//EN\r\n${head}\r\n${body}END:VCALENDAR\r\n`;
const vevent = (lines: string[]) => `BEGIN:VEVENT\r\n${lines.join("\r\n")}\r\nEND:VEVENT\r\n`;

describe("reading an iCalendar file", () => {
  it("reads the invitations plan 464 knows (Google, Outlook, iCloud) as events", () => {
    for (const text of [GOOGLE_INVITE, OUTLOOK_INVITE, ICLOUD_INVITE]) {
      const r = readIcal(text);
      expect(r.kind).toBe("ok");
      if (r.kind !== "ok") continue;
      expect(r.method).toBe("REQUEST");
      expect(r.series).toHaveLength(1);
      const e = r.series[0]!.master ?? r.series[0]!.overrides[0]!;
      expect(e.title.length).toBeGreaterThan(0);
      expect(e.organizer?.email).toMatch(/@/);
      expect(e.attendees.length).toBeGreaterThan(0);
      // every time resolves to an IANA zone, UTC, a date or floating: never a Windows name
      expect(e.start.kind === "zoned" ? e.start.zone : "ok").toMatch(/^(ok|UTC|[A-Za-z_]+\/[A-Za-z_/+-]+)$/);
    }
  });

  it("an Outlook zone name becomes its IANA zone; a zone only the file defines is placed by its VTIMEZONE, in UTC", () => {
    const r = readIcal(cal(
      [
        "BEGIN:VTIMEZONE", "TZID:My Office Time", "BEGIN:STANDARD", "DTSTART:16010101T030000", "TZOFFSETFROM:+0200", "TZOFFSETTO:+0100", "RRULE:FREQ=YEARLY;BYDAY=-1SU;BYMONTH=10", "END:STANDARD",
        "BEGIN:DAYLIGHT", "DTSTART:16010101T020000", "TZOFFSETFROM:+0100", "TZOFFSETTO:+0200", "RRULE:FREQ=YEARLY;BYDAY=-1SU;BYMONTH=3", "END:DAYLIGHT", "END:VTIMEZONE", "",
      ].join("\r\n") +
        vevent(["UID:a", "DTSTART;TZID=W. Europe Standard Time:20270705T090000", "DTEND;TZID=W. Europe Standard Time:20270705T100000", "SUMMARY:Windows"]) +
        vevent(["UID:b", "DTSTART;TZID=My Office Time:20270705T090000", "DURATION:PT1H", "SUMMARY:Custom"]) +
        vevent(["UID:c", "DTSTART;TZID=Nowhere Time:20270705T090000", "SUMMARY:Lost"]),
    ));
    if (r.kind !== "ok") throw new Error(r.reason);
    expect(r.series.map((s) => [s.uid, s.master!.start, s.master!.end])).toEqual([
      ["a", { kind: "zoned", local: "2027-07-05T09:00:00", zone: "Europe/Berlin" }, { kind: "zoned", local: "2027-07-05T10:00:00", zone: "Europe/Berlin" }],
      ["b", { kind: "zoned", local: "2027-07-05T07:00:00", zone: "UTC" }, { kind: "zoned", local: "2027-07-05T08:00:00", zone: "UTC" }],
    ]);
    expect(r.skipped).toBe(1);
    expect(r.notes).toEqual([{ uid: "c", reason: "zone" }]);
  });

  it("groups a series' master and overrides by UID, whatever the order; the newer copy of a duplicate wins", () => {
    const r = readIcal(cal(
      vevent(["UID:s", "RECURRENCE-ID;TZID=Europe/Madrid:20270106T090000", "DTSTART;TZID=Europe/Madrid:20270106T120000", "DTEND;TZID=Europe/Madrid:20270106T130000", "SEQUENCE:1", "SUMMARY:Moved"]) +
        vevent(["UID:s", "DTSTART;TZID=Europe/Madrid:20261230T090000", "DTEND;TZID=Europe/Madrid:20261230T100000", "RRULE:FREQ=WEEKLY;COUNT=4", "EXDATE;TZID=Europe/Madrid:20270113T090000,20270120T090000", "SEQUENCE:0", "SUMMARY:Old"]) +
        vevent(["UID:s", "DTSTART;TZID=Europe/Madrid:20261230T090000", "DTEND;TZID=Europe/Madrid:20261230T100000", "RRULE:FREQ=WEEKLY;COUNT=4", "EXDATE;TZID=Europe/Madrid:20270113T090000", "SEQUENCE:2", "SUMMARY:Weekly"]) +
        vevent(["UID:s", "RECURRENCE-ID:20270106T080000Z", "DTSTART;TZID=Europe/Madrid:20270106T110000", "DTEND;TZID=Europe/Madrid:20270106T120000", "SEQUENCE:0", "SUMMARY:Stale move"]),
    ));
    if (r.kind !== "ok") throw new Error(r.reason);
    expect(r.series).toHaveLength(1);
    const s = r.series[0]!;
    expect(s.master!.title).toBe("Weekly");
    expect(s.master!.recurrence).toEqual({ rrule: "FREQ=WEEKLY;COUNT=4", rdates: [], exdates: [{ kind: "zoned", local: "2027-01-13T09:00:00", zone: "Europe/Madrid" }] });
    // the two RECURRENCE-IDs name the same instant in different zones: one occurrence
    expect(s.overrides.map((o) => o.title)).toEqual(["Moved"]);
    expect(r.skipped).toBe(2);
    expect(r.notes.every((n) => n.reason === "duplicate")).toBe(true);
    const got = expandAll(s, Date.UTC(2026, 0, 1), Date.UTC(2028, 0, 1)) as { eventId: string }[];
    expect(got.map((i) => i.eventId)).toEqual(["s", "s#20270106T080000Z", "s"]);
  });

  it("reads all-day, floating, DURATION, alerts, transparency, roles and unknown values", () => {
    const r = readIcal(cal(
      vevent(["UID:d", "DTSTART;VALUE=DATE:20270401", "SUMMARY:Trip", "TRANSP:TRANSPARENT", "STATUS:POSTPONED"]) +
        vevent([
          "UID:f", "DTSTART:20270401T070000", "DURATION:P1DT2H", "SUMMARY:Floating", "STATUS:TENTATIVE",
          "ATTENDEE;ROLE=OPT-PARTICIPANT;PARTSTAT=X-MAYBE;RSVP=TRUE;CN=Bo:mailto:BO@x.org", "ATTENDEE;ROLE=X-OBSERVER:mailto:cy@x.org",
          "BEGIN:VALARM", "ACTION:DISPLAY", "TRIGGER:-PT1H30M", "DESCRIPTION:x", "END:VALARM",
          "BEGIN:VALARM", "ACTION:AUDIO", "TRIGGER;RELATED=END:PT0S", "END:VALARM",
          "BEGIN:VALARM", "ACTION:X-PIGEON", "TRIGGER:PT5M", "END:VALARM",
        ]),
    ));
    if (r.kind !== "ok") throw new Error(r.reason);
    const [d, f] = r.series.map((s) => s.master!);
    expect(d).toMatchObject({ start: { kind: "date", date: "2027-04-01" }, end: { kind: "date", date: "2027-04-02" }, busy: false, status: "unknown" });
    expect(f).toMatchObject({ start: { kind: "floating", local: "2027-04-01T07:00:00" }, end: { kind: "floating", local: "2027-04-02T09:00:00" }, status: "tentative" });
    expect(f!.attendees).toEqual([
      { email: "bo@x.org", name: "Bo", answer: "unknown", role: "optional", rsvp: true },
      { email: "cy@x.org", name: null, answer: "needs-action", role: "unknown", rsvp: false },
    ]);
    expect(f!.alerts).toEqual([{ action: "display", minutesBefore: 90 }, { action: "unknown", minutesBefore: -5 }]);
  });

  it("is bounded: past maxBytes it isn't read, past maxEvents the rest are counted as skipped", () => {
    const many = Array.from({ length: 30 }, (_, i) => vevent([`UID:e${i}`, "DTSTART:20270101T090000Z", "SUMMARY:x"])).join("");
    const r = readIcal(cal(many), { limits: { maxEvents: 10 } });
    if (r.kind !== "ok") throw new Error(r.reason);
    expect(r.series).toHaveLength(10);
    expect(r.skipped).toBe(20);
    expect(r.notes[0]).toEqual({ uid: "e10", reason: "limit" });
    expect(readIcal(cal(many), { limits: { maxBytes: 100 } })).toEqual({ kind: "unreadable", reason: "size" });
    expect(readIcal(new TextEncoder().encode(cal(many)), { limits: { maxBytes: 100 } })).toEqual({ kind: "unreadable", reason: "size" });
  });

  it("an import larger than an invitation's caps reads (plan 464's 256 KB / 4000 lines don't apply)", () => {
    const many = Array.from({ length: 3000 }, (_, i) => vevent([`UID:e${i}`, "DTSTART:20270101T090000Z", "DTEND:20270101T100000Z", `SUMMARY:${"Long title ".repeat(8)}${i}`])).join("");
    const text = cal(many);
    expect(text.length).toBeGreaterThan(256 * 1024);
    const r = readIcal(text);
    expect(r.kind === "ok" && r.series.length).toBe(3000);
  });

  it("skips what it can't read and says why; a broken file is unreadable", () => {
    const r = readIcal(cal(vevent(["SUMMARY:no uid", "DTSTART:20270101T090000Z"]) + vevent(["UID:x", "SUMMARY:no start"]) + vevent(["UID:y", "DTSTART:20270230T090000Z"])));
    if (r.kind !== "ok") throw new Error(r.reason);
    expect(r.notes).toEqual([{ uid: null, reason: "uid" }, { uid: "x", reason: "start" }, { uid: "y", reason: "start" }]);
    expect(readIcal("BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nEND:VCALENDAR\r\n")).toEqual({ kind: "unreadable", reason: "syntax" });
    expect(readIcal("BEGIN:VCARD\r\nEND:VCARD\r\n")).toEqual({ kind: "unreadable", reason: "calendar" });
  });
});
