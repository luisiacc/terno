import { describe, expect, it } from "vitest";
import { writtenText } from "../writing/extract";
import { conversationScheduling, type ScheduledMessage } from "./conversation";
import { forwardParts } from "./forward";

const zone = "America/Mexico_City";
/** Thursday, October 22, 2026, 9:00 in Mexico City */
const NOW = Date.UTC(2026, 9, 22, 15);
const HOUR = 3_600_000;
const at = (day: number, hour: number, minute = 0) => Date.UTC(2026, 9, day, hour + 6, minute);
const gmail = (from: string, date: string | null) => `---------- Forwarded message ---------\nFrom: ${from}\n${date ? `Date: ${date}\n` : ""}Subject: Meeting\nTo: Dev <dev@example.org>\n\n`;

/** a message as the backend makes it: the words above the forward, and what it forwards, each cleaned */
function message(text: string, over: Partial<ScheduledMessage> = {}, id = 1, sentAt = NOW): ScheduledMessage {
  const parts = forwardParts(text, { sentAt, zone });
  return {
    id,
    from: "boss@example.org",
    mine: false,
    others: 0,
    sentAt,
    text: writtenText(parts ? parts.above : text),
    ...(parts && { forwarded: { text: writtenText(parts.body), sentAt: parts.sentAt } }),
    ...over,
  };
}
const said = (...messages: ScheduledMessage[]) => conversationScheduling(messages, { zone });

describe("a request above a forward (plan 520)", () => {
  it("splits at the forward, never at one a reply quotes, and reads its own date in English and Spanish", () => {
    expect(forwardParts(`Can you join?\n\n${gmail("Rob <rob@example.org>", "Wed, 21 Oct 2026 at 18:12")}Let's meet Friday at 1pm.`, { sentAt: NOW, zone })).toEqual({ above: "Can you join?\n\n", body: "Let's meet Friday at 1pm.", sentAt: at(21, 18, 12) });
    expect(forwardParts("¿Te sumas?\n\n---------- Forwarded message ---------\nDe: Valeria <v@example.org>\nFecha: mar, 20 oct 2026 a las 9:10\nAsunto: Sesión\n\nQuedamos el viernes.", { sentAt: NOW, zone })).toMatchObject({ body: "Quedamos el viernes.", sentAt: at(20, 9, 10) });
    expect(forwardParts("Can you join?\n\n-----Original Message-----\nFrom: Lee <lee@example.org>\nSent: Tuesday, October 20, 2026 8:10 AM\nSubject: Call\n\nCan we meet Friday at 3 PM?", { sentAt: NOW, zone })).toMatchObject({ body: "Can we meet Friday at 3 PM?", sentAt: at(20, 8, 10) });
    expect(forwardParts("Begin forwarded message:\n\nFrom: Rob\nSubject: x\n\nHi", { sentAt: NOW, zone })).toMatchObject({ body: "Hi", sentAt: null });
    expect(forwardParts("Sounds good.\n\n> ---------- Forwarded message ---------\n> From: Rob", { sentAt: NOW, zone })).toBeNull();
    expect(forwardParts("No forward here, Friday at 3.", { sentAt: NOW, zone })).toBeNull();
  });

  it("offers the forward's one time to the one who asks: the testers' forwards", () => {
    // Rhea's: no header date, the date said
    expect(said(message(`Can you join this one?\n\n${gmail("Rob <rob@example.org>", null)}Let’s meet Friday, October 23 at 1pm for an hour.`))).toEqual({ kind: "proposed", messageId: 1, options: [{ startMs: at(23, 13), endMs: at(23, 14), window: false, zone: null }] });
    // Maya's: confirmed between others, the same instant in two zones, its own end
    expect(said(message(`Looping you in — can you join this one?\n\n${gmail("Hannah <hannah@example.org>", "Thu, Oct 22, 2026 at 8:10 AM")}Hi Dev,\nWe're confirmed for Thursday, October 29 from 3:30 PM to 4:30 PM CDMX (9:30 PM GMT — I'll be working late from London). Feel free to bring Maya along.\nBest,\nHannah`))).toMatchObject({ kind: "proposed", options: [{ startMs: at(29, 15, 30), endMs: at(29, 16, 30) }] });
    // Sofia's, in Spanish
    expect(said(message(`Sofi, te reenvío esto, ¿puedes sumarte?\n\n${gmail("Valeria <v@example.org>", "jue, 22 oct 2026 a las 9:10").replace("From:", "De:").replace("Date:", "Fecha:")}Hola equipo,\nQuedamos el viernes 23 de octubre de 4:00 a 5:00 pm para revisar los resultados de campaña.\nSaludos,\nValeria`))).toMatchObject({ kind: "proposed", options: [{ startMs: at(23, 16), endMs: at(23, 17) }] });
    // a weekday read by the forward's own date, which says which Friday
    expect(said(message(`Can you join?\n\n${gmail("Jane <jane@example.org>", "Tue, Oct 20, 2026 at 9:00 AM")}Could we meet Friday at 11am for 30 minutes?`))).toMatchObject({ options: [{ startMs: at(23, 11), endMs: at(23, 11, 30) }] });
  });

  it("offers nothing that may be another time (Astra's critique)", () => {
    const join = (forwarded: string, date: string | null = "Tue, Oct 20, 2026 at 9:00 AM") => said(message(`Can you join this one?\n\n${gmail("Jane <jane@example.org>", date)}${forwarded}`));
    // no date of its own: a weekday or "tomorrow" may be last week's
    expect(join("Could we meet Friday at 11am for 30 minutes?", null)).toBeNull();
    expect(join("Can we meet tomorrow at 9am?", null)).toBeNull();
    // last Friday's, forwarded now: read by its own date, it's over
    expect(join("Could we meet Friday at 11am?", "Mon, Oct 12, 2026 at 9:00 AM")).toBeNull();
    expect(join("Thursday at 3 PM or Friday at 10 AM?")).toBeNull();
    expect(join("Friday at 11am is cancelled.")).toBeNull();
    expect(join("Maybe Friday at 11am? tbc")).toBeNull();
    expect(join("The report is due Friday at 5 PM.")).toBeNull();
    expect(join("Great news, the launch went well.")).toBeNull();
  });

  it("only when they ask the user to join, and say no time of their own", () => {
    const body = `${gmail("Rob <rob@example.org>", "Wed, Oct 21, 2026 at 6:12 PM")}Let's meet Friday, October 23 at 1pm.`;
    for (const above of ["FYI only, no need to attend.", "FYI only", "Dev - pls sort. J", "Please sort the invoice", "Can you make slides for this?", "Thanks!"]) expect(said(message(`${above}\n\n${body}`)), above).toBeNull();
    // their own time is theirs to offer
    expect(said(message(`FYI looping you in — can you join the follow-up Monday at 11am?\n\n${body}`))).toMatchObject({ options: [{ startMs: at(26, 11) }] });
    // the user's own forward, a copy, or a machine's
    for (const over of [{ mine: true }, { copied: true }, { automated: true }]) expect(said(message(`Can you join this one?\n\n${body}`, over))).toBeNull();
  });

  it("is a meeting of its own: no yes to an earlier offer, no earlier length, and a yes to it agrees (Astra's critique)", () => {
    const body = `${gmail("Rob <rob@example.org>", "Wed, Oct 21, 2026 at 6:12 PM")}Let's meet Friday, October 23 at 1pm.`;
    const offer = message("Could we do Friday, October 23 at 1pm for 2 hours?", { from: "ana@example.org" }, 1, NOW - 2 * HOUR);
    expect(said(offer, message(`Can you join this one?\n\n${body}`, {}, 2))).toEqual({ kind: "proposed", messageId: 2, options: [{ startMs: at(23, 13), endMs: null, window: false, zone: null }] });
    expect(said(message(`Can you join this one?\n\n${body}`), message("Sure, I'll be there.", { mine: true, from: "me@example.org" }, 2, NOW + HOUR))).toMatchObject({ kind: "agreed", messageId: 2, option: { startMs: at(23, 13), endMs: null } });
  });

  it("what the code review found: no wrong time from the header, the year, a hidden other, or a later doubt (Astra's review)", () => {
    const join = (forwarded: string, date: string | null = "Tue, Oct 20, 2026 at 9:00 AM") => said(message(`Can you join this one?\n\n${gmail("Jane <jane@example.org>", date)}${forwarded}`));
    // a header date after the forward, or in another zone, isn't the clock its "tomorrow" is read by
    expect(join("Can we meet tomorrow at 1pm?", "Fri, Oct 23, 2026 at 8:00 AM")).toBeNull();
    expect(join("Can we meet tomorrow at 1pm?", "Wed, Oct 21, 2026 at 11:00 PM PDT")).toBeNull();
    // with no header, a date already past isn't next year's
    expect(join("Let's meet October 12 at 1pm.", null)).toBeNull();
    // the other choice is unsure, or an edge: no one of them is offered
    expect(join("Friday at 1pm or next Friday at 2pm?")).toBeNull();
    expect(join("Friday at 1pm, or Saturday after 3pm?")).toBeNull();
    // one time alone that reads two ways, or a window
    expect(join("Can we meet Thursday at 5?", "Thu, Oct 22, 2026 at 8:00 AM")).toBeNull();
    expect(join("I'm free Friday between 2 and 4.")).toBeNull();
    // the same time, doubted further on
    expect(join("Let's meet Friday at 1pm. Friday at 1pm is tentative.")).toBeNull();
    // the body's first line isn't the header's once a blank line ended it
    expect(said(message(`Can you join this one?\n\n${gmail("Jane <jane@example.org>", "Tue, Oct 20, 2026 at 9:00 AM")}Date: Friday at 1pm or\nSaturday at 2pm`))).toBeNull();
    // they say not to come, they come themselves, or it isn't a meeting they ask about
    const body = `${gmail("Rob <rob@example.org>", "Wed, Oct 21, 2026 at 6:12 PM")}Let's meet Friday, October 23 at 1pm.`;
    for (const above of ["Please do not join this one.", "I will join this one.", "Can you go over the slides?", "No need to attend, just FYI.", "Can you make it? Actually no need to come after all."]) expect(said(message(`${above}\n\n${body}`)), above).toBeNull();
    // "Original message attached" is no forward: its own words are read as before
    expect(said(message("Original message attached for reference.\nCan we meet Friday, October 23 at 1pm?"))).toMatchObject({ kind: "proposed", options: [{ startMs: at(23, 13) }] });
  });

  it("a move of the forwarded meeting keeps its length (Astra's review)", () => {
    const body = `${gmail("Rob <rob@example.org>", "Wed, Oct 21, 2026 at 6:12 PM")}Let's meet Friday, October 23 at 1pm for an hour.`;
    expect(said(message(`Can you join this one?\n\n${body}`), message("Sure, I'll be there.", { mine: true, from: "me@example.org" }, 2, NOW + HOUR), message("Can we move it to Monday at 4pm?", {}, 3, NOW + 2 * HOUR))).toMatchObject({ kind: "moved", options: [{ startMs: at(26, 16), endMs: at(26, 17) }] });
  });

  it("looks for a header in the first few lines only (Astra's review: a long run of blank lines was read again and again)", () => {
    expect(forwardParts(`Can you join this one?\n\n---------- Forwarded message ---------\n${"\n".repeat(7_800)}From: A <a@example.org>\nDate: Tue, Oct 20, 2026 at 9:00 AM`, { sentAt: NOW, zone })).toMatchObject({ sentAt: null });
  });
});
