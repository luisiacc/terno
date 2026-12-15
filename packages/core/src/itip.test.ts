import { describe, expect, it } from "vitest";
import { parseInvitation, type IcsInvitation } from "./ics";
import { GOOGLE_INVITE, invite, OUTLOOK_INVITE } from "./ics-fixtures";
import { buildReply, fold, icsStamp, stampMs } from "./itip";

const NOW = Date.UTC(2026, 11, 14, 18, 30, 5, 250);

function reply(inv: IcsInvitation, email = "sam@example.com", partstat: "ACCEPTED" | "TENTATIVE" | "DECLINED" = "ACCEPTED") {
  const e = inv.events[0]!;
  return buildReply(inv, e, e.attendees.find((a) => a.email === email)!, partstat, NOW);
}

const lines = (ics: string) => ics.replace(/\r\n[ \t]/g, "").split("\r\n").filter(Boolean);

describe("the REPLY", () => {
  it("carries what RFC 5546 §3.2.3 asks, and one ATTENDEE with the answer", () => {
    const out = reply(parseInvitation(GOOGLE_INVITE)!);
    const l = lines(out);
    expect(l.slice(0, 4)).toEqual(["BEGIN:VCALENDAR", "PRODID:-//Terno//Terno//EN", "VERSION:2.0", "METHOD:REPLY"]);
    expect(l.filter((x) => x === "BEGIN:VEVENT")).toHaveLength(1);
    expect(l.filter((x) => x.startsWith("ATTENDEE"))).toEqual(["ATTENDEE;PARTSTAT=ACCEPTED;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;CN=sam@example.com;X-NUM-GUESTS=0:mailto:sam@example.com"]);
    expect(l).toContain("UID:7kq2designreview@google.com");
    expect(l).toContain("SEQUENCE:0");
    expect(l).toContain("DTSTAMP:20261214T183005Z");
    expect(l).toContain("ORGANIZER;CN=Ana Ruiz:mailto:ana.ruiz@example.org");
    expect(l).toContain("DTSTART;TZID=Europe/London:20270115T160000");
    expect(l).toContain("SUMMARY:Design review");
    expect(l.some((x) => x.startsWith("RECURRENCE-ID"))).toBe(false);
    expect(l.some((x) => x.startsWith("DESCRIPTION") || x.startsWith("LOCATION") || x.includes("RSVP"))).toBe(false);
    // the zone its times name, as it came
    expect(l).toContain("TZID:Europe/London");
    expect(l).toContain("RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU");
    expect(out.endsWith("END:VEVENT\r\nEND:VCALENDAR\r\n")).toBe(true);
    expect(out.replace(/\r\n/g, "")).not.toMatch(/[\r\n]/);
  });

  it("reads back as the answer to the same event", () => {
    const inv = parseInvitation(OUTLOOK_INVITE)!;
    const back = parseInvitation(reply(inv, "sam@example.com", "TENTATIVE"))!;
    expect(back.method).toBe("REPLY");
    expect(back.uid).toBe(inv.uid);
    expect(back.events[0]!.attendees).toHaveLength(1);
    expect(back.events[0]!.attendees[0]).toMatchObject({ email: "sam@example.com", partstat: "TENTATIVE" });
    // as the invitation spelled the address
    expect(back.events[0]!.attendees[0]!.prop.value).toBe("mailto:Sam@Example.com");
    expect(back.events[0]!.start).toEqual(inv.events[0]!.start);
    expect(back.zones.has("Eastern Standard Time")).toBe(true);
  });

  it("names the instance it answers, only when the invitation does", () => {
    const inv = parseInvitation(invite({ recurrenceId: ";TZID=Europe/Madrid:20270308T100000", sequence: 3 }))!;
    const l = lines(reply(inv));
    expect(l).toContain("RECURRENCE-ID;TZID=Europe/Madrid:20270308T100000");
    expect(l).toContain("SEQUENCE:3");
  });

  it("leaves out a time naming a zone the request didn't define: a REPLY defines every zone it names (Codex code review #12)", () => {
    const l = lines(reply(parseInvitation(invite({ start: ";TZID=Europe/Madrid:20270301T160000", end: ";TZID=Europe/Madrid:20270301T170000" }))!));
    expect(l.some((x) => x.startsWith("DTSTART") || x.startsWith("DTEND") || x.includes("TZID"))).toBe(false);
    expect(l.filter((x) => x.startsWith("DTSTAMP"))).toHaveLength(1);
    // with the zone defined (Google's fixture), the times stay with it
    expect(lines(reply(parseInvitation(GOOGLE_INVITE)!))).toContain("DTEND;TZID=Europe/London:20270115T170000");
  });

  it("writes a DTSTAMP even without a DTSTART (a reply to an instance named alone)", () => {
    const l = lines(reply(parseInvitation(invite({ start: "", end: null }))!));
    expect(l.filter((x) => x.startsWith("DTSTAMP"))).toHaveLength(1);
    expect(l.filter((x) => x.startsWith("SEQUENCE"))).toHaveLength(1);
  });

  it("can't be made to carry another property by a name or a summary", () => {
    const inv = parseInvitation(
      invite({
        summary: "Plan\\nATTENDEE:mailto:evil@x.org",
        attendees: ['ATTENDEE;CN="Sam; RSVP=TRUE: Lee";PARTSTAT=NEEDS-ACTION:mailto:sam@example.com'],
      }),
    )!;
    const out = reply(inv);
    const back = parseInvitation(out)!;
    expect(back.events[0]!.attendees).toHaveLength(1);
    expect(back.events[0]!.attendees[0]!.name).toBe("Sam; RSVP=TRUE: Lee");
    expect(lines(out).filter((x) => x.startsWith("ATTENDEE"))).toHaveLength(1);
  });

  it("folds at 75 octets without splitting a character", () => {
    const long = `SUMMARY:${"é".repeat(60)}${"漢".repeat(20)}`;
    const folded = fold(long);
    for (const line of folded.split("\r\n")) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
    expect(folded.replace(/\r\n /g, "")).toBe(long);
    expect(fold("SHORT:x")).toBe("SHORT:x");
    const inv = parseInvitation(invite({ summary: "Ünïcödé ".repeat(30) }))!;
    for (const line of reply(inv).split("\r\n")) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
    expect(parseInvitation(reply(inv))!.events[0]!.summary).toBe("Ünïcödé ".repeat(30).trim());
  });

  it("stamps in whole UTC seconds", () => {
    expect(icsStamp(NOW)).toBe("20261214T183005Z");
    expect(stampMs("20261214T183005Z")).toBe(Date.UTC(2026, 11, 14, 18, 30, 5));
    expect(stampMs("nonsense")).toBeNull();
  });
});
