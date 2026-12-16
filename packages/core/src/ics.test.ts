import { describe, expect, it } from "vitest";
import { durationMs, ICS_MAX_BYTES, ICS_MAX_LINES, icsPerson, parseComponents, parseInvitation, parseProp, unescapeText, vtimezoneOffset } from "./ics";
import { GOOGLE_INVITE, ICLOUD_INVITE, invite, OUTLOOK_INVITE } from "./ics-fixtures";

describe("content lines", () => {
  it("reads parameters, quoted values with separators, several values", () => {
    const p = parseProp('ATTENDEE;CN="Ruiz, Ana: PM";DELEGATED-FROM="mailto:a@x.org","mailto:b@x.org";RSVP=TRUE:mailto:ana@x.org')!;
    expect(p.name).toBe("ATTENDEE");
    expect(p.params.CN).toEqual(["Ruiz, Ana: PM"]);
    expect(p.params["DELEGATED-FROM"]).toEqual(["mailto:a@x.org", "mailto:b@x.org"]);
    expect(p.value).toBe("mailto:ana@x.org");
    expect(parseProp("NOCOLON")).toBeNull();
    expect(parseProp('X;CN="open:quote')).toBeNull();
  });

  it("unescapes text", () => expect(unescapeText("a\\, b\\; c\\nd\\\\e\\N")).toBe("a, b; c\nd\\e\n"));

  it("unfolds lines (Google folds the attendee mid-word)", () => {
    const inv = parseInvitation(GOOGLE_INVITE)!;
    const sam = inv.events[0]!.attendees.find((a) => a.email === "sam@example.com")!;
    expect(sam.prop.params.RSVP).toEqual(["TRUE"]);
    expect(inv.events[0]!.attendees[0]!.prop.params["X-NUM-GUESTS"]).toEqual(["0"]);
  });

  it("takes LF-only text", () => expect(parseInvitation(ICLOUD_INVITE.replace(/\r\n/g, "\n"))?.uid).toBe("9F1C2B3A-1111-4C3D-9E8F-0A1B2C3D4E5F"));

  it("plan 475: a calendar file's import reads past an invitation's caps only when it asks to", () => {
    const events = Array.from({ length: ICS_MAX_LINES }, (_, i) => `BEGIN:VEVENT\r\nUID:${i}\r\nEND:VEVENT`).join("\r\n");
    const file = `BEGIN:VCALENDAR\r\n${events}\r\nEND:VCALENDAR\r\n`;
    expect(parseComponents(file)).toBeNull();
    expect(parseComponents(file, { maxBytes: 4 * ICS_MAX_BYTES, maxLines: 4 * ICS_MAX_LINES })?.[0]?.children).toHaveLength(ICS_MAX_LINES);
    expect(parseComponents(file, { maxBytes: 1024, maxLines: 4 * ICS_MAX_LINES })).toBeNull();
  });

  it("plan 475: icsPerson reads an ORGANIZER or ATTENDEE as the invitation does", () => {
    expect(icsPerson(parseProp('ATTENDEE;CN="Ruiz, Ana":mailto:Team%2BPlanning@X.org')!)).toEqual({ email: "team+planning@x.org", name: "Ruiz, Ana" });
    expect(icsPerson(parseProp("ORGANIZER:urn:uuid:1")!)).toEqual({ email: null, name: null });
  });
});

describe("an invitation", () => {
  it("as Google writes it: IANA zone, people, text", () => {
    const inv = parseInvitation(GOOGLE_INVITE)!;
    expect(inv.method).toBe("REQUEST");
    expect(inv.uid).toBe("7kq2designreview@google.com");
    const e = inv.events[0]!;
    expect(e).toMatchObject({ recurrenceId: null, sequence: 0, stamp: "20261214T120000Z", summary: "Design review", location: "Room 4, Riverside", status: "CONFIRMED", repeats: null, organizers: 1 });
    expect(e.organizer).toEqual({ email: "ana.ruiz@example.org", name: "Ana Ruiz" });
    // 16:00 in London in January is 16:00 UTC
    expect(e.start).toMatchObject({ kind: "instant", ms: Date.UTC(2027, 0, 15, 16), zone: "Europe/London" });
    expect(e.end).toMatchObject({ kind: "instant", ms: Date.UTC(2027, 0, 15, 17) });
    expect(e.attendees.map((a) => [a.email, a.partstat])).toEqual([["ana.ruiz@example.org", "ACCEPTED"], ["sam@example.com", "NEEDS-ACTION"]]);
  });

  it("as Exchange writes it: a Windows zone from its VTIMEZONE, either side of the clock change", () => {
    const inv = parseInvitation(OUTLOOK_INVITE)!;
    const e = inv.events[0]!;
    // 09:30 Eastern in January is UTC−5
    expect(e.start).toMatchObject({ kind: "instant", ms: Date.UTC(2027, 0, 5, 14, 30), zone: null, label: "Eastern Standard Time" });
    expect(e.repeats).toEqual({ freq: "WEEKLY", interval: 1 });
    expect(e.attendees[0]!.email).toBe("sam@example.com");
    const summer = parseInvitation(OUTLOOK_INVITE.replace(/20270105T/g, "20270706T"))!.events[0]!;
    expect(summer.start).toMatchObject({ kind: "instant", ms: Date.UTC(2027, 6, 6, 13, 30) });
    // the day after the March change (the second Sunday, 14 March 2027)
    const zone = inv.zones.get("Eastern Standard Time")!;
    expect(vtimezoneOffset(zone, Date.UTC(2027, 2, 13, 12))).toBe(-5 * 3_600_000);
    expect(vtimezoneOffset(zone, Date.UTC(2027, 2, 15, 12))).toBe(-4 * 3_600_000);
    // and back on the first Sunday of November (7 November 2027)
    expect(vtimezoneOffset(zone, Date.UTC(2027, 10, 6, 12))).toBe(-4 * 3_600_000);
    expect(vtimezoneOffset(zone, Date.UTC(2027, 10, 8, 12))).toBe(-5 * 3_600_000);
  });

  it("as iCloud writes it: all day, quoted names", () => {
    const e = parseInvitation(ICLOUD_INVITE)!.events[0]!;
    expect(e.start).toEqual({ kind: "date", date: "2027-02-20" });
    expect(e.end).toEqual({ kind: "date", date: "2027-02-21" });
    expect(e.organizer?.name).toBe("Lena Ortiz");
    expect(e.summary).toBe("Lena’s birthday picnic");
    expect(e.sequence).toBe(1);
  });

  it("reads UTC, floating, a zone it can't resolve, and an abbreviation as unresolved", () => {
    expect(parseInvitation(invite())!.events[0]!.start).toMatchObject({ kind: "instant", ms: Date.UTC(2027, 2, 1, 10), zone: "UTC" });
    expect(parseInvitation(invite({ start: ":20270301T100000", end: ":20270301T110000" }))!.events[0]!.start).toEqual({ kind: "floating", wall: Date.UTC(2027, 2, 1, 10) });
    expect(parseInvitation(invite({ start: ";TZID=Somewhere Odd:20270301T100000" }))!.events[0]!.start).toEqual({ kind: "unresolved", wall: Date.UTC(2027, 2, 1, 10), label: "Somewhere Odd" });
    // the runtime takes "EST" as one place: a name like it is never a region
    expect(parseInvitation(invite({ start: ";TZID=EST:20270301T100000" }))!.events[0]!.start?.kind).toBe("unresolved");
  });

  it("follows the RFC for a missing end: a date lasts the day, a time has no length; DURATION counts", () => {
    expect(parseInvitation(invite({ start: ";VALUE=DATE:20270301", end: null }))!.events[0]!.end).toEqual({ kind: "date", date: "2027-03-02" });
    expect(parseInvitation(invite({ end: null }))!.events[0]!.end).toBeNull();
    const d = parseInvitation(invite({ end: null, extra: ["DURATION:PT1H30M"] }))!.events[0]!;
    expect(d.end).toMatchObject({ kind: "instant", ms: Date.UTC(2027, 2, 1, 11, 30) });
    expect(durationMs("P1W")).toBe(7 * 86_400_000);
    expect(durationMs("-PT15M")).toBe(-900_000);
    expect(durationMs("P")).toBeNull();
    expect(durationMs("PT")).toBeNull();
  });

  it("adds a DURATION's days on the event's calendar and its hours as elapsed time, across DST (Codex code review #13)", () => {
    // New York springs forward on March 14, 2027: noon plus a day is noon EDT (16:00Z), 23 hours later
    const day = parseInvitation(invite({ start: ";TZID=America/New_York:20270313T120000", end: null, extra: ["DURATION:P1D"] }))!.events[0]!;
    expect(day.end).toMatchObject({ kind: "instant", ms: Date.UTC(2027, 2, 14, 16), wall: Date.UTC(2027, 2, 14, 12) });
    // 1:00 EST plus two hours is 4:00 EDT on the clock
    const hours = parseInvitation(invite({ start: ";TZID=America/New_York:20270314T010000", end: null, extra: ["DURATION:PT2H"] }))!.events[0]!;
    expect(hours.end).toMatchObject({ kind: "instant", ms: Date.UTC(2027, 2, 14, 8), wall: Date.UTC(2027, 2, 14, 4) });
    // the same in a VTIMEZONE (Exchange's Eastern Standard Time)
    const outlook = parseInvitation(OUTLOOK_INVITE.replace(/DTSTART;TZID="?Eastern Standard Time"?:\d{8}T\d{6}/, 'DTSTART;TZID="Eastern Standard Time":20270313T120000').replace(/DTEND[^\r]*\r\n/, "DURATION:P1D\r\n"))!.events[0]!;
    expect(outlook.end).toMatchObject({ kind: "instant", ms: Date.UTC(2027, 2, 14, 16), wall: Date.UTC(2027, 2, 14, 12) });
  });

  it("reads a date no calendar has as no time, and a percent-encoded mailto as its address (Codex code review #3, #11)", () => {
    expect(parseInvitation(invite({ start: ":20270230T100000Z" }))!.events[0]!.start).toBeNull();
    expect(parseInvitation(invite({ start: ";VALUE=DATE:20270230", end: null }))!.events[0]!.start).toBeNull();
    const inv = parseInvitation(invite({ organizer: "mailto:team%2Bplanning@example.org", attendees: ["ATTENDEE;PARTSTAT=NEEDS-ACTION:MAILTO:Sam%40example.com"] }))!;
    expect(inv.events[0]!.organizer?.email).toBe("team+planning@example.org");
    expect(inv.events[0]!.attendees[0]!.email).toBe("sam@example.com");
    // nothing that could be read as more than one address
    expect(parseInvitation(invite({ organizer: "mailto:a@example.org%2C%20b@example.org" }))!.events[0]!.organizer?.email).toBeNull();
    expect(parseInvitation(invite({ organizer: "mailto:a@example.org%0D%0ABcc:b@example.org" }))!.events[0]!.organizer?.email).toBeNull();
    expect(parseInvitation(invite({ organizer: "mailto:%E0%A4%A" }))!.events[0]!.organizer?.email).toBeNull();
  });

  it("keeps the series first wherever it is, and each instance's RECURRENCE-ID", () => {
    const two = invite({ uid: "s1" }).replace(
      "BEGIN:VEVENT",
      "BEGIN:VEVENT\r\nUID:s1\r\nRECURRENCE-ID:20270308T100000Z\r\nDTSTAMP:20261214T100000Z\r\nDTSTART:20270308T120000Z\r\nSUMMARY:Moved\r\nEND:VEVENT\r\nBEGIN:VEVENT",
    );
    const inv = parseInvitation(two)!;
    expect(inv.events.map((e) => e.recurrenceId)).toEqual([null, "20270308T100000Z"]);
    const zoned = parseInvitation(invite({ recurrenceId: ";TZID=Europe/Madrid:20270308T100000" }))!;
    expect(zoned.events[0]!.recurrenceId).toBe("Europe/Madrid:20270308T100000");
  });

  it("refuses what isn't one invitation", () => {
    expect(parseInvitation("")).toBeNull();
    expect(parseInvitation("hello")).toBeNull();
    expect(parseInvitation(invite().replace("METHOD:REQUEST\r\n", ""))).toBeNull();
    // two events of different UIDs
    expect(parseInvitation(invite().replace("END:VEVENT", "END:VEVENT\r\nBEGIN:VEVENT\r\nUID:other\r\nEND:VEVENT"))).toBeNull();
    // two series of one UID
    expect(parseInvitation(invite({ uid: "u" }).replace("END:VEVENT", "END:VEVENT\r\nBEGIN:VEVENT\r\nUID:u\r\nEND:VEVENT"))).toBeNull();
    // BEGIN/END that don't pair, truncated
    expect(parseInvitation(invite().replace("END:VEVENT\r\n", ""))).toBeNull();
    expect(parseInvitation(invite().slice(0, 200))).toBeNull();
    // too deep
    expect(parseInvitation(invite().replace("BEGIN:VEVENT", "BEGIN:VEVENT\r\nBEGIN:A\r\nBEGIN:B\r\nBEGIN:C\r\nEND:C\r\nEND:B\r\nEND:A"))).toBeNull();
    // no UID
    expect(parseInvitation(invite().replace(/UID:.*\r\n/, ""))).toBeNull();
  });

  it("stops at its caps and never throws on noise", () => {
    expect(parseInvitation(invite({ extra: [`X-BIG:${"a".repeat(ICS_MAX_BYTES)}`] }))).toBeNull();
    expect(parseInvitation(new Uint8Array(ICS_MAX_BYTES + 1))).toBeNull();
    expect(parseInvitation(invite({ extra: Array.from({ length: ICS_MAX_LINES }, (_, i) => `X-L:${i}`) }))).toBeNull();
    let seed = 7;
    const rnd = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
    const base = GOOGLE_INVITE;
    for (let i = 0; i < 300; i++) {
      const cut = Math.floor(rnd() * base.length);
      const junk = String.fromCharCode(Math.floor(rnd() * 128));
      expect(() => parseInvitation(base.slice(0, cut) + junk + base.slice(cut + 1))).not.toThrow();
    }
  });

  it("reads a SEQUENCE that isn't a number as 0, an ORGANIZER that isn't mailto as no address", () => {
    const e = parseInvitation(invite({ extra: [] }).replace("SEQUENCE:0", "SEQUENCE:two").replace("mailto:ana.ruiz@example.org", "urn:uuid:ana"))!.events[0]!;
    expect(e.sequence).toBe(0);
    expect(e.organizer).toEqual({ email: null, name: "Ana Ruiz" });
  });
});
