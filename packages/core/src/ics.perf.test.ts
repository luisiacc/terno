import { describe, expect, it } from "vitest";
import { ICS_MAX_BYTES, ICS_MAX_LINES, parseInvitation } from "./ics";
import { OUTLOOK_INVITE } from "./ics-fixtures";
import { invitationView } from "./invitations";

declare const console: { log(...args: unknown[]): void };

/**
 * Plan 460: a calendar part is parsed on the backend's loop when its conversation opens, at most 20 per read. The worst
 * part the caps let through (just under ICS_MAX_BYTES in just under ICS_MAX_LINES, a VTIMEZONE to resolve, attendees to
 * search) parses within a slice of the slicer's budget (15 ms), so even a long conversation's read stays well inside it.
 */
describe("parsing an invitation", () => {
  it("the worst part the caps allow ≤ 5 ms (p50 of 15 runs)", () => {
    const attendees: string[] = [];
    const line = (i: number) => `ATTENDEE;CN="Person ${i}, Team";PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:person${i}@example.org`;
    let size = OUTLOOK_INVITE.length;
    for (let i = 0; attendees.length < ICS_MAX_LINES - 80 && size + line(i).length + 2 < ICS_MAX_BYTES - 200; i++) {
      attendees.push(line(i));
      size += line(i).length + 2;
    }
    const worst = OUTLOOK_INVITE.replace("BEGIN:VEVENT\r\n", `BEGIN:VEVENT\r\n${attendees.join("\r\n")}\r\n`);
    expect(worst.length).toBeLessThan(ICS_MAX_BYTES);
    expect(parseInvitation(worst)?.events[0]?.attendees.length).toBe(attendees.length + 1);
    const runs: number[] = [];
    for (let r = 0; r < 15; r++) {
      const start = performance.now();
      const inv = parseInvitation(worst)!;
      invitationView({ messageId: 1, attachmentId: 1, invitation: inv, accountEmail: "sam@example.com", route: "email", inTrash: false, ownCopy: false, record: null, seriesRecord: null, answerOp: null, prevAnswerOp: null, now: Date.now() });
      runs.push(performance.now() - start);
    }
    const p50 = runs.sort((a, b) => a - b)[7]!;
    console.log(`[ics] worst part (${(worst.length / 1024).toFixed(0)} KB, ${attendees.length} attendees): p50 ${p50.toFixed(2)} ms`);
    expect(p50).toBeLessThan(5);
  });

  it("a series with hundreds of moved instances, each in a zone ≤ 5 ms (Codex code review #6)", () => {
    const overrides: string[] = [];
    let size = OUTLOOK_INVITE.length;
    for (let i = 0; size < ICS_MAX_BYTES - 2000 && overrides.length < ICS_MAX_LINES / 12; i++) {
      const day = String((i % 28) + 1).padStart(2, "0"), month = String((Math.floor(i / 28) % 12) + 1).padStart(2, "0");
      const zone = i % 2 ? "America/New_York" : '"Eastern Standard Time"';
      const o = ["BEGIN:VEVENT", "UID:040000008200E00074C5B7101A82E00800000000ABCDEF0123456789", `RECURRENCE-ID;TZID=${zone}:2027${month}${day}T100000`, `DTSTART;TZID=${zone}:2027${month}${day}T110000`, `DTEND;TZID=${zone}:2027${month}${day}T120000`, "SEQUENCE:2", "DTSTAMP:20261214T100000Z", "SUMMARY:Moved", "ORGANIZER:mailto:ana.ruiz@example.org", "ATTENDEE:mailto:sam@example.com", "END:VEVENT"].join("\r\n");
      overrides.push(o);
      size += o.length + 2;
    }
    const worst = OUTLOOK_INVITE.replace("END:VCALENDAR", `${overrides.join("\r\n")}\r\nEND:VCALENDAR`);
    expect(parseInvitation(worst)?.events.length).toBe(overrides.length + 1);
    const runs: number[] = [];
    for (let r = 0; r < 15; r++) {
      const start = performance.now();
      const inv = parseInvitation(worst)!;
      invitationView({ messageId: 1, attachmentId: 1, invitation: inv, accountEmail: "sam@example.com", route: "email", inTrash: false, ownCopy: false, record: null, seriesRecord: null, answerOp: null, prevAnswerOp: null, now: Date.now() });
      runs.push(performance.now() - start);
    }
    const p50 = runs.sort((a, b) => a - b)[7]!;
    console.log(`[ics] ${overrides.length} moved instances (${(worst.length / 1024).toFixed(0)} KB): p50 ${p50.toFixed(2)} ms`);
    expect(p50).toBeLessThan(5);
  });
});
