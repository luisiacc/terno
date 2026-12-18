// Plan 475 stage 6: the user as an organizer, on a Terno calendar of a plain IMAP account. An event keeps its guests
// (`detail.guests`, on the series or single event) and what was last sent to them (`detail.sent`). Saving never tells
// anyone; Send invitations is its own act (§5, Codex's revision 1). This module is pure: what the guests' state is, and
// the iTIP messages (RFC 5546 REQUEST and CANCEL) a send carries. The service writes and queues them.

import { descriptionOf } from "./meeting";
import type { Attendee, AttendeeAnswer, CalendarEvent } from "@terno/calendar/model";
import { escapeText, writeIcal } from "@terno/calendar/ical-write";
import { CALENDAR_GUESTS_MAX, CALENDAR_TITLE_MAX, fold, icsStamp, invitationFingerprint, propLine, type CalendarAnswer, type CalendarGuest, type CalendarInviteState } from "@terno/core";
import type { EventRecord, EventTimeValue } from "@terno/store";
import { engineEvent } from "./expand";

export interface Guest {
  optional?: boolean;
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
 * One message of a send: the REQUEST to the guests, or a CANCEL (to those taken off, or the whole event's: `whole`). It
 * keeps what it says (`shown`) and its SEQUENCE, so going again says the same, never what changed since. `op`: its
 * message in the outbox; null when it isn't queued: `failed` when queueing refused it (it never went), else the send was
 * cut off before its id was kept (it may have).
 */
export interface Part {
  kind: "request" | "cancel";
  to: string[];
  sequence: number;
  shown: Shown | null;
  op: string | null;
  failed?: true;
  whole?: true;
}

/** A message's place in the outbox: what its delivery is read from. */
export type Sending = Pick<Part, "op" | "failed">;

/**
 * What an address was last sent of the event: the REQUEST's `shown` and its message, and what it had been shown before
 * that one (its own words if that message failed). A cancellation to them says this, never an edit that didn't reach
 * them (Astra's stage 6 verification #1, round 3 #1).
 */
export interface Told {
  shown: Shown;
  op: string;
  before: Shown | null;
}

/**
 * What was last sent: the SEQUENCE it carried, a fingerprint of what guests saw (`print`, bounded), to whom, what each
 * address was told, and the messages still followed (in the outbox, or to send again). `whole`: it's the event's
 * cancellation, which deletes it once every message is queued.
 */
export interface Sent {
  sequence: number;
  print: string;
  to: string[];
  told: Record<string, Told>;
  parts: Part[];
  whole?: true;
}

/**
 * How a message fared in the outbox: `partial`, the server took it for some guests and refused others (the account's
 * Recipient outcomes say who, and send to the rest); `uncertain`, it may or may not have gone.
 */
export type Delivery = "sent" | "sending" | "failed" | "uncertain" | "partial";

/** A message that can go again as it was: it never went, or may not have (the user's call, as the Outbox's Retry is). */
export const retryable = (d: Delivery) => d === "failed" || d === "uncertain";

/** The send's delivery: what most needs saying first (a message that may have gone before one that failed). */
export function overall(parts: readonly Part[], delivery: (p: Sending) => Delivery): Delivery {
  const all = parts.map(delivery);
  for (const d of ["uncertain", "partial", "failed", "sending"] as const) if (all.includes(d)) return d;
  return "sent";
}

/** What an address was last shown, by a message that went or may have (null: nothing reached them). */
export function shownTo(sent: Sent | null, email: string, delivery: (p: Sending) => Delivery): Shown | null {
  const t = sent?.told[email];
  if (!t) return null;
  return delivery({ op: t.op }) === "failed" ? t.before : t.shown;
}

/** The record once a REQUEST is queued: each of its addresses told what it shows (what they had kept as `before`). */
export function toldAfter(sent: Sent, part: Part, delivery: (p: Sending) => Delivery): Record<string, Told> {
  const told: Record<string, Told> = {};
  for (const e of sent.to) if (sent.told[e]) told[e] = sent.told[e];
  if (part.kind !== "request" || !part.op || !part.shown) return told;
  for (const e of part.to) told[e] = { shown: part.shown, op: part.op, before: shownTo(sent, e, delivery) };
  return told;
}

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
    return [{ ...(g.optional === true && { optional: true }), email: email.toLowerCase(), name: typeof name === "string" && name.trim() ? name.trim() : null, answer: ANSWERS.includes(answer as CalendarAnswer) ? (answer as CalendarAnswer) : "needsAction", ...(r && { replied: r }) }];
  });
}

function shownOf(v: unknown): Shown | null {
  if (!isObject(v) || typeof v.title !== "string" || !isObject(v.start) || !isObject(v.end) || typeof v.allDay !== "boolean" || typeof v.firstMs !== "number") return null;
  return { title: v.title, start: v.start as unknown as EventTimeValue, end: v.end as unknown as EventTimeValue, allDay: v.allDay, firstMs: v.firstMs };
}

function partOf(v: unknown): Part | null {
  if (!isObject(v) || (v.kind !== "request" && v.kind !== "cancel") || !Array.isArray(v.to) || typeof v.sequence !== "number") return null;
  return { kind: v.kind, to: strings(v.to), sequence: v.sequence, shown: shownOf(v.shown), op: typeof v.op === "string" ? v.op : null, ...(v.failed === true && { failed: true as const }), ...(v.whole === true && { whole: true as const }) };
}

function toldOf(v: unknown): Record<string, Told> {
  if (!isObject(v)) return {};
  const out: Record<string, Told> = {};
  for (const [email, t] of Object.entries(v)) {
    if (!isObject(t) || typeof t.op !== "string") continue;
    const shown = shownOf(t.shown);
    if (shown) out[email] = { shown, op: t.op, before: shownOf(t.before) };
  }
  return out;
}

export function sentOf(detail: Readonly<Record<string, unknown>>): Sent | null {
  const v = detail.sent;
  if (!isObject(v) || typeof v.sequence !== "number" || typeof v.print !== "string" || !Array.isArray(v.to)) return null;
  const parts = Array.isArray(v.parts) ? v.parts.map(partOf).filter((p): p is Part => p !== null) : [];
  return { sequence: v.sequence, print: v.print, to: strings(v.to), told: toldOf(v.told), parts, ...(v.whole === true && { whole: true as const }) };
}

/** A guest list as the editor sends it, made one: valid addresses, once each, never the organizer, answers kept. */
export function normalGuests(input: readonly CalendarGuest[], was: readonly Guest[], organizer: string): Guest[] {
  const before = new Map(was.map((g) => [g.email, g]));
  const out = new Map<string, Guest>();
  for (const g of input) {
    const email = g.email.trim().toLowerCase();
    if (!EMAIL_RE.test(email) || email === organizer.toLowerCase() || out.has(email)) continue;
    const kept = before.get(email);
    out.set(email, { ...(g.optional && { optional: true }), email, name: g.name?.trim() || null, answer: kept?.answer ?? "needsAction", ...(kept?.replied && { replied: kept.replied }) });
    if (out.size >= CALENDAR_GUESTS_MAX) break;
  }
  return [...out.values()];
}

/** The same guests, by address and name (answers aside): whether a list given changes who's invited. */
export const sameGuests = (a: readonly Guest[], b: readonly Guest[]) => a.length === b.length && a.every((g, i) => g.email === b[i]!.email && g.name === b[i]!.name && g.optional === b[i]!.optional);

/** JSON with sorted keys: the same content always prints the same. */
const canonical = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(canonical) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, canonical(x)])) : v;

/**
 * What the guests see of a family (its times, repeat and exclusions, title, place, notes, status, each changed occurrence
 * too), as a fingerprint: a change to any of it is an update to send. The user's own alerts and busy aren't theirs.
 */
export function invitePrint(family: readonly EventRecord[]): string {
  const rows = [...family]
    .sort((a, b) => (a.recurrenceId < b.recurrenceId ? -1 : a.recurrenceId > b.recurrenceId ? 1 : 0))
    .map((e) => ({ r: e.recurrenceId, s: e.start, e: e.end, a: e.allDay, rule: e.rrule, x: e.detail.exdates ?? null, d: e.detail.rdates ?? null, t: e.title, l: e.location, n: descriptionOf(e.detail), st: e.status, visibility: e.detail.visibility === "default" ? undefined : e.detail.visibility, optional: guestsOf(e.detail).filter((g) => g.optional).map((g) => g.email).join(",") || undefined }));
  return invitationFingerprint(JSON.stringify(canonical(rows)));
}

/**
 * The family's revision as the editor shows it (what guests see, and who they are): a send names it, and is refused when
 * the event changed elsewhere since (Astra's #3).
 */
export function familyRevision(family: readonly EventRecord[]): string {
  const head = headOf(family);
  const sent = head ? sentOf(head.detail) : null;
  // and who it went to, and who a cancellation is still owed to: a send elsewhere since changes it (verification #9,
  // round 3 #2)
  const owed = (sent?.parts ?? []).filter((p) => p.kind === "cancel").flatMap((p) => p.to);
  return invitationFingerprint(invitePrint(family) + JSON.stringify(head ? [guestsOf(head.detail).map((g) => [g.email, g.name]), [...(sent?.to ?? [])].sort(), [...new Set(owed)].sort(), sent?.whole === true] : []));
}

const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x) => b.includes(x));

/**
 * The guests' state of an event the user organizes: nothing to send (no guest, and nobody told), never sent, changed
 * since (Send update, which also sends what didn't go: round 3 #3, a partial delivery never blocks it), or how the last
 * send is going (`delivery`, `overall`'s).
 */
export function inviteState(family: readonly EventRecord[], delivery: Delivery = "sent"): CalendarInviteState | null {
  const head = headOf(family);
  if (!head) return null;
  const guests = guestsOf(head.detail);
  const sent = sentOf(head.detail);
  if (!sent) return guests.length ? "unsent" : null;
  // everyone taken off and told: nothing more to tell once that's delivered (Astra's #12); until then, how it goes
  if (!guests.length && !sent.to.length) return delivery === "sent" ? null : delivery;
  if (!sent.whole && (!sameSet(guests.map((g) => g.email), sent.to) || invitePrint(family) !== sent.print)) return "changed";
  return delivery;
}

const ANSWER_OUT: Readonly<Record<CalendarAnswer, AttendeeAnswer>> = { accepted: "accepted", tentative: "tentative", declined: "declined", needsAction: "needs-action", unknown: "needs-action" };

export interface Organizer {
  email: string;
  name: string | null;
}

/** The family as the guests get it: the organizer named (and in the list, as chair), the guests asked to answer. */
function asSent(family: readonly EventRecord[], organizer: Organizer, guests: readonly Guest[], sequence: number): CalendarEvent[] {
  const chair: Attendee = { email: organizer.email.toLowerCase(), name: organizer.name, answer: "accepted", role: "chair", rsvp: false };
  const attendees: Attendee[] = [chair, ...guests.map((g): Attendee => ({ email: g.email, name: g.name, answer: ANSWER_OUT[g.answer], role: g.optional ? "optional" : "required", rsvp: true }))];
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
  /** its messages to queue, in order (each with its iCalendar text) */
  queue: { part: Part; ics: string }[];
  /** what this send leaves remembered: its messages' ids are added as each is queued, and who was told what */
  sent: Sent;
}

/** A CANCEL message (to those taken off, or the whole event's), saying what its addresses were shown. */
const cancelPart = (uid: string, organizer: Organizer, part: Part, nowMs: number) => ({ part, ics: cancelIcs({ uid, sequence: part.sequence, organizer, to: part.to, shown: part.shown, whole: part.whole === true, nowMs }) });

/** A message to send again as it was. */
const again = (p: Part): Part => ({ kind: p.kind, to: p.to, sequence: p.sequence, shown: p.shown, op: null, ...(p.whole && { whole: true as const }) });

/** Cancellations to these addresses, one per thing they were shown (each says only what its own addresses saw). */
function cancelsTo(sent: Sent | null, emails: readonly string[], sequence: number, whole: boolean, delivery: (p: Sending) => Delivery): Part[] {
  const groups = new Map<string, Part>();
  for (const e of emails) {
    const shown = shownTo(sent, e, delivery);
    // nothing reached them: nothing to take back
    if (!shown) continue;
    const key = JSON.stringify(shown);
    const p = groups.get(key) ?? { kind: "cancel" as const, to: [], sequence, shown, op: null, ...(whole && { whole: true as const }) };
    p.to.push(e);
    groups.set(key, p);
  }
  return [...groups.values()];
}

/**
 * What Send invitations (or Send update) sends: the whole family as a REQUEST to the guests, and a CANCEL to whoever was
 * taken off since. The SEQUENCE moves on when what guests see changed, or someone is taken off (a CANCEL always does:
 * RFC 5546 §2.1.4); a guest added alone gets the revision the others have. A message of the last send that never went
 * (or may not have: `delivery`) goes again as it was, a CANCEL with what it said then, and nothing that went is sent
 * twice; one still in the outbox stays followed (round 3 #5). Null: nothing to send.
 */
export function inviteSend(family: readonly EventRecord[], organizer: Organizer, nowMs: number, delivery: (p: Sending) => Delivery = () => "sent"): InviteSend | null {
  const head = headOf(family);
  if (!head) return null;
  const guests = guestsOf(head.detail);
  const emails = guests.map((g) => g.email);
  const was = sentOf(head.detail);
  if (was?.whole) return null;
  const print = invitePrint(family);
  const sameAsSent = was !== null && was.print === print && sameSet(emails, was.to);
  // the cancellations that didn't go, still to those not invited again
  const owed = (was?.parts ?? []).filter((p) => p.kind === "cancel" && retryable(delivery(p))).map((p) => ({ ...p, to: p.to.filter((e) => !emails.includes(e)) })).filter((p) => p.to.length);
  // what's still in the outbox is followed until it settles (a REQUEST a newer one replaces isn't)
  const going = (was?.parts ?? []).filter((p) => (p.kind === "cancel" || sameAsSent) && (delivery(p) === "sending" || (sameAsSent && delivery(p) === "partial")));
  if (sameAsSent) {
    const request = was.parts.find((p) => p.kind === "request" && retryable(delivery(p)));
    const queue = [...owed.map((p) => cancelPart(head.uid, organizer, again(p), nowMs)), ...(request && guests.length ? [{ part: again({ ...request, to: emails }), ics: writeIcal(asSent(family, organizer, guests, request.sequence), { method: "REQUEST", nowMs }) }] : [])];
    if (!queue.length) return null;
    return { sequence: was.sequence, queue, sent: { ...was, parts: [...going, ...queue.map((q) => q.part)] } };
  }
  const takenOff = (was?.to ?? []).filter((e) => !emails.includes(e));
  if (!guests.length && !takenOff.length && !owed.length) return null;
  const base = Math.max(was?.sequence ?? 0, ...family.map((e) => e.sequence));
  const sequence = was && (was.print !== print || takenOff.length) ? base + 1 : base;
  const queue = [
    ...owed.map((p) => cancelPart(head.uid, organizer, again(p), nowMs)),
    ...cancelsTo(was, takenOff, sequence, false, delivery).map((p) => cancelPart(head.uid, organizer, p, nowMs)),
    ...(guests.length ? [{ part: { kind: "request" as const, to: emails, sequence, shown: shownNow(head), op: null }, ics: writeIcal(asSent(family, organizer, guests, sequence), { method: "REQUEST", nowMs }) }] : []),
  ];
  const told = Object.fromEntries(Object.entries(was?.told ?? {}).filter(([e]) => emails.includes(e)));
  return { sequence, queue, sent: { sequence, print, to: emails, told, parts: [...going, ...queue.map((q) => q.part)] } };
}

/**
 * The event's cancellation (its deletion, told): a CANCEL to everyone told, each saying what they were shown, never an
 * edit not sent (Astra's #1); and the cancellations still owed, as they were. Once begun, only what of it didn't go goes
 * again (round 3 #6). Null: nobody to tell.
 */
export function cancelSend(family: readonly EventRecord[], organizer: Organizer, nowMs: number, delivery: (p: Sending) => Delivery = () => "sent"): InviteSend | null {
  const head = headOf(family);
  const was = head ? sentOf(head.detail) : null;
  if (!head || !was) return null;
  const going = was.parts.filter((p) => p.kind === "cancel" && delivery(p) === "sending");
  if (was.whole) {
    const queue = was.parts.filter((p) => retryable(delivery(p))).map((p) => cancelPart(head.uid, organizer, again(p), nowMs));
    return queue.length ? { sequence: was.sequence, queue, sent: { ...was, parts: [...going, ...queue.map((q) => q.part)] } } : null;
  }
  const sequence = Math.max(was.sequence, ...family.map((e) => e.sequence)) + 1;
  const owed = was.parts.filter((p) => p.kind === "cancel" && retryable(delivery(p))).map((p) => ({ ...p, to: p.to.filter((e) => !was.to.includes(e)) })).filter((p) => p.to.length);
  const queue = [...owed.map((p) => cancelPart(head.uid, organizer, again(p), nowMs)), ...cancelsTo(was, was.to, sequence, true, delivery).map((p) => cancelPart(head.uid, organizer, p, nowMs))];
  if (!queue.length) return null;
  return { sequence, queue, sent: { ...was, sequence, whole: true, parts: [...going, ...queue.map((q) => q.part)] } };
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
