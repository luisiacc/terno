import { describe, expect, it } from "vitest";
import { parseInvitation, recurrenceInstant } from "./ics";
import { GOOGLE_INVITE, ICLOUD_INVITE, invite, OUTLOOK_INVITE } from "./ics-fixtures";
import { answerRoute, compareRevision, eventOverAt, invitationRevisions, invitationView, isCalendarPart, type InvitationRecord, type ViewInput } from "./invitations";

const NOW = Date.UTC(2026, 11, 14, 12);

function view(ics: string, o: Partial<ViewInput> = {}) {
  return invitationView({
    messageId: 1,
    attachmentId: 2,
    invitation: parseInvitation(ics)!,
    accountEmail: "Sam@example.com",
    route: "email",
    inTrash: false,
    ownCopy: false,
    record: null,
    seriesRecord: null,
    answerOp: null,
    prevAnswerOp: null,
    now: NOW,
    ...o,
  })!;
}

const rec = (r: Partial<InvitationRecord>): InvitationRecord => ({
  accountId: 1,
  uid: "plain-event-1@example.org",
  recurrenceId: "",
  seenSequence: 0,
  seenStamp: "20261214T100000Z",
  cancelled: false,
  answer: null,
  answerSequence: null,
  answerStamp: null,
  replyStamp: null,
  answeredAt: null,
  opId: null,
  prevAnswer: null,
  prevAnswerSequence: null,
  prevAnswerStamp: null,
  prevOpId: null,
  ...r,
});

describe("the route", () => {
  it("answers by email only where no provider calendar holds the invitation", () => {
    expect(answerRoute("gmail", null)).toBe("google-calendar");
    expect(answerRoute("outlook", null)).toBe("outlook-calendar");
    expect(answerRoute("imap", "imap.gmail.com")).toBe("google-calendar");
    expect(answerRoute("imap", "Outlook.Office365.com.")).toBe("outlook-calendar");
    expect(answerRoute("imap", "imap-mail.outlook.com")).toBe("outlook-calendar");
    expect(answerRoute("imap", "imap.mail.me.com")).toBe("email");
    expect(answerRoute("imap", "imap.fastmail.com")).toBe("email");
    expect(answerRoute("imap", null)).toBe("email");
  });
});

describe("the card", () => {
  it("a request to you is open, with its details", () => {
    const v = view(GOOGLE_INVITE);
    expect(v).toMatchObject({ method: "REQUEST", status: "open", canAnswer: true, title: "Design review", location: "Room 4, Riverside", organizer: { name: "Ana Ruiz", email: "ana.ruiz@example.org" }, you: "sam@example.com", answer: null, delivery: null });
    expect(view(OUTLOOK_INVITE).you).toBe("sam@example.com");
  });

  it("has no buttons where the route isn't email", () => {
    expect(view(GOOGLE_INVITE, { route: "google-calendar" })).toMatchObject({ status: "open", canAnswer: false, route: "google-calendar" });
  });

  it("a connected Google calendar answers it, showing its copy's answer over the email's and over one emailed before (plan 475 §6.1)", () => {
    expect(view(GOOGLE_INVITE, { route: "google-calendar", calendar: { answer: null } })).toMatchObject({ status: "open", canAnswer: true, answer: null });
    expect(view(GOOGLE_INVITE, { route: "google-calendar", calendar: { answer: "declined" } })).toMatchObject({ canAnswer: true, answer: "declined", delivery: null });
    // no copy yet: the email's own word for you
    const accepted = invite({ attendees: ["ATTENDEE;PARTSTAT=ACCEPTED:mailto:sam@example.com"] });
    expect(view(accepted, { route: "google-calendar", calendar: { answer: null } }).answer).toBe("accepted");
    // a Terno email answer recorded on this account is the calendar's to say now
    const record = rec({ answer: "tentative", answerSequence: 0, answerStamp: "20261214T100000Z", opId: "op" });
    expect(view(invite(), { route: "google-calendar", calendar: { answer: "accepted" }, record, answerOp: "succeeded" })).toMatchObject({ answer: "accepted", delivery: null, opId: null });
    // Outlook's connected calendar answers it too (plan 475 stage 3); a closed one never
    expect(view(GOOGLE_INVITE, { route: "outlook-calendar", calendar: { answer: null } }).canAnswer).toBe(true);
    expect(view(GOOGLE_INVITE, { route: "outlook-calendar" }).canAnswer).toBe(false);
    expect(view(invite({ method: "CANCEL" }), { route: "google-calendar", calendar: { answer: null } }).canAnswer).toBe(false);
  });

  it("says what stops an answer", () => {
    expect(view(invite({ method: "CANCEL" })).status).toBe("cancelled");
    expect(view(invite({ status: "CANCELLED" })).status).toBe("cancelled");
    expect(view(invite({ attendees: ["ATTENDEE;PARTSTAT=NEEDS-ACTION:mailto:team@example.com"] })).status).toBe("notInvited");
    expect(view(invite(), { accountEmail: "ana.ruiz@example.org" }).status).toBe("organizer");
    expect(view(invite(), { ownCopy: true }).status).toBe("organizer");
    expect(view(invite(), { inTrash: true })).toMatchObject({ status: "trash", canAnswer: false });
    expect(view(invite({ organizer: "urn:uuid:ana" })).status).toBe("unanswerable");
    expect(view(invite({ extra: ["ORGANIZER:mailto:other@example.org"] })).status).toBe("unanswerable");
    expect(view(invite({ organizer: "mailto:not an address" })).status).toBe("unanswerable");
    expect(view(invite({ start: ":20261201T100000Z", end: ":20261201T110000Z" })).status).toBe("ended");
    // a series never ends here
    expect(view(invite({ start: ":20261201T100000Z", end: ":20261201T110000Z", rrule: "FREQ=WEEKLY" })).status).toBe("open");
    // several instances and no series: which one would the answer be for?
    const two = invite({ uid: "u", recurrenceId: ":20270301T100000Z" }).replace("END:VEVENT", "END:VEVENT\r\nBEGIN:VEVENT\r\nUID:u\r\nRECURRENCE-ID:20270308T100000Z\r\nORGANIZER:mailto:ana.ruiz@example.org\r\nATTENDEE:mailto:sam@example.com\r\nEND:VEVENT");
    expect(view(two).status).toBe("unanswerable");
  });

  it("knows a newer revision and a cancellation it has seen", () => {
    expect(view(invite(), { record: rec({ seenSequence: 1 }) }).status).toBe("updated");
    expect(view(invite(), { record: rec({ seenStamp: "20261214T110000Z" }) }).status).toBe("updated");
    expect(view(invite({ sequence: 2 }), { record: rec({ seenSequence: 1 }) }).status).toBe("open");
    expect(view(invite(), { record: rec({ cancelled: true }) }).status).toBe("wasCancelled");
    // re-invited after the cancellation: the newer request is open again
    expect(view(invite({ sequence: 2 }), { record: rec({ seenSequence: 1, cancelled: true }) }).status).toBe("open");
    // the series cancelled cancels an instance
    expect(view(invite({ recurrenceId: ":20270301T100000Z" }), { seriesRecord: rec({ cancelled: true }) }).status).toBe("wasCancelled");
  });

  it("shows the answer to this revision, and how its send is getting on", () => {
    const answered = rec({ answer: "accepted", answerSequence: 0, answerStamp: "20261214T100000Z", opId: "op1" });
    expect(view(invite(), { record: answered, answerOp: "queued" })).toMatchObject({ answer: "accepted", delivery: "sending", opId: "op1" });
    expect(view(invite(), { record: answered, answerOp: "succeeded" })).toMatchObject({ answer: "accepted", delivery: "sent" });
    // an op that's gone (pruned) went
    expect(view(invite(), { record: answered, answerOp: null })).toMatchObject({ answer: "accepted", delivery: "sent" });
    expect(view(invite(), { record: answered, answerOp: "unknown" })).toMatchObject({ answer: "accepted", delivery: "uncertain" });
    // a failed send isn't an answer: what stood before it does (here the invitation's own word)
    expect(view(invite({ attendees: ["ATTENDEE;PARTSTAT=DECLINED:mailto:sam@example.com"] }), { record: answered, answerOp: "failed" })).toMatchObject({ answer: "declined", delivery: "failed" });
  });

  it("a changed answer whose send failed leaves the answer before it standing (Codex code review #4)", () => {
    const changed = rec({ answer: "declined", answerSequence: 0, answerStamp: "20261214T100000Z", opId: "op2", prevAnswer: "accepted", prevAnswerSequence: 0, prevAnswerStamp: "20261214T100000Z", prevOpId: "op1" });
    expect(view(invite(), { record: changed, answerOp: "failed", prevAnswerOp: "succeeded" })).toMatchObject({ answer: "accepted", delivery: "failed", opId: "op2" });
    expect(view(invite(), { record: changed, answerOp: "succeeded", prevAnswerOp: "succeeded" })).toMatchObject({ answer: "declined", delivery: "sent" });
    // both failed: nothing of Terno's stands
    expect(view(invite(), { record: changed, answerOp: "failed", prevAnswerOp: "failed" })).toMatchObject({ answer: null, delivery: "failed" });
    // on a newer revision, the one that stands is the earlier answer, not the failed attempt
    expect(view(invite({ sequence: 1 }), { record: { ...changed, seenSequence: 1 }, answerOp: "failed", prevAnswerOp: "succeeded" })).toMatchObject({ answer: null, earlierAnswer: "accepted", delivery: null });
  });

  it("a request without DTSTART, or without a UTC DTSTAMP, has no buttons (Codex code review #11)", () => {
    expect(view(invite({ start: "", end: null })).status).toBe("unanswerable");
    expect(view(invite({ stamp: "20261214T100000" })).status).toBe("unanswerable");
    // February 30 isn't a date: no start, and no stamp (Codex's second round)
    expect(view(invite({ start: ":20270230T100000Z" })).start).toBeNull();
    expect(view(invite({ stamp: "20270230T120000Z" })).status).toBe("unanswerable");
    // nor a revision to record: it would overtake a real one
    expect(invitationRevisions(parseInvitation(invite({ stamp: "BAD" }))!)).toEqual([]);
  });

  it("answers as the decoded address, and not an instance whose RECURRENCE-ID names a zone it doesn't define (Codex's second round)", () => {
    expect(view(invite({ attendees: ["ATTENDEE;PARTSTAT=NEEDS-ACTION:MAILTO:Sam%40example.com"] }))).toMatchObject({ canAnswer: true, you: "sam@example.com" });
    expect(view(invite({ recurrenceId: ";TZID=Europe/Madrid:20270301T100000" })).status).toBe("unanswerable");
    // with the zone defined (Google's fixture names Europe/London and carries it), the instance can be answered
    expect(view(GOOGLE_INVITE.replace("UID:", "RECURRENCE-ID;TZID=Europe/London:20270115T160000\r\nUID:"), { accountEmail: "sam@example.com" }).status).toBe("open");
  });

  it("an answer to an earlier revision asks again", () => {
    const answered = rec({ answer: "declined", answerSequence: 0, answerStamp: "20261214T100000Z", seenSequence: 1 });
    expect(view(invite({ sequence: 1 }), { record: answered })).toMatchObject({ status: "open", answer: null, earlierAnswer: "declined", delivery: null });
    // a reschedule that repeats your old PARTSTAT still asks again (Codex code review #5)
    const accepted = rec({ answer: "accepted", answerSequence: 0, answerStamp: "20261214T100000Z", seenSequence: 1, opId: "op1" });
    expect(view(invite({ sequence: 1, attendees: ["ATTENDEE;PARTSTAT=ACCEPTED:mailto:sam@example.com"] }), { record: accepted, answerOp: "succeeded" })).toMatchObject({ canAnswer: true, answer: null, earlierAnswer: "accepted" });
  });

  it("takes the invitation's own word for you when Terno sent nothing", () => {
    expect(view(invite({ attendees: ["ATTENDEE;PARTSTAT=TENTATIVE:mailto:sam@example.com"] })).answer).toBe("tentative");
    expect(view(ICLOUD_INVITE).answer).toBeNull();
  });
});

describe("helpers", () => {
  it("recurrenceInstant reads an instance's original start (UTC, a zone, a date); none for a whole event", () => {
    const at = (recurrenceId?: string) => { const inv = parseInvitation(invite({ recurrenceId }))!; return recurrenceInstant(inv.events[0]!, inv.zones); };
    expect(at(":20270315T100000Z")).toBe(Date.UTC(2027, 2, 15, 10));
    expect(at(";TZID=Europe/Madrid:20270315T100000")).toBe(Date.UTC(2027, 2, 15, 9));
    expect(at(";VALUE=DATE:20270315")).toBe(Date.UTC(2027, 2, 15));
    expect(at(";TZID=Nowhere/Unknown:20270315T100000")).toBeNull();
    expect(at()).toBeNull();
  });

  it("orders revisions by SEQUENCE, then DTSTAMP", () => {
    expect(compareRevision({ sequence: 1, stamp: "20200101T000000Z" }, { sequence: 0, stamp: "20300101T000000Z" })).toBeGreaterThan(0);
    expect(compareRevision({ sequence: 1, stamp: "20200101T000000Z" }, { sequence: 1, stamp: "20300101T000000Z" })).toBeLessThan(0);
    expect(compareRevision({ sequence: 1, stamp: "a" }, { sequence: 1, stamp: "a" })).toBe(0);
  });

  it("tells each component's revision, a cancellation's instances each", () => {
    const cancel = invite({ method: "CANCEL", uid: "u", recurrenceId: ":20270301T100000Z", sequence: 4 }).replace("END:VEVENT", "END:VEVENT\r\nBEGIN:VEVENT\r\nUID:u\r\nRECURRENCE-ID:20270308T100000Z\r\nSEQUENCE:4\r\nDTSTAMP:20261214T100000Z\r\nEND:VEVENT");
    expect(invitationRevisions(parseInvitation(cancel)!)).toEqual([
      { uid: "u", recurrenceId: "20270301T100000Z", sequence: 4, stamp: "20261214T100000Z", cancelled: true },
      { uid: "u", recurrenceId: "20270308T100000Z", sequence: 4, stamp: "20261214T100000Z", cancelled: true },
    ]);
  });

  it("an unresolved time is over only once it's past everywhere", () => {
    const wall = Date.UTC(2026, 11, 14, 10);
    expect(eventOverAt({ start: { kind: "unresolved", wall, label: "Odd" }, end: null, repeats: null })).toBe(wall + 14 * 3_600_000);
  });

  it("knows a calendar part by type or name", () => {
    expect(isCalendarPart({ mime: "text/calendar", filename: "attachment" })).toBe(true);
    expect(isCalendarPart({ mime: "application/ics", filename: "x" })).toBe(true);
    expect(isCalendarPart({ mime: "application/octet-stream", filename: "invite.ICS" })).toBe(true);
    expect(isCalendarPart({ mime: "text/plain", filename: "notes.txt" })).toBe(false);
  });
});
