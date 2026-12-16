// Plan 475 stage 6: the user as an organizer, on a Terno calendar of a plain IMAP account. An event keeps its guests
// (`detail.guests`, on the series or single event) and what was last sent to them (`detail.sent`). Saving never tells
// anyone; Send invitations is its own act (§5, Codex's revision 1). This module is pure: what the guests' state is, and
// the iTIP messages (RFC 5546 REQUEST and CANCEL) a send carries. The service writes and queues them.

import type { Attendee, AttendeeAnswer, CalendarEvent } from "@terno/calendar/model";
import { escapeText, writeIcal } from "@terno/calendar/ical-write";
import { CALENDAR_GUESTS_MAX, CALENDAR_TITLE_MAX, fold, icsStamp, propLine, type CalendarAnswer, type CalendarGuest, type CalendarInviteState } from "@terno/core";
import type { EventRecord, EventTimeValue } from "@terno/store";
import { engineEvent } from "./expand";

export interface Guest {
  email: string;
  name: string | null;
  answer: CalendarAnswer;
  /** the revision their answer came with (SEQUENCE, then DTSTAMP): an older one never replaces it (Astra's stage 6 #7) */
  replied?: { sequence: number; stampMs: number };
}

/** What guests were last shown of the event: a cancellation says only this, never what changed since (Astra's #1). */
export interface Shown {
  title: string;
  start: EventTimeValue;
  end: EventTimeValue;
  allDay: boolean;
  firstMs: number;
}

/**
 * What was last sent: the SEQUENCE it carried, a fingerprint of what guests saw (`print`, bounded: Astra's #4), to whom,
 * who it told they were taken off, what it showed, and its messages in the outbox (their delivery: Astra's #10).
 */
export interface Sent {
  sequence: number;
  print: string;
  to: string[];
  removed: string[];
  shown: Shown | null;
  ops: string[];
}

/** How the last send's messages fared in the outbox. */
export type Delivery = "sent" | "sending" | "failed" | "uncertain";

const EMAIL_RE = /^[^\s@<>(),;:"[\]]+@[^\s@<>(),;:"[\]]+\.[^\s@<>(),;:"[\]]+$/;
const ANSWERS: readonly CalendarAnswer[] = ["accepted", "tentative", "declined", "needsAction", "unknown"];

/** The family's series (or single event): where its guests and what was sent are kept. */
export const headOf = (family: readonly EventRecord[]): EventRecord | null => family.find((e) => e.recurrenceId === "") ?? null;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((t): t is string => typeof t === "string") : []);

export function guestsOf(detail: Readonly<Record<string, unknown>>): Guest[] {
  const v = detail.guests;
  if (!Array.isArray(v)) return [];
  return v.flatMap((g): Guest[] => {
    if (!isObject(g)) return [];
    const { email, name, answer, replied } = g;
    if (typeof email !== "string" || !EMAIL_RE.test(email)) return [];
    const r = isObject(replied) && typeof replied.sequence === "number" && typeof replied.stampMs === "number" ? { sequence: replied.sequence, stampMs: replied.stampMs } : null;
    return [{ email: email.toLowerCase(), name: typeof name === "string" && name.trim() ? name.trim() : null, answer: ANSWERS.includes(answer as CalendarAnswer) ? (answer as CalendarAnswer) : "needsAction", ...(r && { replied: r }) }];
  });
}

function shownOf(v: unknown): Shown | null {
  if (!isObject(v) || typeof v.title !== "string" || !isObject(v.start) || !isObject(v.end) || typeof v.allDay !== "boolean" || typeof v.firstMs !== "number") return null;
  return { title: v.title, start: v.start as unknown as EventTimeValue, end: v.end as unknown as EventTimeValue, allDay: v.allDay, firstMs: v.firstMs };
}

export function sentOf(detail: Readonly<Record<string, unknown>>): Sent | null {
  const v = detail.sent;
  if (!isObject(v) || typeof v.sequence !== "number" || typeof v.print !== "string" || !Array.isArray(v.to)) return null;
  return { sequence: v.sequence, print: v.print, to: strings(v.to), removed: strings(v.removed), shown: shownOf(v.shown), ops: strings(v.ops) };
}

/** A guest list as the editor sends it, made one: valid addresses, once each, never the organizer, answers kept. */
export function normalGuests(input: readonly CalendarGuest[], was: readonly Guest[], organizer: string): Guest[] {
  const before = new Map(was.map((g) => [g.email, g]));
  const out = new Map<string, Guest>();
  for (const g of input) {
    const email = g.email.trim().toLowerCase();
    if (!EMAIL_RE.test(email) || email === organizer.toLowerCase() || out.has(email)) continue;
    const kept = before.get(email);
    out.set(email, { email, name: g.name?.trim() || null, answer: kept?.answer ?? "needsAction", ...(kept?.replied && { replied: kept.replied }) });
    if (out.size >= CALENDAR_GUESTS_MAX) break;
  }
  return [...out.values()];
}

/** The same guests, by address and name (answers aside): whether a list given changes who's invited. */
export const sameGuests = (a: readonly Guest[], b: readonly Guest[]) => a.length === b.length && a.every((g, i) => g.email === b[i]!.email && g.name === b[i]!.name);

/** JSON with sorted keys: the same content always prints the same. */
const canonical = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(canonical) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, canonical(x)])) : v;

/** Two FNV-1a passes over the text: a fixed-length fingerprint (64 bits), whatever the event holds. */
function hash(text: string): string {
  let a = 0x811c9dc5;
  let b = 0x050c5d1f;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b ^ c, 0x01000193 + 0x9e3779b1) >>> 0;
  }
  return a.toString(16).padStart(8, "0") + b.toString(16).padStart(8, "0");
}

/**
 * What the guests see of a family (its times, repeat and exclusions, title, place, notes, status, each changed occurrence
 * too), as a fingerprint: a change to any of it is an update to send. The user's own alerts and busy aren't theirs.
 */
export function invitePrint(family: readonly EventRecord[]): string {
  const rows = [...family]
    .sort((a, b) => (a.recurrenceId < b.recurrenceId ? -1 : a.recurrenceId > b.recurrenceId ? 1 : 0))
    .map((e) => ({ r: e.recurrenceId, s: e.start, e: e.end, a: e.allDay, rule: e.rrule, x: e.detail.exdates ?? null, d: e.detail.rdates ?? null, t: e.title, l: e.location, n: e.detail.notes ?? null, st: e.status }));
  return hash(JSON.stringify(canonical(rows)));
}

/**
 * The family's revision as the editor shows it (what guests see, and who they are): a send names it, and is refused when
 * the event changed elsewhere since (Astra's #3).
 */
export function familyRevision(family: readonly EventRecord[]): string {
  const head = headOf(family);
  return hash(invitePrint(family) + JSON.stringify(head ? guestsOf(head.detail).map((g) => [g.email, g.name]) : []));
}

const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x) => b.includes(x));

/**
 * The guests' state of an event the user organizes: nothing to send (no guest, and nobody told), never sent, changed
 * since, or as sent; a last send not delivered yet, or that failed, says so (`delivery`).
 */
export function inviteState(family: readonly EventRecord[], delivery: Delivery = "sent"): CalendarInviteState | null {
  const head = headOf(family);
  if (!head) return null;
  const guests = guestsOf(head.detail);
  const sent = sentOf(head.detail);
  if (!sent) return guests.length ? "unsent" : null;
  // everyone taken off and told: nobody to tell anything more (Astra's #12), unless telling them didn't go
  if (!guests.length && !sent.to.length) return delivery === "failed" || delivery === "uncertain" ? delivery : null;
  if (delivery === "failed" || delivery === "uncertain") return delivery;
  if (!sameSet(guests.map((g) => g.email), sent.to) || invitePrint(family) !== sent.print) return "changed";
  return delivery === "sending" ? "sending" : "sent";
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

/** What a send shows guests of the event: kept, so a later cancellation says only this. */
export function shownNow(head: EventRecord): Shown {
  return { title: head.title.slice(0, CALENDAR_TITLE_MAX), start: head.start, end: head.end, allDay: head.allDay, firstMs: head.firstMs };
}

/** A DTSTART as a cancellation names it: the day, or the instant in UTC. */
function startLine(shown: Shown): string {
  if (shown.allDay && shown.start.kind === "date") return `DTSTART;VALUE=DATE:${shown.start.date.replace(/-/g, "")}`;
  return `DTSTART:${icsStamp(shown.firstMs)}`;
}

/**
 * A CANCEL (RFC 5546 §3.2.5) that says only what guests were shown before: the event (UID), its SEQUENCE, the organizer
 * and who it's for. Taking guests off names them and carries no STATUS; cancelling the whole event is one VEVENT with
 * STATUS:CANCELLED, never its changed occurrences (Astra's #9).
 */
export function cancelIcs(o: { uid: string; sequence: number; organizer: Organizer; to: readonly string[]; shown: Shown | null; whole: boolean; nowMs: number }): string {
  const p = (name: string, value: string, params: Record<string, string[]> = {}) => fold(propLine({ name, params, value }));
  const lines = [
    "BEGIN:VCALENDAR",
    "PRODID:-//Terno//Terno Calendar//EN",
    "VERSION:2.0",
    "CALSCALE:GREGORIAN",
    "METHOD:CANCEL",
    "BEGIN:VEVENT",
    p("UID", o.uid),
    `DTSTAMP:${icsStamp(o.nowMs)}`,
    `SEQUENCE:${o.sequence}`,
    ...(o.shown ? [startLine(o.shown), p("SUMMARY", escapeText(o.shown.title))] : []),
    p("ORGANIZER", `mailto:${o.organizer.email.toLowerCase()}`, o.organizer.name ? { CN: [o.organizer.name] } : {}),
    ...o.to.map((email) => p("ATTENDEE", `mailto:${email}`)),
    ...(o.whole ? ["STATUS:CANCELLED"] : []),
    "END:VEVENT",
    "END:VCALENDAR",
  ];
  return `${lines.join("\r\n")}\r\n`;
}

export interface InviteSend {
  /** the SEQUENCE this send carries */
  sequence: number;
  /** the REQUEST to every guest (null: no guest left) */
  request: { to: Guest[]; ics: string } | null;
  /** the CANCEL to guests taken off the list since the last send */
  removed: { to: string[]; ics: string } | null;
  /** what this send leaves remembered (its messages' ids added once queued) */
  sent: Omit<Sent, "ops">;
}

/**
 * What Send invitations (or Send update) sends: the whole family as a REQUEST to the guests, and a CANCEL to whoever was
 * taken off since. The SEQUENCE moves on when what guests see changed, or someone is taken off (a CANCEL always does:
 * RFC 5546 §2.1.4); a guest added alone gets the revision the others have. Nothing when all is as sent, unless the last
 * send never went (`again`): then it goes again as it was, its cancellations too.
 */
export function inviteSend(family: readonly EventRecord[], organizer: Organizer, nowMs: number, o: { again?: boolean } = {}): InviteSend | null {
  const head = headOf(family);
  if (!head) return null;
  const guests = guestsOf(head.detail);
  const was = sentOf(head.detail);
  const print = invitePrint(family);
  const sameAsSent = was !== null && was.print === print && sameSet(guests.map((g) => g.email), was.to);
  if (sameAsSent && !o.again) return null;
  const takenOff = (was?.to ?? []).filter((e) => !guests.some((g) => g.email === e));
  const removedTo = [...new Set([...takenOff, ...(o.again ? (was?.removed ?? []) : [])])].filter((e) => !guests.some((g) => g.email === e));
  if (!guests.length && !removedTo.length) return null;
  const base = Math.max(was?.sequence ?? 0, ...family.map((e) => e.sequence));
  const sequence = was && !sameAsSent && (was.print !== print || takenOff.length) ? base + 1 : base;
  const request = guests.length ? { to: guests, ics: writeIcal(asSent(family, organizer, guests, sequence), { method: "REQUEST", nowMs }) } : null;
  const removed = removedTo.length ? { to: removedTo, ics: cancelIcs({ uid: head.uid, sequence, organizer, to: removedTo, shown: was?.shown ?? null, whole: false, nowMs }) } : null;
  return { sequence, request, removed, sent: { sequence, print, to: guests.map((g) => g.email), removed: removedTo, shown: guests.length ? shownNow(head) : (was?.shown ?? null) } };
}

/**
 * The CANCEL of a whole event to everyone it was sent to (its deletion, told): what they were shown, never an edit not
 * sent yet (Astra's #1).
 */
export function cancelSend(family: readonly EventRecord[], organizer: Organizer, nowMs: number): { to: string[]; ics: string } | null {
  const head = headOf(family);
  const was = head ? sentOf(head.detail) : null;
  if (!head || !was?.to.length) return null;
  const sequence = Math.max(was.sequence, ...family.map((e) => e.sequence)) + 1;
  return { to: was.to, ics: cancelIcs({ uid: head.uid, sequence, organizer, to: was.to, shown: was.shown, whole: true, nowMs }) };
}

/**
 * A guest's REPLY applied to the event they were invited to: their answer, when it's theirs to give (the attendee is the
 * sender, was sent the invitation and is still a guest), names one organizer that is us, isn't older than what was sent,
 * and is newer than the answer they gave before (Astra's #7, #8). Returns the new guest list, or null.
 */
export function applyReply(o: { head: EventRecord; organizer: string; from: string; replyOrganizer: string | null; organizers: number; attendee: string; answer: CalendarAnswer; sequence: number; stampMs: number | null }): Guest[] | null {
  const guests = guestsOf(o.head.detail);
  const sent = sentOf(o.head.detail);
  const from = o.from.toLowerCase();
  const attendee = o.attendee.toLowerCase();
  if (!sent || attendee !== from || o.organizers !== 1 || o.replyOrganizer?.toLowerCase() !== o.organizer.toLowerCase()) return null;
  if (o.sequence < sent.sequence || !sent.to.includes(attendee)) return null;
  const at = guests.findIndex((g) => g.email === attendee);
  if (at < 0) return null;
  const was = guests[at]!;
  const stampMs = o.stampMs ?? -1;
  if (was.replied && (o.sequence < was.replied.sequence || (o.sequence === was.replied.sequence && stampMs <= was.replied.stampMs))) return null;
  return guests.map((g, i) => (i === at ? { ...g, answer: o.answer, replied: { sequence: o.sequence, stampMs } } : g));
}
