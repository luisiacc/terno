import type { EventRecord } from "@terno/store";
import { parseInvitation } from "@terno/core";
import { describe, expect, it } from "vitest";
import { applyReply, cancelSend, guestsOf, inviteSend, inviteState, normalGuests, type Organizer } from "./organizer";

const NOW = Date.UTC(2027, 0, 4, 12);
const ME: Organizer = { email: "Sam@Example.com", name: "Sam" };

const row = (o: Partial<EventRecord> = {}): EventRecord => ({
  id: 1, syncId: "s", calendarId: 1, remoteId: null, uid: "ev@terno", recurrenceId: "",
  start: { kind: "zoned", local: "2027-01-05T09:00", zone: "Europe/Madrid" }, end: { kind: "zoned", local: "2027-01-05T10:00", zone: "Europe/Madrid" },
  allDay: false, firstMs: 0, rrule: null, untilMs: null, expandedTo: null, status: "confirmed", myAnswer: null, busy: true,
  title: "Design review", location: null, organizer: "sam@example.com", etag: null, sequence: 0, sourceMessageId: null,
  detail: { guests: [{ email: "ana@example.org", name: "Ana", answer: "needsAction" }, { email: "bo@example.org", name: null, answer: "needsAction" }] },
  createdAt: 0, updatedAt: 0, ...o,
});
const sentAs = (e: EventRecord): EventRecord => {
  const s = inviteSend([e], ME, NOW)!;
  return { ...e, sequence: s.sequence, detail: { ...e.detail, sent: s.sent } };
};

describe("an organizer's guests (plan 475 stage 6)", () => {
  it("a guest list is made one: valid addresses once each, lower case, never the organizer, answers kept", () => {
    const was = guestsOf(row().detail).map((g) => (g.email === "ana@example.org" ? { ...g, answer: "accepted" as const } : g));
    expect(normalGuests([{ email: " Ana@Example.org ", name: "Ana" }, { email: "ana@example.org", name: null }, { email: "sam@example.com", name: null }, { email: "not an address", name: null }, { email: "cy@example.org", name: "  " }], was, ME.email)).toEqual([
      { email: "ana@example.org", name: "Ana", answer: "accepted" },
      { email: "cy@example.org", name: null, answer: "needsAction" },
    ]);
  });

  it("never sent, as sent, then changed: by what guests see (not the user's alerts) and by who's on the list", () => {
    const e = row();
    expect(inviteState([e])).toBe("unsent");
    expect(inviteState([row({ detail: {} })])).toBeNull();
    const sent = sentAs(e);
    expect(inviteState([sent])).toBe("sent");
    expect(inviteState([{ ...sent, detail: { ...sent.detail, alerts: [10] } }])).toBe("sent");
    expect(inviteState([{ ...sent, title: "Design review, moved" }])).toBe("changed");
    expect(inviteState([{ ...sent, detail: { ...sent.detail, guests: [guestsOf(sent.detail)[0]] } }])).toBe("changed");
    // a changed occurrence is part of what they see
    expect(inviteState([sent, row({ id: 2, recurrenceId: "20270112T080000Z", detail: {} })])).toBe("changed");
  });

  it("a REQUEST names the organizer (as chair) and asks each guest to answer; the user's alerts stay out", () => {
    const s = inviteSend([row({ detail: { ...row().detail, alerts: [15] } })], ME, NOW)!;
    expect(s.sequence).toBe(0);
    expect(s.removed).toBeNull();
    const inv = parseInvitation(s.request!.ics)!;
    expect(inv.method).toBe("REQUEST");
    expect(inv.events[0]!.organizer).toEqual({ email: "sam@example.com", name: "Sam" });
    expect(inv.events[0]!.attendees.map((a) => [a.email, a.partstat])).toEqual([["sam@example.com", "ACCEPTED"], ["ana@example.org", "NEEDS-ACTION"], ["bo@example.org", "NEEDS-ACTION"]]);
    expect(s.request!.ics).toContain("RSVP=TRUE");
    expect(s.request!.ics).not.toContain("VALARM");
  });

  it("an update moves the SEQUENCE on only when guests would see a change; whoever was taken off gets a CANCEL", () => {
    const sent = sentAs(row());
    // a guest added alone: the same revision the others have
    const added = { ...sent, detail: { ...sent.detail, guests: [...guestsOf(sent.detail), { email: "cy@example.org", name: null, answer: "needsAction" }] } };
    expect(inviteSend([added], ME, NOW)!.sequence).toBe(0);
    // retimed, with Bo taken off
    const changed = { ...sent, start: { kind: "zoned" as const, local: "2027-01-05T11:00", zone: "Europe/Madrid" }, detail: { ...sent.detail, guests: [guestsOf(sent.detail)[0]] } };
    const s = inviteSend([changed], ME, NOW)!;
    expect(s.sequence).toBe(1);
    expect(s.request!.to.map((g) => g.email)).toEqual(["ana@example.org"]);
    expect(s.removed!.to).toEqual(["bo@example.org"]);
    const cancel = parseInvitation(s.removed!.ics)!;
    expect(cancel.method).toBe("CANCEL");
    expect(cancel.events[0]!.attendees.map((a) => a.email)).toEqual(["sam@example.com", "bo@example.org"]);
    expect(s.sent).toMatchObject({ sequence: 1, to: ["ana@example.org"] });
  });

  it("a cancellation goes to everyone it was sent to, one revision on; nothing sent, nothing to cancel", () => {
    expect(cancelSend([row()], ME, NOW)).toBeNull();
    const c = cancelSend([sentAs(row())], ME, NOW)!;
    expect(c.to).toEqual(["ana@example.org", "bo@example.org"]);
    const inv = parseInvitation(c.ics)!;
    expect(inv.method).toBe("CANCEL");
    expect(inv.events[0]!.sequence).toBe(1);
    expect(inv.events[0]!.status).toBe("CANCELLED");
  });

  it("a guest's answer counts only from them, to us, for a revision not older than what was sent", () => {
    const head = sentAs(row({ sequence: 2 }));
    const reply = { head, organizer: "sam@example.com", from: "ana@example.org", replyOrganizer: "SAM@example.com", attendee: "Ana@example.org", answer: "accepted" as const, sequence: 2 };
    expect(applyReply(reply)?.find((g) => g.email === "ana@example.org")?.answer).toBe("accepted");
    // someone else answering for Ana, an answer to another organizer, an older revision, someone not invited, never sent
    expect(applyReply({ ...reply, from: "mallory@example.org" })).toBeNull();
    expect(applyReply({ ...reply, replyOrganizer: "other@example.com" })).toBeNull();
    expect(applyReply({ ...reply, sequence: 1 })).toBeNull();
    expect(applyReply({ ...reply, from: "cy@example.org", attendee: "cy@example.org" })).toBeNull();
    expect(applyReply({ ...reply, head: row() })).toBeNull();
    // the same answer again changes nothing
    expect(applyReply({ ...reply, answer: "needsAction" })).toBeNull();
  });
});
