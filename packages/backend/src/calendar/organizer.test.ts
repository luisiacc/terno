import type { EventRecord } from "@terno/store";
import { parseInvitation } from "@terno/core";
import { describe, expect, it } from "vitest";
import { applyReply, cancelSend, guestsOf, invitePrint, inviteSend, inviteState, normalGuests, overall, type Delivery, type InviteSend, type Organizer, type Part } from "./organizer";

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
/** A send's messages queued (each with an op id), kept on the row as the service keeps them. */
const queued = (s: InviteSend) => ({ ...s.sent, parts: s.sent.parts.map((p, i) => (p.op ? p : { ...p, op: `op${s.sequence}-${i}` })) });
const sentAs = (e: EventRecord): EventRecord => {
  const s = inviteSend([e], ME, NOW)!;
  return { ...e, sequence: s.sequence, detail: { ...e.detail, sent: queued(s) } };
};
const request = (s: InviteSend) => s.queue.find((q) => q.part.kind === "request") ?? null;
const cancels = (s: InviteSend) => s.queue.filter((q) => q.part.kind === "cancel");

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
    expect(cancels(s)).toEqual([]);
    const inv = parseInvitation(request(s)!.ics)!;
    expect(inv.method).toBe("REQUEST");
    expect(inv.events[0]!.organizer).toEqual({ email: "sam@example.com", name: "Sam" });
    expect(inv.events[0]!.attendees.map((a) => [a.email, a.partstat])).toEqual([["sam@example.com", "ACCEPTED"], ["ana@example.org", "NEEDS-ACTION"], ["bo@example.org", "NEEDS-ACTION"]]);
    expect(request(s)!.ics).toContain("RSVP=TRUE");
    expect(request(s)!.ics).not.toContain("VALARM");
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
    expect(request(s)!.part.to).toEqual(["ana@example.org"]);
    expect(cancels(s).map((c) => c.part.to)).toEqual([["bo@example.org"]]);
    const cancel = parseInvitation(cancels(s)[0]!.ics)!;
    expect(cancel.method).toBe("CANCEL");
    expect(cancel.events[0]!.attendees.map((a) => a.email)).toEqual(["bo@example.org"]);
    expect(s.sent).toMatchObject({ sequence: 1, to: ["ana@example.org"] });
  });

  it("a cancellation goes to everyone it was sent to, one revision on; nothing sent, nothing to cancel", () => {
    expect(cancelSend([row()], ME, NOW)).toEqual([]);
    const [c, ...more] = cancelSend([sentAs(row())], ME, NOW);
    expect(more).toEqual([]);
    expect(c!.part.to).toEqual(["ana@example.org", "bo@example.org"]);
    const inv = parseInvitation(c!.ics)!;
    expect(inv.method).toBe("CANCEL");
    expect(inv.events[0]!.sequence).toBe(1);
    expect(inv.events[0]!.status).toBe("CANCELLED");
  });

  it("a guest's answer counts only from them, to us, for a revision not older than what was sent", () => {
    const head = sentAs(row({ sequence: 2 }));
    const reply = { head, organizer: "sam@example.com", from: "ana@example.org", replyOrganizer: "SAM@example.com", organizers: 1, attendee: "Ana@example.org", answer: "accepted" as const, sequence: 2, stampMs: 1000 };
    expect(applyReply(reply)?.find((g) => g.email === "ana@example.org")?.answer).toBe("accepted");
    // someone else answering for Ana, an answer to another organizer, an older revision, someone not invited, never sent
    expect(applyReply({ ...reply, from: "mallory@example.org" })).toBeNull();
    expect(applyReply({ ...reply, replyOrganizer: "other@example.com" })).toBeNull();
    expect(applyReply({ ...reply, sequence: 1 })).toBeNull();
    expect(applyReply({ ...reply, from: "cy@example.org", attendee: "cy@example.org" })).toBeNull();
    expect(applyReply({ ...reply, head: row() })).toBeNull();
    // the same reply again changes nothing
    const once = applyReply(reply)!;
    expect(applyReply({ ...reply, head: { ...head, detail: { ...head.detail, guests: once } } })).toBeNull();
  });
});

describe("Astra's review of stage 6, in the organizer", () => {
  it("#1, #9: a guest taken off is told only what they were shown, with the next SEQUENCE and no STATUS; a whole cancellation is one VEVENT", () => {
    const sent = sentAs(row({ detail: { ...row().detail, notes: "agenda" } }));
    const edited = { ...sent, title: "Secret plan", location: "Room 9", detail: { ...sent.detail, notes: "private notes", guests: [guestsOf(sent.detail)[0]] } };
    const s = inviteSend([edited], ME, NOW)!;
    expect(s.sequence).toBe(1);
    const off = cancels(s)[0]!.ics;
    for (const leaked of ["Secret plan", "Room 9", "private notes", "agenda", "STATUS:"]) expect(off).not.toContain(leaked);
    expect(off).toContain("SUMMARY:Design review");
    expect(parseInvitation(off)!.events[0]!.sequence).toBe(1);
    // only Bo taken off, nothing else changed: a CANCEL still moves the SEQUENCE on
    expect(inviteSend([{ ...sent, detail: { ...sent.detail, guests: [guestsOf(sent.detail)[0]] } }], ME, NOW)!.sequence).toBe(1);
    // the whole cancelled after an edit not sent, with a changed occurrence: what they were shown, one VEVENT
    const c = cancelSend([edited, row({ id: 2, recurrenceId: "20270112T080000Z", detail: {} })], ME, NOW)[0]!;
    expect(c.ics).not.toContain("Secret plan");
    expect(c.ics).not.toContain("RECURRENCE-ID");
    expect(c.ics.match(/BEGIN:VEVENT/g)).toHaveLength(1);
    expect(c.ics).toContain("STATUS:CANCELLED");
  });

  it("#4: what was sent is a fixed-length fingerprint, however much the event holds", () => {
    const big = row({ detail: { ...row().detail, notes: "x".repeat(20_000) } });
    expect(invitePrint([big, row({ id: 2, recurrenceId: "20270112T080000Z", detail: { notes: "y".repeat(20_000) } })])).toMatch(/^[0-9a-f]{16}$/);
  });

  it("#10, #12: a send not delivered says so and goes again as it was; nobody left to tell is nothing to send", () => {
    const sent = sentAs(row());
    expect(inviteState([sent], "sending")).toBe("sending");
    expect(inviteState([sent], "failed")).toBe("failed");
    expect(inviteSend([sent], ME, NOW)).toBeNull();
    const again = inviteSend([sent], ME, NOW, () => "failed")!;
    expect(again.sequence).toBe(0);
    expect(request(again)!.part.to).toHaveLength(2);
    // a failed send that took Bo off tells him again
    const withoutBo = { ...sent, detail: { ...sent.detail, guests: [guestsOf(sent.detail)[0]] } };
    const first = inviteSend([withoutBo], ME, NOW)!;
    const failed = { ...withoutBo, detail: { ...withoutBo.detail, sent: queued(first) } };
    expect(cancels(inviteSend([failed], ME, NOW, () => "failed")!).map((c) => c.part.to)).toEqual([["bo@example.org"]]);
    // everyone taken off and told
    const empty = { ...sent, detail: { ...sent.detail, guests: [], sent: { ...queued(first), to: [] } } };
    expect(inviteState([empty])).toBeNull();
  });

  it("#7, #8: an older reply never replaces a newer one; one organizer that is us; only someone the invitation went to", () => {
    const head = sentAs(row());
    const reply = { head, organizer: "sam@example.com", from: "ana@example.org", replyOrganizer: "sam@example.com", organizers: 1, attendee: "ana@example.org", answer: "declined" as const, sequence: 0, stampMs: 2000 };
    const declined = { ...head, detail: { ...head.detail, guests: applyReply(reply)! } };
    expect(applyReply({ ...reply, head: declined, answer: "accepted", stampMs: 1000 })).toBeNull();
    expect(applyReply({ ...reply, head: declined, answer: "accepted", stampMs: 3000 })![0]!.answer).toBe("accepted");
    expect(applyReply({ ...reply, replyOrganizer: null })).toBeNull();
    expect(applyReply({ ...reply, organizers: 2 })).toBeNull();
    // Cy added after the send: not invited yet
    const withCy = { ...head, detail: { ...head.detail, guests: [...guestsOf(head.detail), { email: "cy@example.org", name: null, answer: "needsAction" }] } };
    expect(applyReply({ ...reply, head: withCy, from: "cy@example.org", attendee: "cy@example.org" })).toBeNull();
  });
});

describe("Astra's verification of stage 6, in the organizer", () => {
  // Bo taken off and the event renamed "Secret plan", sent: Bo's CANCEL and Ana's REQUEST, each its own message
  const sent = sentAs(row());
  const edited = { ...sent, title: "Secret plan", detail: { ...sent.detail, guests: [guestsOf(sent.detail)[0]] } };
  const first = inviteSend([edited], ME, NOW)!;
  const after = { ...edited, sequence: first.sequence, detail: { ...edited.detail, sent: queued(first) } };
  const by = (kind: Part["kind"], d: Delivery) => (p: Part) => (p.kind === kind ? d : "sent");

  it("#1: Send again resends only what didn't go: Bo, told, never hears of the rename; Ana's REQUEST alone goes again", () => {
    const again = inviteSend([after], ME, NOW, by("request", "failed"))!;
    expect(again.queue.map((q) => q.part.kind)).toEqual(["request"]);
    expect(request(again)!.part.to).toEqual(["ana@example.org"]);
    expect(request(again)!.ics).toContain("SEQUENCE:1");
  });

  it("#1: a CANCEL that didn't go goes again as it was: what Bo was shown, its own SEQUENCE, never the rename", () => {
    const again = inviteSend([after], ME, NOW, by("cancel", "failed"))!;
    expect(again.queue.map((q) => q.part.kind)).toEqual(["cancel"]);
    const ics = again.queue[0]!.ics;
    expect(ics).toContain("SUMMARY:Design review");
    expect(ics).not.toContain("Secret plan");
    expect(parseInvitation(ics)!.events[0]!.sequence).toBe(1);
    // and still owed when an update goes before it was resent (Ana told of a new place, Bo still told only what he saw)
    const moved = { ...after, location: "Room 9" };
    const update = inviteSend([moved], ME, NOW, by("cancel", "failed"))!;
    expect(update.queue.map((q) => [q.part.kind, q.part.to])).toEqual([["cancel", ["bo@example.org"]], ["request", ["ana@example.org"]]]);
    expect(update.queue[0]!.ics).not.toContain("Secret plan");
    // and in a whole cancellation, beside the one to those still invited
    const whole = cancelSend([after], ME, NOW, by("cancel", "failed"));
    expect(whole.map((m) => m.part.to)).toEqual([["bo@example.org"], ["ana@example.org"]]);
    expect(whole[0]!.ics).not.toContain("Secret plan");
    expect(whole[0]!.ics).not.toContain("STATUS:");
  });

  it("#2: what went stays followed after a resend; a message whose id wasn't kept (an interrupted send) may have gone", () => {
    const again = inviteSend([after], ME, NOW, by("request", "failed"))!;
    expect(again.sent.parts.map((p) => [p.kind, p.op])).toEqual([["cancel", "op1-0"], ["request", null]]);
  });

  it("#6, #7: partial and uncertain said first; a cancellation to the last guest is followed until it's delivered", () => {
    expect(inviteState([after], "partial")).toBe("partial");
    const parts: Part[] = [{ kind: "cancel", to: ["a@x.org"], sequence: 1, shown: null, op: "1" }, { kind: "request", to: ["b@x.org"], sequence: 1, shown: null, op: "2" }];
    expect(overall(parts, (p) => (p.op === "1" ? "failed" : "uncertain"))).toBe("uncertain");
    expect(overall(parts, (p) => (p.op === "1" ? "failed" : "partial"))).toBe("partial");
    expect(overall(parts, (p) => (p.op === "1" ? "sent" : "sending"))).toBe("sending");
    // everyone taken off: the CANCEL in the outbox is followed, its failure shown; delivered, nothing more to say
    const none = { ...after, detail: { ...after.detail, guests: [] } };
    const off = inviteSend([none], ME, NOW)!;
    const told = { ...none, detail: { ...none.detail, sent: queued(off) } };
    expect(inviteState([told], "sending")).toBe("sending");
    expect(inviteState([told], "failed")).toBe("failed");
    expect(inviteState([told], "sent")).toBeNull();
  });
});
