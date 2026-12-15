// Plan 463: an attendee's iTIP REPLY (RFC 5546 §3.2.3) to one invitation, kept to MS-OXCICAL's stricter reading: exactly
// one VEVENT and exactly one ATTENDEE. Every property is written again from its parsed parts, so no value can carry a line
// break into another property.

import type { IcsAttendee, IcsComponent, IcsEvent, IcsInvitation, IcsProp } from "./ics";

export type ReplyPartstat = "ACCEPTED" | "TENTATIVE" | "DECLINED";

// control characters a content line can't hold (RFC 5545 §3.1: CONTROL, except HTAB in values)
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000a-\u001f\u007f]/g;

function paramValue(v: string): string {
  // eslint-disable-next-line no-control-regex
  const clean = v.replace(/["\u0000-\u001f\u007f]/g, "");
  return /[:;,]/.test(clean) ? `"${clean}"` : clean;
}

/** One property as a content line (unfolded). */
export function propLine(p: IcsProp): string {
  const name = p.name.replace(/[^A-Z0-9-]/gi, "");
  const params = Object.entries(p.params)
    .map(([k, vs]) => `;${k.replace(/[^A-Z0-9-]/gi, "")}=${vs.map(paramValue).join(",")}`)
    .join("");
  return `${name}${params}:${p.value.replace(CONTROL, "")}`;
}

const encoder = new TextEncoder();

/** RFC 5545 §3.1: lines of at most 75 octets, continued after CRLF and a space, never inside a UTF-8 character. */
export function fold(line: string): string {
  if (encoder.encode(line).length <= 75) return line;
  const out: string[] = [];
  let current = "";
  let bytes = 0;
  for (const ch of line) {
    const size = encoder.encode(ch).length;
    const room = out.length ? 74 : 75;
    if (bytes + size > room) {
      out.push(current);
      current = "";
      bytes = 0;
    }
    current += ch;
    bytes += size;
  }
  out.push(current);
  return out.join("\r\n ");
}

function componentLines(c: IcsComponent, into: string[]): void {
  into.push(`BEGIN:${c.name}`);
  for (const p of c.props) into.push(propLine(p));
  for (const child of c.children) componentLines(child, into);
  into.push(`END:${c.name}`);
}

/** A UTC DATE-TIME (`YYYYMMDDTHHMMSSZ`). */
export function icsStamp(ms: number): string {
  return new Date(Math.floor(ms / 1000) * 1000).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}

/** `icsStamp` read back to ms; null when it isn't one, or names a time no calendar has (February 30). */
export function stampMs(stamp: string): number | null {
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(stamp);
  if (!m) return null;
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6]));
  return icsStamp(ms) === stamp ? ms : null;
}

const COPIED = ["UID", "RECURRENCE-ID", "DTSTART", "DTEND", "DURATION", "SUMMARY", "ORGANIZER"] as const;

/**
 * The REPLY for `event` of `invitation`, answered `partstat` by `attendee` at `now` (its DTSTAMP). The organizer's software
 * matches on UID, RECURRENCE-ID and SEQUENCE; the times and summary come along as they came, with the VTIMEZONEs they name.
 */
export function buildReply(invitation: IcsInvitation, event: IcsEvent, attendee: IcsAttendee, partstat: ReplyPartstat, now: number): string {
  const lines = ["BEGIN:VCALENDAR", "PRODID:-//Terno//Terno//EN", "VERSION:2.0", "METHOD:REPLY"];
  // a time (optional in a REPLY) naming a zone the request didn't define is left out: a REPLY defines every zone it
  // names (RFC 5546 §3.2.3), and Terno has no VTIMEZONE of its own to send; DTEND and DURATION go with their DTSTART. The
  // RECURRENCE-ID, which says which instance, stays as the organizer wrote it.
  const undefinedZone = (p: IcsProp) => (p.name === "DTSTART" || p.name === "DTEND") && (p.params.TZID ?? []).some((id) => !invitation.zones.has(id));
  const picked = COPIED.flatMap((name) => event.component.props.filter((p) => p.name === name).slice(0, 1));
  const dropStart = picked.some((p) => p.name === "DTSTART" && undefinedZone(p));
  const copied = picked.filter((p) => !undefinedZone(p) && !(dropStart && (p.name === "DURATION" || p.name === "DTEND")));
  const zoneIds = new Set(copied.flatMap((p) => p.params.TZID ?? []));
  for (const id of zoneIds) {
    const z = invitation.zones.get(id);
    if (z) componentLines(z, lines);
  }
  lines.push("BEGIN:VEVENT");
  for (const p of copied) {
    if (p.name === "DTSTART") lines.push(`SEQUENCE:${event.sequence}`, `DTSTAMP:${icsStamp(now)}`);
    lines.push(propLine(p));
  }
  if (!copied.some((p) => p.name === "DTSTART")) lines.push(`SEQUENCE:${event.sequence}`, `DTSTAMP:${icsStamp(now)}`);
  const params: Record<string, readonly string[]> = { PARTSTAT: [partstat] };
  for (const [k, v] of Object.entries(attendee.prop.params)) if (k !== "PARTSTAT" && k !== "RSVP") params[k] = v;
  lines.push(propLine({ name: "ATTENDEE", params, value: attendee.prop.value }));
  lines.push("END:VEVENT", "END:VCALENDAR");
  return `${lines.map(fold).join("\r\n")}\r\n`;
}
