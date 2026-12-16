// Plan 475 stage 6: the user as an organizer, on a Terno calendar of a plain IMAP account. An event keeps its guests
// (`detail.guests`, on the series or single event) and what was last sent to them (`detail.sent`). Saving never tells
// anyone; Send invitations is its own act (§5, Codex's revision 1). This module is pure: what the guests' state is, and
// the iTIP messages (RFC 5546 REQUEST and CANCEL) a send carries. The service writes and queues them.

import type { Attendee, AttendeeAnswer, CalendarEvent } from "@terno/calendar/model";
import { writeIcal } from "@terno/calendar/ical-write";
import { CALENDAR_GUESTS_MAX, type CalendarAnswer, type CalendarGuest, type CalendarInviteState } from "@terno/core";
import type { EventRecord } from "@terno/store";
import { engineEvent } from "./expand";

export interface Guest {
  email: string;
  name: string | null;
  answer: CalendarAnswer;
}

/** What was last sent: the SEQUENCE it carried, what the guests saw (`print`) and to whom. */
export interface Sent {
  sequence: number;
  print: string;
  to: string[];
}

const EMAIL_RE = /^[^\s@<>(),;:"[\]]+@[^\s@<>(),;:"[\]]+\.[^\s@<>(),;:"[\]]+$/;
const ANSWERS: readonly CalendarAnswer[] = ["accepted", "tentative", "declined", "needsAction", "unknown"];

/** The family's series (or single event): where its guests and what was sent are kept. */
export const headOf = (family: readonly EventRecord[]): EventRecord | null => family.find((e) => e.recurrenceId === "") ?? null;

export function guestsOf(detail: Readonly<Record<string, unknown>>): Guest[] {
  const v = detail.guests;
  if (!Array.isArray(v)) return [];
  return v.flatMap((g): Guest[] => {
    if (!g || typeof g !== "object") return [];
    const { email, name, answer } = g as Record<string, unknown>;
    if (typeof email !== "string" || !EMAIL_RE.test(email)) return [];
    return [{ email: email.toLowerCase(), name: typeof name === "string" && name.trim() ? name.trim() : null, answer: ANSWERS.includes(answer as CalendarAnswer) ? (answer as CalendarAnswer) : "needsAction" }];
  });
}

export function sentOf(detail: Readonly<Record<string, unknown>>): Sent | null {
  const v = detail.sent as Partial<Sent> | undefined;
  if (!v || typeof v !== "object" || typeof v.sequence !== "number" || typeof v.print !== "string" || !Array.isArray(v.to)) return null;
  return { sequence: v.sequence, print: v.print, to: v.to.filter((t): t is string => typeof t === "string") };
}

/** A guest list as the editor sends it, made one: valid addresses, once each, never the organizer, answers kept. */
export function normalGuests(input: readonly CalendarGuest[], was: readonly Guest[], organizer: string): Guest[] {
  const answers = new Map(was.map((g) => [g.email, g.answer]));
  const out = new Map<string, Guest>();
  for (const g of input) {
    const email = g.email.trim().toLowerCase();
    if (!EMAIL_RE.test(email) || email === organizer.toLowerCase() || out.has(email)) continue;
    out.set(email, { email, name: g.name?.trim() || null, answer: answers.get(email) ?? "needsAction" });
    if (out.size >= CALENDAR_GUESTS_MAX) break;
  }
  return [...out.values()];
}

/** JSON with sorted keys: the same content always prints the same. */
const canonical = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(canonical) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, canonical(x)])) : v;

/**
 * What the guests see of a family (its times, repeat and exclusions, title, place, notes, status, each changed occurrence
 * too): a change to any of it is an update to send. The user's own alerts and busy aren't theirs.
 */
export function invitePrint(family: readonly EventRecord[]): string {
  const rows = [...family]
    .sort((a, b) => (a.recurrenceId < b.recurrenceId ? -1 : a.recurrenceId > b.recurrenceId ? 1 : 0))
    .map((e) => ({ r: e.recurrenceId, s: e.start, e: e.end, a: e.allDay, rule: e.rrule, x: e.detail.exdates ?? null, d: e.detail.rdates ?? null, t: e.title, l: e.location, n: e.detail.notes ?? null, st: e.status }));
  return JSON.stringify(canonical(rows));
}

const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x) => b.includes(x));

/** The guests' state of an event the user organizes: nothing to send, never sent, changed since, or as sent. */
export function inviteState(family: readonly EventRecord[]): CalendarInviteState | null {
  const head = headOf(family);
  if (!head) return null;
  const guests = guestsOf(head.detail);
  const sent = sentOf(head.detail);
  if (!sent) return guests.length ? "unsent" : null;
  if (!sameSet(guests.map((g) => g.email), sent.to) || invitePrint(family) !== sent.print) return "changed";
  return "sent";
}

const ANSWER_OUT: Readonly<Record<CalendarAnswer, AttendeeAnswer>> = { accepted: "accepted", tentative: "tentative", declined: "declined", needsAction: "needs-action", unknown: "needs-action" };

export interface Organizer {
  email: string;
  name: string | null;
}

/** The family as the guests get it: the organizer named (and in the list, as chair), the guests asked to answer. */
function asSent(family: readonly EventRecord[], organizer: Organizer, guests: readonly Guest[], sequence: number): CalendarEvent[] {
  const chair: Attendee = { email: organizer.email.toLowerCase(), name: organizer.name, answer: "accepted", role: "chair", rsvp: false };
  const attendees: Attendee[] = [chair, ...guests.map((g): Attendee => ({ email: g.email, name: g.name, answer: ANSWER_OUT[g.answer], role: "required", rsvp: true }))];
  return family.map((e) => ({ ...engineEvent(e), organizer: { email: organizer.email.toLowerCase(), name: organizer.name }, attendees, alerts: [], sequence }));
}

export interface InviteSend {
  /** the SEQUENCE this send carries (one more than the last when the guests would see a change) */
  sequence: number;
  /** the REQUEST to every guest (null: no guest left) */
  request: { to: Guest[]; ics: string } | null;
  /** the CANCEL to guests taken off the list since the last send */
  removed: { to: string[]; ics: string } | null;
  sent: Sent;
}

/**
 * What Send invitations (or Send update) sends: the whole family as a REQUEST to the guests, and a CANCEL to whoever was
 * taken off since. The sequence moves on only when what guests see changed (RFC 5546 §2.1.4): a guest added alone gets
 * the same revision the others have.
 */
export function inviteSend(family: readonly EventRecord[], organizer: Organizer, nowMs: number): InviteSend | null {
  const head = headOf(family);
  if (!head) return null;
  const guests = guestsOf(head.detail);
  const was = sentOf(head.detail);
  const print = invitePrint(family);
  const base = Math.max(was?.sequence ?? 0, ...family.map((e) => e.sequence));
  const sequence = was && was.print !== print ? base + 1 : base;
  const removedTo = (was?.to ?? []).filter((e) => !guests.some((g) => g.email === e));
  if (!guests.length && !removedTo.length) return null;
  // as sent already: nothing to tell
  if (was && was.print === print && sameSet(guests.map((g) => g.email), was.to)) return null;
  const request = guests.length ? { to: guests, ics: writeIcal(asSent(family, organizer, guests, sequence), { method: "REQUEST", nowMs }) } : null;
  const gone: Guest[] = removedTo.map((email) => ({ email, name: null, answer: "needsAction" }));
  const removed = removedTo.length ? { to: removedTo, ics: writeIcal(asSent(family, organizer, gone, sequence), { method: "CANCEL", nowMs }) } : null;
  return { sequence, request, removed, sent: { sequence, print, to: guests.map((g) => g.email) } };
}

/** The CANCEL of a whole event to everyone it was sent to (its deletion, told). */
export function cancelSend(family: readonly EventRecord[], organizer: Organizer, nowMs: number): { to: string[]; ics: string } | null {
  const head = headOf(family);
  const was = head ? sentOf(head.detail) : null;
  if (!head || !was?.to.length) return null;
  const sequence = Math.max(was.sequence, ...family.map((e) => e.sequence)) + 1;
  const guests = guestsOf(head.detail);
  const to: Guest[] = was.to.map((email) => guests.find((g) => g.email === email) ?? { email, name: null, answer: "needsAction" });
  return { to: was.to, ics: writeIcal(asSent(family, organizer, to, sequence), { method: "CANCEL", nowMs }) };
}

/**
 * A guest's REPLY applied to the event they were invited to: their answer, when it comes from them (the attendee is the
 * sender), names an organizer that is us and isn't older than what was sent. Returns the new guest list, or null when it
 * changes nothing or isn't theirs to give.
 */
export function applyReply(o: { head: EventRecord; organizer: string; from: string; replyOrganizer: string | null; attendee: string; answer: CalendarAnswer; sequence: number }): Guest[] | null {
  const guests = guestsOf(o.head.detail);
  const sent = sentOf(o.head.detail);
  const from = o.from.toLowerCase();
  const attendee = o.attendee.toLowerCase();
  if (!sent || attendee !== from || (o.replyOrganizer !== null && o.replyOrganizer.toLowerCase() !== o.organizer.toLowerCase())) return null;
  if (o.sequence < sent.sequence) return null;
  const at = guests.findIndex((g) => g.email === attendee);
  if (at < 0 || guests[at]!.answer === o.answer) return null;
  return guests.map((g, i) => (i === at ? { ...g, answer: o.answer } : g));
}
