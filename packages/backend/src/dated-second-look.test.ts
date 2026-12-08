/**
 * Plan 210 (iteration 5, revision 3): the second look. Its trigger and bounds are pure (`lookAt`, `secondLook` with fakes); the
 * worker's part runs through the real backend (RPC, settings, limiter, SQLite) with a scripted model and clock, as
 * dated.test.ts does: one claim per mark, across a failure and a restart, Spam and a mute read again, "nothing asked".
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AiError, createAi, DATED_AGAIN_CHARS, promptText, type AiOptions, type Completion, type CompletionRequest, type DatedInput, type DatedResult, type ProviderConfig } from "@terno/ai";
import { createMemoryTransportPair, RpcClient } from "@terno/core/rpc";
import { demoRegistry } from "@terno/mail";
import { msg, threadOf } from "@terno/store/conformance";
import type { IncomingMessage } from "@terno/store";
import { afterEach, describe, expect, it } from "vitest";
import { Backend, plaintextCipher } from "./backend";
import { cardMonths, holdsMoment, lookAt, secondLook, timedByTwins, type LookDeps } from "./dated-second-look";

const at = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m - 1, d, h, min).getTime();
// Tuesday, November 10, 2026
const NOW = at(2026, 11, 10, 12);
const none = { items: [], settled: [], moved: [], replaced: [] } satisfies DatedResult;
const look = (text: string, o: Partial<Parameters<typeof lookAt>[0]> = {}) => lookAt({ text, subject: "", arrivedAt: NOW, automated: false, shown: [], first: none, ...o });

const BOOK_CLUB = "Hello ladies,\n\nWe're meeting Tuesday the 17th at 7:00 at my house for The Lighthouse Keeper's Daughter. I'll make the lemon bars, someone please bring decaf because I'm out.\n\nMargaret, you said you'd do the discussion questions this time, thank you! And could you let me know by Monday the 16th whether you can host in December?\n\nJoan, could you confirm the library meeting room for January by Friday?\n\nSee you soon,\nDolores";
const MEETING = "We're meeting Tuesday the 17th at 7:00 at my house for The Lighthouse Keeper's Daughter.";
const HOST = { kind: "respond" as const, text: "Tell Dolores whether you can host in December", quote: "let me know by Monday the 16th whether you can host in December", due: "2026-11-16", time: null };
const REGISTRATION = "Dear Student,\n\nSpring 2027 registration is now open for graduate students. Your enrollment window closes Wednesday, December 9 at 11:59 PM. Doctoral students must register for at least 9 credits to keep full-time status and funding.\n\nRegister in HalvorsenOne > Student Center.\n\nOffice of the Registrar";
const CLOSES = "Your enrollment window closes Wednesday, December 9 at 11:59 PM.";

describe("which sentences get a second look", () => {
  it("a day with a time or a closing, from the mail's own day on, en and es; never an amount, a street, a schedule or a day gone", () => {
    expect(holdsMoment(MEETING, NOW)).toBe(true);
    expect(holdsMoment(CLOSES, NOW)).toBe(true);
    expect(holdsMoment("Nos reunimos el martes 17 a las 19:00 en mi casa.", NOW)).toBe(true);
    expect(holdsMoment("La inscripción cierra el miércoles 9 de diciembre.", NOW)).toBe(true);
    // a day alone, a time alone
    expect(holdsMoment("See you Tuesday!", NOW)).toBe(false);
    expect(holdsMoment("The doors open at 7:00.", NOW)).toBe(false);
    // what reads as a day and isn't
    expect(holdsMoment("Amount due: $12.10", NOW)).toBe(false);
    expect(holdsMoment("Pickup: Valencia St & 20th St, 9:21 PM", NOW)).toBe(false);
    expect(holdsMoment("The report runs every Monday at 6:00 AM.", NOW)).toBe(false);
    expect(holdsMoment("Delivered: Thursday, October 29 at 3:38 PM", NOW)).toBe(false);
    expect(holdsMoment("Entregado el jueves 29 de octubre a las 15:38", NOW)).toBe(false);
    // a December mail's "January 5" is next year's
    expect(holdsMoment("The office reopens January 5 at 9:00.", at(2026, 12, 20))).toBe(true);
  });

  it("only what nothing returned covers: Margaret's book club and Sam's registration, not the request the reading kept", () => {
    expect(look(BOOK_CLUB, { first: { ...none, items: [HOST] } })).toEqual([MEETING]);
    expect(look(REGISTRATION, { automated: true })).toEqual([CLOSES]);
    // the meeting quoted, or its day returned with a quote the mail doesn't hold word for word: covered
    expect(look(BOOK_CLUB, { first: { ...none, items: [HOST, { kind: "event", text: "Book club", quote: "We're meeting Tuesday the 17th at 7:00", due: "2026-11-17", time: "19:00" }] } })).toEqual([]);
    // (iteration 5's code review, point 3: only when its words name the same thing: the book)
    expect(look(BOOK_CLUB, { first: { ...none, items: [HOST, { kind: "event", text: "Book club: The Lighthouse Keeper's Daughter", quote: "book club at Dolores's", due: "2026-11-17", time: "19:00" }] } })).toEqual([]);
    // a settlement's or a move's evidence, and an open item's day it was shown (a reminder of it)
    expect(look(REGISTRATION, { first: { ...none, settled: [{ label: "o1", evidence: "Your enrollment window closes Wednesday" }] } })).toEqual([]);
    expect(look(REGISTRATION, { first: { ...none, moved: [{ label: "o1", due: "2026-12-09", time: "23:59", evidence: "enrollment window closes", text: null, textEvidence: null }] } })).toEqual([]);
    expect(look(REGISTRATION, { shown: [{ due: "2026-12-09", text: "Register for spring classes (enrollment window)" }] })).toEqual([]);
    // es
    const es = "Hola a todas:\n\nNos reunimos el martes 17 a las 19:00 en mi casa. ¿Me avisas antes del lunes 16 si puedes ser anfitriona en diciembre?\n\nDolores";
    expect(look(es, { first: { ...none, items: [{ ...HOST, quote: "Me avisas antes del lunes 16 si puedes ser anfitriona en diciembre", due: "2026-11-15" }] } })).toEqual(["Nos reunimos el martes 17 a las 19:00 en mi casa."]);
    expect(look(es, { first: { ...none, items: [{ kind: "event", text: "Club de lectura", quote: "Nos reunimos el martes 17 a las 19:00", due: "2026-11-17", time: "19:00" }] } })).toEqual([]);
  });

  it("never what the checks would refuse: a receipt, a charge made by itself, a sale's end, a scam's pressure, en and es", () => {
    expect(look("Payment received on Tuesday, November 17 at 10:15. Thank you!")).toEqual([]);
    expect(look("Se cobró tu suscripción el martes 17 de noviembre a las 10:15.")).toEqual([]);
    expect(look("Your bill of $64.20 is due November 20 at 5 PM.\n\nAutoPay is on: we'll charge your Visa on the due date.")).toEqual([]);
    expect(look("Tu plan se renueva automáticamente el 20 de noviembre a las 9:00.")).toEqual([]);
    expect(look("50% off everything: the sale ends Sunday, November 15 at midnight!")).toEqual([]);
    expect(look("Your account will be suspended within 24 hours. Verify your account by November 11 at 5 PM.")).toEqual([]);
    // a charge said off, or failed, is still asked about
    expect(look("Auto-renew is off. Your domain expires on December 7 at 11:59 PM.")).toEqual(["Your domain expires on December 7 at 11:59 PM."]);
  });

  it("an automated mail's listing is never asked about: more moments than the bound, or one on a list's line", () => {
    const newsletter = "Upcoming events:\n\nThe holiday market opens Saturday, November 21 at 10:00 AM.\nThe book swap is Tuesday, November 24 at 7 PM at the library.\nThe town meeting is Thursday, December 3 at 7:00 PM.";
    expect(look(newsletter, { automated: true })).toEqual([]);
    expect(look("This month:\n\n- RevOps Live (virtual) — Thursday, Dec 3, 1 PM ET", { automated: true })).toEqual([]);
    // a person's three are asked about two at a time, in the mail's order
    expect(look(newsletter)).toEqual(["The holiday market opens Saturday, November 21 at 10:00 AM.", "The book swap is Tuesday, November 24 at 7 PM at the library."]);
  });

  it("the claims ledger's third batch: a proposal the reader hasn't accepted adds no plan or deadline (Diego's workshop, Carla's gift box)", () => {
    const FER = "¡Hola Diego!\n\nTe escribo por lo que platicamos en la cocina 😄 ¿Siempre sí te animas a dar el taller \"Identidad para negocios pequeños\" el jueves 19 a las 18:00 en la sala grande?\n\nNecesito que me confirmes antes del lunes para meterlo al newsletter de la comunidad y abrir el registro. Si te late, mándame también un título final y dos líneas de descripción.\n\nGracias!!\nFer";
    const confirm = { kind: "respond" as const, text: "Confirmarle a Fer si darás el taller", quote: "Necesito que me confirmes antes del lunes para meterlo al newsletter de la comunidad y abrir el registro.", due: "2026-11-15", time: null };
    expect(look(FER, { first: { ...none, items: [confirm] } })).toEqual([]);
    const CARLA = "Hola Diego,\n\nQueremos sacar una caja de regalo para Navidad con el ensamble y el espadín. La imprenta necesita los archivos a más tardar el 4 de diciembre para entregarnos el 15.\n\n¿Me confirmas antes del viernes 20 si te da tiempo de hacerla? Si no, buscamos otra opción.\n\nCarla";
    const answer = { kind: "respond" as const, text: "Responder a Carla sobre la caja navideña", quote: "¿Me confirmas antes del viernes 20 si te da tiempo de hacerla?", due: "2026-11-19", time: null };
    expect(look(CARLA, { first: { ...none, items: [answer] } })).toEqual([]);
    // en, a question or a yes waited on anywhere
    expect(look("Would you be up for leading the onboarding workshop on Thursday, November 19 at 3:00 PM?")).toEqual([]);
    expect(look("The print shop needs the files by December 4 at 5 PM. If you're in, I'll send the brief.")).toEqual([]);
    // the reader's own word for it (a promise of theirs the mail names) is an acceptance: its days are read again
    const promised = { kind: "promise", text: "send Carla the gift box files", due: null };
    expect(look(CARLA, { first: { ...none, items: [answer] }, shown: [promised] })).toEqual(["La imprenta necesita los archivos a más tardar el 4 de diciembre para entregarnos el 15."]);
    // its code review: a bill's own deadline in a proposal's mail is still asked about; "¿te da tiempo de pagar?" is no proposal
    expect(look("Tu factura vence el 20 de noviembre a las 17:00. ¿Te da tiempo de pagar?")).toEqual(["Tu factura vence el 20 de noviembre a las 17:00."]);
    expect(look(`${CARLA}\n\nPor cierto, tu factura de octubre vence el 25 de noviembre a las 17:00.`, { first: { ...none, items: [answer] } })).toEqual(["Por cierto, tu factura de octubre vence el 25 de noviembre a las 17:00."]);
    expect(look("Would you be up for leading the workshop on Thursday, November 19 at 3:00 PM? Also, please send the signed contract by Friday, November 13 at 5 PM.")).toEqual(["Also, please send the signed contract by Friday, November 13 at 5 PM."]);
    // a request with a day is no proposal ("could you … by"), nor a question asking whether they can host (the book club)
    expect(look("Could you send me the deck? The board meets Tuesday, November 17 at 9:00 AM.")).toEqual(["The board meets Tuesday, November 17 at 9:00 AM."]);
    expect(look(BOOK_CLUB, { first: { ...none, items: [HOST] } })).toEqual([MEETING]);
    // round 18's code review: a proposal of something else leaves the mail's other moments to be asked about, en and es
    expect(look("The board meets Thursday, November 19 at 3 PM. Would you like to join me for lunch next week?")).toEqual(["The board meets Thursday, November 19 at 3 PM."]);
    expect(look("La junta de consejo es el jueves 19 de noviembre a las 15:00. ¿Te animas a comer conmigo la próxima semana?")).toEqual(["La junta de consejo es el jueves 19 de noviembre a las 15:00."]);
  });

  it("at most two sentences and 1,000 characters, each whole", () => {
    const long = `We meet Tuesday, November 17 at 7:00 to go over ${"the long list of things ".repeat(36)}.`;
    expect(long.length).toBeGreaterThan(DATED_AGAIN_CHARS - 200);
    expect(long.length).toBeLessThan(DATED_AGAIN_CHARS);
    const text = `${long}\nThen Wednesday, November 18 at 9:00 we ${"walk the whole site again ".repeat(10)}.\nThursday, November 19 at 8:00 is the dinner.`;
    const asked = look(text);
    expect(asked).toEqual([long, "Thursday, November 19 at 8:00 is the dinner."]);
    expect(asked.join("").length).toBeLessThanOrEqual(DATED_AGAIN_CHARS);
  });
});

describe("the second look's one call (pure, with fakes)", () => {
  const input: DatedInput = { text: BOOK_CLUB, subject: "Book club the 17th", from: { name: "Dolores Haney", automated: false }, reader: { name: "Margaret", addressed: "cc" }, to: [], cc: [], receivedAt: "x", zone: "UTC", open: [], language: "en" };
  const o = { text: BOOK_CLUB, subject: input.subject, arrivedAt: NOW, automated: false, shown: [], input, promptChars: Infinity };
  const deps = (over: Partial<LookDeps> = {}) => {
    const calls: string[] = [];
    const d: LookDeps = {
      recheck: async () => (calls.push("recheck"), "go"),
      claim: async () => (calls.push("claim"), true),
      read: async (i) => {
        calls.push(`read ${i.again?.length ?? 0}`);
        return { ...none, items: [{ kind: "event", text: "Book club at Dolores's", quote: "We're meeting Tuesday the 17th at 7:00", due: "2026-11-17", time: "19:00" }] };
      },
      aborted: () => false,
      ...over,
    };
    return { calls, d };
  };
  const first: DatedResult = { ...none, items: [HOST] };

  it("asks once about the uncovered sentence, the text already read around it, and keeps only items quoting it", async () => {
    const seen: DatedInput[] = [];
    const { calls, d } = deps();
    const read = d.read;
    d.read = async (i) => (seen.push(i), read(i));
    const r = await secondLook(first, o, d);
    expect(calls).toEqual(["recheck", "claim", "read 1"]);
    expect(seen[0]).toEqual({ ...input, again: [MEETING] });
    expect(r).toMatchObject({ asked: 1, complete: true, result: { items: [HOST, { kind: "event", due: "2026-11-17" }] } });
    // an item quoting elsewhere, a settlement or a move from the look: never kept (the first reading had all of the mail)
    const { d: elsewhere } = deps({ read: async () => ({ items: [{ ...HOST, quote: "could you confirm the library meeting room for January by Friday" }], settled: [{ label: "o1", evidence: "x" }], moved: [{ label: "o1", due: "2026-11-20", time: null, evidence: "x", text: null, textEvidence: null }], replaced: [] }) });
    expect(await secondLook(first, o, elsewhere)).toEqual({ result: first, asked: 1, complete: true });
  });

  it("no call for what's covered; Spam, a mute or the settings read again first; one claim; a failure keeps the reading, incomplete", async () => {
    const covered = deps();
    expect(await secondLook({ ...first, items: [HOST, { kind: "event", text: "Book club", quote: MEETING, due: "2026-11-17", time: "19:00" }] }, o, covered.d)).toMatchObject({ asked: 0, complete: true });
    expect(covered.calls).toEqual([]);
    for (const go of ["drop", "stop"] as const) {
      const r = deps({ recheck: async () => go });
      expect(await secondLook(first, o, r.d)).toBe(go);
      expect(r.calls).toEqual([]);
    }
    const claimed = deps({ claim: async () => false });
    expect(await secondLook(first, o, claimed.d)).toEqual({ result: first, asked: 0, complete: false });
    expect(claimed.calls).toEqual(["recheck"]);
    const error = new Error("503");
    expect(await secondLook(first, o, deps({ read: async () => Promise.reject(error) }).d)).toEqual({ result: first, asked: 1, complete: false, error });
    // the first reading's own signal ended it: that's the worker's to handle, never the look's
    await expect(secondLook(first, o, deps({ read: async () => Promise.reject(error), aborted: () => true }).d)).rejects.toBe(error);
  });
});

describe("iteration 5's code review", () => {
  it("AutoPay said in the mail rejects only the obligation it's about, with the checks' vetoes (point 2)", () => {
    expect(look("AutoPay is on. Your card has expired. Please pay invoice 3318 by November 25 at 5 PM.")).toEqual(["Please pay invoice 3318 by November 25 at 5 PM."]);
    expect(look("AutoPay is on for your electricity account.\n\nThe lease renewal form is due November 25 at 5 PM.")).toEqual(["The lease renewal form is due November 25 at 5 PM."]);
    expect(look("AutoPay is on. A balance of $40.00 remains, due November 25 at 5 PM.")).toEqual(["A balance of $40.00 remains, due November 25 at 5 PM."]);
    expect(look("Your plan renews automatically each year.\n\nYour free trial ends November 25 at 11:59 PM.")).toEqual(["Your free trial ends November 25 at 11:59 PM."]);
    // its own: still never asked
    expect(look("Your plan will renew automatically on November 25 at 9:00.")).toEqual([]);
  });

  it("a day returned or shown covers only a sentence about the same thing (point 3)", () => {
    const report = { kind: "respond" as const, text: "Send Ana the Q3 report", quote: "Please send me the Q3 report by Friday, November 20 at noon.", due: "2026-11-20", time: "12:00" };
    expect(look("Please send me the Q3 report by Friday, November 20 at noon. The lease renewal closes Friday, November 20 at 5 PM.", { first: { ...none, items: [report] } })).toEqual(["The lease renewal closes Friday, November 20 at 5 PM."]);
    expect(look("The lease renewal closes Friday, November 20 at 5 PM.", { shown: [{ kind: "pay", text: "Pay the Brightline bill", due: "2026-11-20" }] })).toEqual(["The lease renewal closes Friday, November 20 at 5 PM."]);
    // a statement's due date beside the balance the reading quoted, and a reminder naming the open item: the same thing
    const balance = { kind: "pay" as const, text: "Pay $215.50 for the Cobaltline card", quote: "Statement balance: $215.50", due: "2026-11-25", time: null };
    expect(look("Statement balance: $215.50\nPayment due date: November 25, 2026", { first: { ...none, items: [balance] } })).toEqual([]);
    expect(look("Reminder: the lease renewal closes Friday, November 20 at 5 PM.", { shown: [{ kind: "respond", text: "Return the lease renewal form", due: "2026-11-20" }] })).toEqual([]);
  });

  it("round 14's faults: a card's figures and its day in words are one card, whichever the first reading took (Priya's Meridian)", () => {
    const CARD = "Priya Natarajan,\n\nYour Meridian Business Platinum card ending in 4417 expires at the end of December (12/26). Your replacement card has shipped and should arrive within 7–10 business days.\n\nTo avoid interruptions, activate the new card when it arrives and update it with merchants that bill you automatically before your current card expires on December 31, 2026.\n\nMeridian Card Services | Log in to manage your account.";
    const o = { automated: true, from: "Meridian Business Card" };
    // the day in words (the panel's first reading)
    const words = { kind: "expire" as const, text: "Activate the Meridian Business Platinum card and update automatic-billing merchants (expires Dec 31)", quote: "update it with merchants that bill you automatically before your current card expires on December 31, 2026.", due: "2026-12-31", time: null };
    expect(look(CARD, { ...o, first: { ...none, items: [words] } })).toEqual([]);
    // the figures alone, the 26th (the reading's card rule)
    const figures = { kind: "expire" as const, text: "Update merchants with the new Meridian Business Platinum card (expires 12/26)", quote: "Your Meridian Business Platinum card ending in 4417 expires at the end of December (12/26).", due: "2026-12-26", time: null };
    expect(look(CARD, { ...o, first: { ...none, items: [figures] } })).toEqual([]);
    // an open item of the card, shown to a reminder of it
    expect(look(CARD, { ...o, shown: [{ kind: "expire", text: "Update merchants for the Meridian Business Platinum card", due: "2026-12-31" }] })).toEqual([]);
    // another card's month, or nothing returned: still asked
    expect(look(CARD, o)).toHaveLength(2);
    expect(cardMonths("Your card expires at the end of December (12/26).")).toEqual(["2026-12"]);
    expect(cardMonths("Tu tarjeta vence 03/27.")).toEqual(["2027-03"]);
    expect(cardMonths("We'll see you 12/26 at the party.")).toEqual([]);
    expect(cardMonths("Your card expires 12/26/2026.")).toEqual([]);
  });

  it("a list's post the reader isn't named on gets no second look; one sent to them through a list still does (finding 9)", () => {
    const post = "Hola a todos:\n\nYo los acentos en versales los dejo siempre.\n\nPor cierto, la reunión mensual de la lista es el jueves 19 a las 20:00 en la cantina de siempre.\n\nHéctor";
    expect(look(post, { automated: true })).toHaveLength(1);
    expect(look(post, { automated: true, listed: true, addressed: "none" })).toEqual([]);
    expect(look(REGISTRATION, { automated: true, listed: true, addressed: "to" })).toEqual([CLOSES]);
  });

  describe("what a look returns that's already there, or already gone, is dropped (finding 10)", () => {
    const run = async (text: string, o: { first?: DatedResult["items"]; shown?: Parameters<typeof lookAt>[0]["shown"]; answer: DatedResult["items"]; arrivedAt?: number; now?: number; automated?: boolean }) => {
      const input: DatedInput = { text, subject: "", from: { name: "Sender", automated: o.automated ?? true }, reader: { name: "Reader", addressed: "to" }, to: [], cc: [], receivedAt: "x", zone: "UTC", open: [], language: "en" };
      const first = { ...none, items: o.first ?? [] };
      const r = await secondLook(first, { text, subject: "", arrivedAt: o.arrivedAt ?? NOW, automated: o.automated ?? true, shown: o.shown ?? [], now: o.now ?? NOW, input, promptChars: Infinity }, { recheck: async () => "go", claim: async () => true, read: async () => ({ ...none, items: o.answer }), aborted: () => false });
      if (typeof r === "string") throw new Error(r);
      expect(r.asked).toBe(1);
      return r.result.items.slice(first.items.length).map((x) => x.text);
    };

    it("a stay's check-out, or another moment of a stay or a flight already there", async () => {
      const HOTEL = "Your stay is confirmed.\n\nCheck-in: Monday, November 16, 2026 (3:00 PM)\nCheck-out: Wednesday, November 18, 2026 (11:00 AM)\n\nTotal: $764.10 (prepaid)";
      const stay = { kind: "event" as const, text: "Stay in Chicago", quote: "Check-in: Monday, November 16, 2026 (3:00 PM)", due: "2026-11-16", time: "15:00" };
      expect(await run(HOTEL, { first: [stay], answer: [{ kind: "event", text: "Hotel Marlowe Fulton Market (check-out Wed)", quote: "Check-out: Wednesday, November 18, 2026 (11:00 AM)", due: "2026-11-18", time: "11:00" }] })).toEqual([]);
      const CASA = "Llegada: miércoles 25 de noviembre, a partir de las 15:00\nSalida: martes 1 de diciembre, antes de las 11:00";
      const estancia = { kind: "event" as const, text: "Estancia en Casa Malasaña (salida el 1 dic)", quote: "Llegada: miércoles 25 de noviembre, a partir de las 15:00", due: "2026-11-25", time: "15:00" };
      expect(await run(CASA, { first: [estancia], answer: [{ kind: "event", text: "Salida de Casa Malasaña (antes de las 11:00)", quote: "Salida: martes 1 de diciembre, antes de las 11:00", due: "2026-12-01", time: null }] })).toEqual([]);
      const TRIP = "DEPART — Saturday, 05 Dec 2026\nPC 7 · SFO 11:55 PM → BLR 6:05 AM (Mon 07 Dec) via SIN\n\nRETURN — Saturday, 12 Dec 2026\nPC 8 · BLR 1:30 AM → SFO 4:40 PM";
      const out = { kind: "event" as const, text: "Flight from San Francisco to Bengaluru (arrives Mon 07 Dec)", quote: "DEPART — Saturday, 05 Dec 2026", due: "2026-12-05", time: "23:55" };
      // (round 18: the return, its day's line over its clock's, is a moment too: read with its time, it's covered)
      const back = { kind: "event" as const, text: "Flight from Bengaluru to San Francisco", quote: "RETURN — Saturday, 12 Dec 2026", due: "2026-12-12", time: "01:30" };
      expect(await run(TRIP, { first: [out, back], answer: [{ ...out, quote: "PC 7 · SFO 11:55 PM → BLR 6:05 AM (Mon 07 Dec) via SIN" }] })).toEqual([]);
    });

    it("an open item of its conversation or sender named on the same day; something else that day is kept", async () => {
      const LUCIA = "Hola Diego:\n\nRecuerda que vence el 17.\n\nLucía";
      const pay = { kind: "pay", text: "Pagar $3,214.00 de la declaración de octubre", due: "2026-11-17" };
      const declaration = { kind: "respond" as const, text: "Presentar la declaración mensual de octubre", quote: "Recuerda que vence el 17.", due: "2026-11-17", time: null };
      expect(await run(LUCIA, { automated: false, shown: [pay], answer: [declaration] })).toEqual([]);
      expect(await run(LUCIA, { automated: false, shown: [{ ...pay, due: "2026-11-18" }], answer: [declaration] })).toEqual([declaration.text]);
    });

    it("round 14's faults: the same thing in the same family whatever day each reading gave it, never another part of it", async () => {
      const DOMAIN = "Hi Priya,\n\nPlease renew lumora.io by Monday, November 30 to keep your email running.\n\nIf it isn't renewed, your lumora.io domain expires Friday, December 4 at 11:59 PM.\n\nHarborDNS";
      const renew = { kind: "renew" as const, text: "Renew the lumora.io domain", quote: "Please renew lumora.io by Monday, November 30 to keep your email running.", due: "2026-11-30", time: null };
      const expiry = { kind: "expire" as const, text: "lumora.io domain expires (Dec 4)", quote: "If it isn't renewed, your lumora.io domain expires Friday, December 4 at 11:59 PM.", due: "2026-12-04", time: "23:59" };
      expect(await run(DOMAIN, { first: [renew], answer: [expiry] })).toEqual([]);
      // an ask the look gives a day for: the same request
      const HANNAH = "Hi Priya,\n\nWho did your 409A, and would you use them again? We grant options on Friday, November 20 at 9:00.\n\nHannah";
      const ask = { kind: "ask", text: "Answer Hannah about your 409A provider", due: null };
      expect(await run(HANNAH, { automated: false, shown: [ask], answer: [{ kind: "respond", text: "Tell Hannah who did your 409A", quote: "We grant options on Friday, November 20 at 9:00.", due: "2026-11-20", time: null }] })).toEqual([]);
    });

    it("the Codex code review: never another of its kind on another day, by the look's whole words (another card, another amount)", async () => {
      // two cards of one name, told apart only by their quotes' endings
      const CARDS = "Your Meridian Business Platinum card ending in 4417 expires on December 31, 2026.\nYour Meridian Business Platinum card ending in 8822 expires on January 31, 2027.";
      const first = { kind: "expire" as const, text: "Update the Meridian Business Platinum card", quote: "Your Meridian Business Platinum card ending in 4417 expires on December 31, 2026.", due: "2026-12-31", time: null };
      const other = { ...first, quote: "Your Meridian Business Platinum card ending in 8822 expires on January 31, 2027.", due: "2027-01-31" };
      expect(await run(CARDS, { first: [first], answer: [other] })).toEqual([other.text]);
      // another amount of one name
      const DUES = "Your Harbor Club dues of $120.00 are due December 15, 2026.";
      expect(await run(DUES, { shown: [{ kind: "pay", text: "Pay the Harbor Club dues of $95.00", due: "2026-11-15" }], answer: [{ kind: "pay", text: "Pay the Harbor Club dues", quote: DUES, due: "2026-12-15", time: null }] })).toEqual(["Pay the Harbor Club dues"]);
    });

    it("the Codex code review: never another period's bill on another day; a month said as a day isn't a period (the domain's expiry above)", async () => {
      const BILL = "Your December electricity invoice is due December 21, 2026.";
      const december = { kind: "pay" as const, text: "Pay the December electricity invoice", quote: BILL, due: "2026-12-21", time: null };
      expect(await run(BILL, { shown: [{ kind: "pay", text: "Pay the November electricity invoice", due: "2026-11-20" }], answer: [december] })).toEqual([december.text]);
      const FACTURA = "Tu factura de luz de diciembre vence el 21 de diciembre de 2026.";
      const diciembre = { kind: "pay" as const, text: "Pagar la factura de luz de diciembre", quote: FACTURA, due: "2026-12-21", time: null };
      expect(await run(FACTURA, { shown: [{ kind: "pay", text: "Pagar la factura de luz de noviembre", due: "2026-11-20" }], answer: [diciembre] })).toEqual([diciembre.text]);
      // the same bill, its month said only as its day: still one
      expect(await run(BILL, { shown: [{ kind: "pay", text: "Pay the December electricity invoice", due: "2026-12-20" }], answer: [december] })).toEqual([]);
    });

    it("never a day already past its Missed window", async () => {
      const RFP = "Dear Jordan,\n\nKey dates:\nWritten questions due: November 6, 2026\nResponses due: November 20, 2026, 5:00 PM Eastern\n\nAlicia";
      const responses = { kind: "respond" as const, text: "Submit the Meridian RFP response", quote: "Responses due: November 20, 2026, 5:00 PM Eastern", due: "2026-11-20", time: "17:00" };
      const questions = { kind: "respond" as const, text: "Submit written questions for the Meridian RFP", quote: "Written questions due: November 6, 2026", due: "2026-11-06", time: null };
      const o = { automated: false, arrivedAt: at(2026, 10, 28, 9), first: [responses], answer: [questions] };
      expect(await run(RFP, { ...o, now: at(2026, 11, 16, 9) })).toEqual([]);
      expect(await run(RFP, { ...o, now: at(2026, 11, 12, 9) })).toEqual([questions.text]);
    });
  });

  describe("round 17's faults: a twin that adds a time gives it to the first item (Priya's Bengaluru flight)", () => {
    const TRIP = "DEPART — Saturday, 05 Dec 2026\nPC 7 · SFO 11:55 PM → BLR 6:05 AM (Mon 07 Dec) via SIN\nBoarding 11:10 PM\n\nRETURN — Saturday, 12 Dec 2026\nPC 8 · BLR 1:30 AM → SFO 4:40 PM";
    const LINE = "PC 7 · SFO 11:55 PM → BLR 6:05 AM (Mon 07 Dec) via SIN";
    const items = async (text: string, first: DatedResult["items"], answer: DatedResult["items"]) => {
      const input: DatedInput = { text, subject: "", from: { name: "Pacific Crest Airlines", automated: true }, reader: { name: "Priya", addressed: "to" }, to: [], cc: [], receivedAt: "x", zone: "UTC", open: [], language: "en" };
      const r = await secondLook({ ...none, items: first }, { text, subject: "", arrivedAt: NOW, automated: true, shown: [], now: NOW, input, promptChars: Infinity }, { recheck: async () => "go", claim: async () => true, read: async () => ({ ...none, items: answer }), aborted: () => false });
      if (typeof r === "string") throw new Error(r);
      return r.result.items;
    };
    // the panel's own reading (#34) and its look (#35)
    const out = { kind: "event" as const, text: "Flight to Bengaluru via SIN (arrives Mon 07 Dec)", quote: "DEPART — Saturday, 05 Dec 2026", due: "2026-12-05", time: null };
    const back = { kind: "event" as const, text: "Flight from Bengaluru to San Francisco", quote: "RETURN — Saturday, 12 Dec 2026", due: "2026-12-12", time: "01:30" };
    const wall = { day: "2026-12-05", time: "23:55", zone: "America/Los_Angeles", place: "San Francisco" };
    const twin = { kind: "event" as const, text: "Flight to Bengaluru (arrives Mon 07 Dec)", quote: LINE, due: "2026-12-05", time: "23:55", wall, at: Date.UTC(2026, 11, 6, 7, 55) };

    it("the untimed flight takes the look's time, its clock and instant, and stays one row; the timed return is untouched", async () => {
      expect(await items(TRIP, [out, back], [twin])).toEqual([{ ...out, time: "23:55", wall, at: twin.at }, back]);
    });

    it("a twin that disagrees with a time the first already has changes nothing; one on another day or of another kind lends nothing", async () => {
      const timed = { ...out, time: "22:00" };
      expect(await items(TRIP, [timed], [twin])).toEqual([timed]);
      // the arrival's day is another moment of the flight: dropped as a repeat, and no time of its own for the departure
      expect(await items(TRIP, [out], [{ ...twin, due: "2026-12-07", time: "06:05" }])).toEqual([out]);
      // something else on that day keeps its own row, and lends nothing
      const other = { kind: "respond" as const, text: "Send the visa papers to Halvorsen travel", quote: LINE, due: "2026-12-05", time: "23:55" };
      expect(await items(TRIP, [out], [other])).toEqual([out, other]);
    });

    it("a request's part of the day comes with the twin's quote, where checkDates reads it", async () => {
      const NOTES = "Hi Priya,\n\nCould you send me your notes for the board deck, which goes out Saturday, December 5? Halvorsen’s deadline is that Saturday morning.\n\nDaniel";
      const req = { kind: "respond" as const, text: "Send Daniel your notes for the board deck", quote: "Could you send me your notes for the board deck, which goes out Saturday, December 5?", due: "2026-12-05", time: null };
      const morning = { ...req, quote: "Halvorsen’s deadline is that Saturday morning." };
      expect(await items(NOTES, [req], [morning])).toEqual([morning]);
    });

    describe("round 17's code review: only the same item, beside its quote, lends its time; ambiguous, none", () => {
      const ev = (text: string, quote: string, time: string | null = null) => ({ kind: "event" as const, text, quote, due: "2026-11-20", time });
      it("a return flight never times the outbound one, en and es, by its way, its places, its number or its route", () => {
        const AUSTIN = "Flight to Austin — Friday, November 20\nReturn flight from Austin — Friday, November 20, 11:10 PM";
        const out = ev("Flight to Austin", "Flight to Austin — Friday, November 20");
        expect(timedByTwins([out], [ev("Return flight from Austin", "Return flight from Austin — Friday, November 20, 11:10 PM", "23:10")], AUSTIN)).toEqual([out]);
        // the places alone ("to Austin", "from Austin"), with no word for the way back
        expect(timedByTwins([out], [ev("Flight from Austin", "Return flight from Austin — Friday, November 20, 11:10 PM", "23:10")], AUSTIN)).toEqual([out]);
        const ES = "Vuelo a Austin — viernes 20 de noviembre\nVuelo de regreso desde Austin — viernes 20 de noviembre, 23:10";
        const ida = ev("Vuelo a Austin", "Vuelo a Austin — viernes 20 de noviembre");
        expect(timedByTwins([ida], [ev("Vuelo de regreso desde Austin", "Vuelo de regreso desde Austin — viernes 20 de noviembre, 23:10", "23:10")], ES)).toEqual([ida]);
        // leaving and getting there, es: the departure's line against the arrival's
        const LLEGADA = "Salida del vuelo a Austin — viernes 20 de noviembre\nLlegada del vuelo a Austin — viernes 20 de noviembre, 23:10";
        const salida = ev("Vuelo a Austin", "Salida del vuelo a Austin — viernes 20 de noviembre");
        expect(timedByTwins([salida], [ev("Vuelo a Austin (llegada)", "Llegada del vuelo a Austin — viernes 20 de noviembre, 23:10", "23:10")], LLEGADA)).toEqual([salida]);
        // leaving and getting there; two flight numbers; two routes
        const LEGS = "Pacific Crest PC 7 SFO → AUS: departs Friday, November 20\nPacific Crest PC 9 AUS → SFO: arrives Friday, November 20, 11:10 PM";
        const leg = ev("Pacific Crest flight PC 7 SFO → AUS (departs)", "Pacific Crest PC 7 SFO → AUS: departs Friday, November 20");
        const other = ev("Pacific Crest flight (arrives)", "Pacific Crest PC 9 AUS → SFO: arrives Friday, November 20, 11:10 PM", "23:10");
        expect(timedByTwins([leg], [other], LEGS)).toEqual([leg]);
        expect(timedByTwins([leg], [{ ...other, text: "Pacific Crest flight PC 9" }], LEGS)).toEqual([leg]);
        expect(timedByTwins([leg], [{ ...other, text: "Pacific Crest flight AUS → SFO" }], LEGS)).toEqual([leg]);
      });

      it("never from another paragraph, nor when two untimed items, or two twins, could be the one", () => {
        const APART = "Flight to Austin — Friday, November 20\n\nYour flight to Austin boards at 11:10 PM, Friday, November 20";
        const out = ev("Flight to Austin", "Flight to Austin — Friday, November 20");
        const twin = ev("Flight to Austin", "Your flight to Austin boards at 11:10 PM, Friday, November 20", "23:10");
        expect(timedByTwins([out], [twin], APART)).toEqual([out]);
        const TOGETHER = APART.replace("\n\n", "\n");
        expect(timedByTwins([out], [twin], TOGETHER)).toEqual([{ ...out, time: "23:10" }]);
        expect(timedByTwins([out, { ...out }], [twin], TOGETHER)).toEqual([out, out]);
        expect(timedByTwins([out], [twin, { ...twin, time: "22:00" }], TOGETHER)).toEqual([out]);
      });
    });
  });
});

describe("round 18's faults: a day's line and its clock's line under it are one moment (Theo's Skyway flight)", () => {
  const SKYWAY = "Thanks for flying Skyway, THEO MARSH.\n\nConfirmation code: QX7R4M\n\nFlight SW 1182\nMon, 16 Nov 2026\nSan Francisco (SFO) 8:15 AM → Austin (AUS) 1:52 PM\nBoarding 7:40 AM · Gate assigned at check-in · Seat 3C (Comfort+)\n\nReturn: SW 1907\nWed, 18 Nov 2026\nAustin (AUS) 5:05 PM → San Francisco (SFO) 6:58 PM · Seat 4A\n\nCheck in opens 24 hours before departure in the Skyway app.\nBooked by: Shipfast Summit Travel (on behalf of the passenger)\n\nSkyway Airlines · Customer care 1-800-555-0144";
  const OUT_LINE = "Mon, 16 Nov 2026 San Francisco (SFO) 8:15 AM → Austin (AUS) 1:52 PM";
  // the panel's reading (#18): the outbound quoted by its day's line, no time; the return timed
  const out = { kind: "event" as const, text: "Skyway flight SW 1182 from San Francisco to Austin", quote: "Mon, 16 Nov 2026", due: "2026-11-16", time: null };
  const back = { kind: "event" as const, text: "Skyway flight SW 1907 from Austin to San Francisco", quote: "Wed, 18 Nov 2026", due: "2026-11-18", time: "17:05" };
  const flight = (first: DatedResult["items"], text = SKYWAY) => look(text, { automated: true, first: { ...none, items: first } });

  it("the untimed flight's moment is asked about, its day's line and its clock's line as one; the timed return's never", () => {
    expect(flight([out, back])).toEqual([OUT_LINE]);
    // a time read covers it as before; round 19: a quote that saw the trip's clocks and took none doesn't
    expect(flight([{ ...out, time: "08:15" }, back])).toEqual([]);
    expect(flight([{ ...out, quote: "San Francisco (SFO) 8:15 AM → Austin (AUS) 1:52 PM" }, back])).toEqual([OUT_LINE]);
    // the clock on the line after a label, en and es
    expect(look("Your booking\nMonday, November 16\nDeparts\n8:15 AM", { automated: true, first: { ...none, items: [{ ...out, quote: "Monday, November 16" }] } })).toEqual(["Monday, November 16 Departs 8:15 AM"]);
    expect(look("Tu reserva\nlunes 16 de noviembre\nSale:\n08:15", { automated: true, first: { ...none, items: [{ ...out, quote: "lunes 16 de noviembre" }] } })).toEqual(["lunes 16 de noviembre Sale: 08:15"]);
    // never across a paragraph, nor a day's line that ends a sentence, nor a clock's line with a day of its own
    expect(look("Your booking\nMonday, November 16\n\n8:15 AM", { first: { ...none, items: [{ ...out, quote: "Monday, November 16" }] } })).toEqual([]);
    expect(look("Your appointment is on Monday, November 16.\nPlease come in at 8:15 AM.", { first: { ...none, items: [{ ...out, quote: "Your appointment is on Monday, November 16." }] } })).toEqual([]);
  });

  it("the look's twin gives the outbound its 8:15 and stays one row; the twin rules of round 17's code review hold", async () => {
    const input: DatedInput = { text: SKYWAY, subject: "Your trip confirmation – SFO to AUS", from: { name: "Skyway Airlines", automated: true }, reader: { name: "Theo Marsh", addressed: "to" }, to: [], cc: [], receivedAt: "x", zone: "UTC", open: [], language: "en" };
    const looked = async (answer: DatedResult["items"]) => {
      const r = await secondLook({ ...none, items: [out, back] }, { text: SKYWAY, subject: input.subject, arrivedAt: NOW, automated: true, shown: [], now: NOW, from: "Skyway Airlines", input, promptChars: Infinity }, { recheck: async () => "go", claim: async () => true, read: async (i) => (expect(i.again).toEqual([OUT_LINE]), { ...none, items: answer }), aborted: () => false });
      if (typeof r === "string") throw new Error(r);
      return r.result.items;
    };
    const wall = { day: "2026-11-16", time: "08:15", zone: "America/Los_Angeles", place: "San Francisco" };
    const twin = { kind: "event" as const, text: "Skyway flight SW 1182 from San Francisco to Austin", quote: "San Francisco (SFO) 8:15 AM → Austin (AUS) 1:52 PM", due: "2026-11-16", time: "08:15", wall, at: Date.UTC(2026, 10, 16, 16, 15) };
    expect(await looked([twin])).toEqual([{ ...out, time: "08:15", wall, at: twin.at }, back]);
    // another flight number, or the return's way, lends nothing
    expect(timedByTwins([out], [{ ...twin, text: "Skyway flight SW 1907" }], SKYWAY)).toEqual([out]);
    expect(timedByTwins([out], [{ ...twin, text: "Skyway return flight from Austin" }], SKYWAY)).toEqual([out]);
    // nor the return's own line, in another paragraph
    expect(timedByTwins([out], [{ ...twin, text: "Skyway flight from Austin to San Francisco", quote: "Austin (AUS) 5:05 PM → San Francisco (SFO) 6:58 PM", time: "17:05" }], SKYWAY)).toEqual([out]);
  });
});

describe("round 19's faults: an untimed item covers a moment only by the clock it took (Diego's outbound flight)", () => {
  const AERO = "AEROPACÍFICO\n\nHola, DIEGO RAMIREZ CASTANEDA:\n\nGracias por volar con nosotros. Esta es la confirmación de tu itinerario.\n\nClave de reservación: KQ7RTM\n\nIDA — Martes 24 de noviembre de 2026\nAP 0017 · Ciudad de México (MEX T1) 21:35 → Madrid (MAD T4) 15:10 (+1)\nEmbarque: 20:50 · Puerta: se informa en el aeropuerto\nClase: Turista · Equipaje: 1 pieza de 23 kg\n\nREGRESO — Martes 1 de diciembre de 2026\nAP 0018 · Madrid (MAD T4) 17:45 → Ciudad de México (MEX T1) 21:20\nEmbarque: 17:00\n\nTotal pagado: $21,874.00 MXN\n\nDocumentos: pasaporte vigente por la duración del viaje. Check-in en línea disponible 24 horas antes de la salida.\n\naeropacifico.com.mx · Este correo es informativo; no respondas a esta dirección.";
  const IDA_LINE = "IDA — Martes 24 de noviembre de 2026 AP 0017 · Ciudad de México (MEX T1) 21:35 → Madrid (MAD T4) 15:10 (+1)";
  // the panel's reading (#21): the outbound quoted with both its lines and given no time; the return on Madrid's clock
  const ida = { kind: "event" as const, text: "Vuelo de Ciudad de México a Madrid", quote: "IDA — Martes 24 de noviembre de 2026\nAP 0017 · Ciudad de México (MEX T1) 21:35 → Madrid (MAD T4) 15:10 (+1)", due: "2026-11-24", time: null };
  const regreso = { kind: "event" as const, text: "Vuelo de Madrid a Ciudad de México", quote: "REGRESO — Martes 1 de diciembre de 2026\nAP 0018 · Madrid (MAD T4) 17:45 → Ciudad de México (MEX T1) 21:20", due: "2026-12-01", time: "10:45" };
  const trip = (items: DatedResult["items"]) => look(AERO, { subject: "Confirmación de compra · Ciudad de México – Madrid · Clave KQ7RTM", automated: true, first: { ...none, items } });

  it("the outbound, quoted with its clock's line and given no time, is asked about; the timed return never", () => {
    expect(trip([ida, regreso])).toEqual([IDA_LINE]);
    // timed, it covers its moment
    expect(trip([{ ...ida, time: "21:35" }, regreso])).toEqual([]);
  });

  it("an event whose quote states one start took that clock (checkDates gives it), and covers it; a request that only saw a clock doesn't", () => {
    const BOOKING = "Your booking\nMonday, November 16\nDeparts 8:15 AM from Gate 4";
    const event = { kind: "event" as const, text: "Train to Portland", quote: "Monday, November 16\nDeparts 8:15 AM from Gate 4", due: "2026-11-16", time: null };
    expect(look(BOOKING, { automated: true, first: { ...none, items: [event] } })).toEqual([]);
    const ES = "Tu reserva\nlunes 16 de noviembre\nSale a las 08:15 del andén 4";
    expect(look(ES, { automated: true, first: { ...none, items: [{ ...event, quote: "lunes 16 de noviembre\nSale a las 08:15 del andén 4" }] } })).toEqual([]);
    const FORM = "Registration\nMonday, November 16\nCloses 5:00 PM";
    expect(look(FORM, { automated: true, first: { ...none, items: [{ kind: "respond", text: "Register", quote: "Monday, November 16\nCloses 5:00 PM", due: "2026-11-16", time: null }] } })).toEqual(["Monday, November 16 Closes 5:00 PM"]);
  });

  it("the look's twin gives the outbound 21:35 and stays one row, the return untouched (round 17's twin rules)", async () => {
    const input: DatedInput = { text: AERO, subject: "Confirmación de compra", from: { name: "AeroPacífico", automated: true }, reader: { name: "Diego Ramírez Castañeda", addressed: "to" }, to: [], cc: [], receivedAt: "x", zone: "America/Mexico_City", open: [], language: "es" };
    const twin = { kind: "event" as const, text: "Vuelo AP 0017 de Ciudad de México a Madrid", quote: "AP 0017 · Ciudad de México (MEX T1) 21:35 → Madrid (MAD T4) 15:10 (+1)", due: "2026-11-24", time: "21:35" };
    const r = await secondLook({ ...none, items: [ida, regreso] }, { text: AERO, subject: input.subject, arrivedAt: NOW, automated: true, shown: [], now: NOW, from: "AeroPacífico", input, promptChars: Infinity }, { recheck: async () => "go", claim: async () => true, read: async (i) => (expect(i.again).toEqual([IDA_LINE]), { ...none, items: [twin] }), aborted: () => false });
    if (typeof r === "string") throw new Error(r);
    expect(r.result.items).toEqual([{ ...ida, time: "21:35" }, regreso]);
    // the return's flight lends nothing to the outbound
    expect(timedByTwins([ida], [{ ...twin, text: "Vuelo AP 0018 de Madrid a Ciudad de México", quote: "AP 0018 · Madrid (MAD T4) 17:45 → Ciudad de México (MEX T1) 21:20", time: "17:45" }], AERO)).toEqual([ida]);
  });
});

// ─── the worker ─────────────────────────────────────────────────────────────

type Item = { kind: string; text: string; quote: string; due: string | null; time: string | null };
const reply = (items: Item[] = []): Completion => ({ text: JSON.stringify({ items, settled: [], moved: [], replaced: [] }), stop: "end" });
const me = { name: "Margaret Kowalczyk", email: "me@terno.test" };
const dolores = { name: "Dolores Haney", email: "dolores@people.test" };
const registrar = { name: "Office of the Registrar", email: "registrar@uni.test" };
const EVENT: Item = { kind: "event", text: "Book club at Dolores's", quote: "We're meeting Tuesday the 17th at 7:00", due: "2026-11-17", time: "19:00" };
const isLook = (req: CompletionRequest) => promptText(req.messages[0]!.content).includes("<look_again>");
// the dated reader's requests, not another task's (follow-ups, replies)
const dated = (requests: readonly CompletionRequest[]) => requests.filter((r) => promptText(r.system).startsWith("You read one email a person received"));
const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), "terno-look-"));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const model = { requests: [] as CompletionRequest[], gate: null as Promise<void> | null, answer: (_r: CompletionRequest): Completion | Promise<Completion> => reply() };
  const clock = { now: NOW };
  const factory = (config: ProviderConfig, options: AiOptions) =>
    createAi(config, {
      ...options,
      transport: {
        complete: async (req) => {
          if (dated([req]).length) model.requests.push(req);
          if (model.gate && isLook(req)) await Promise.race([model.gate, new Promise((_, reject) => (req.signal.aborted ? reject(req.signal.reason) : req.signal.addEventListener("abort", () => reject(req.signal.reason), { once: true })))]);
          return model.answer(req);
        },
      },
    });
  const open = async () => {
    const backend = new Backend({ dbPath: join(dir, "d.db"), version: "t", cipher: plaintextCipher, providers: demoRegistry, autoSync: false, demoAi: true, aiFactory: factory, now: () => clock.now });
    await backend.store.ready;
    const [c, s] = createMemoryTransportPair();
    backend.connect(s, { clientId: "r", origin: "renderer" });
    let stopped = false;
    const stop = async () => {
      if (stopped) return;
      stopped = true;
      await backend.stop();
    };
    cleanups.push(stop);
    return { backend, client: new RpcClient(c), stop };
  };
  const first = await open();
  const { account } = await first.backend.store.accounts.create({ kind: "gmail", email: me.email, displayName: me.name, color: "brown", now: 0 });
  await first.client.call("settings.update", { ai: { provider: "fake", model: "demo" } });
  await first.client.call("settings.update", { dated: { enabled: true } });
  // the dated reader alone: Follow-ups (on by default) reads received mail too since plan 280, a request of its own
  await first.client.call("settings.update", { followups: { enabled: false } });
  clock.now += 120_000;
  let seq = 0;
  const receive = async (backend: Backend, over: Partial<IncomingMessage> = {}) => {
    const id = `l-${seq++}`;
    const m = msg({ accountId: account.id, from: dolores, to: [{ name: "Pageturners", email: "club@people.test" }], cc: [me], isSent: false, inInbox: true, isRead: false, date: clock.now - 60_000 + seq, subject: "Book club the 17th - and December?", bodyText: BOOK_CLUB, providerMsgId: id, ...over });
    await backend.ingestSliced([m], true, undefined, undefined, undefined, undefined, undefined, true);
    return { thread: await threadOf(backend.store, id), id: (await backend.store.dated.marks.page(null, 100)).at(-1)?.messageId ?? -1 };
  };
  const raw = (backend: Backend) => (backend.store as unknown as { db: { run(sql: string, ...a: unknown[]): unknown; all<T>(sql: string, ...a: unknown[]): T[] } }).db;
  const read = async (backend: Backend) => {
    backend.dated.wake();
    await expect.poll(() => backend.store.dated.marks.count()).toBe(0);
  };
  return { ...first, open, model, clock, receive, raw, read };
}

describe("the second look in the worker", () => {
  it("Margaret's book club: the reading's request, then one look at the meeting, both kept; a covered sentence is never asked again", async () => {
    const { backend, model, receive, read } = await setup();
    model.answer = (req) => (isLook(req) ? reply([EVENT]) : reply([HOST]));
    const { thread } = await receive(backend);
    await read(backend);
    expect(model.requests.map(isLook)).toEqual([false, true]);
    // the same system prompt, the mail already read as context, the sentence asked about
    const [plain, again] = model.requests.map((r) => promptText(r.messages[0]!.content));
    expect(again!.startsWith(plain!)).toBe(true);
    expect(again).toContain(`<look_again>\n- ${MEETING}\n</look_again>`);
    expect(promptText(model.requests[1]!.system)).toBe(promptText(model.requests[0]!.system));
    expect((await backend.store.dated.ofThread(thread)).map((r) => [r.kind, r.dueDay])).toEqual([["respond", "2026-11-16"], ["event", "2026-11-17"]]);
    // the meeting quoted the first time: one request
    model.requests.length = 0;
    model.answer = () => reply([HOST, EVENT]);
    await receive(backend, { providerThreadId: "again", subject: "Book club, again" });
    await read(backend);
    expect(model.requests.map(isLook)).toEqual([false]);
  });

  it("Sam's registration: 'nothing asked' only once the look is answered; plan 362: a look the provider couldn't answer writes nothing, keeps the mark, and the message is read again whole when it's back", async () => {
    const { backend, model, receive, read, raw, clock } = await setup();
    const asked = (id: number) => raw(backend).all<{ message_id: number }>("SELECT message_id FROM dated_nothing_asked WHERE message_id = ?", id).length;
    model.answer = () => reply();
    const answered = await receive(backend, { from: registrar, to: [me], cc: [], subject: "Spring 2027 registration is open", bodyText: REGISTRATION, providerThreadId: "reg" });
    await read(backend);
    expect(model.requests.map(isLook)).toEqual([false, true]);
    expect(asked(answered.id)).toBe(1);
    model.requests.length = 0;
    model.answer = (req) => (isLook(req) ? Promise.reject(new AiError("Service Unavailable", "unavailable")) : reply());
    const failed = await receive(backend, { from: registrar, to: [me], cc: [], subject: "Spring 2027 registration is open", bodyText: REGISTRATION, providerThreadId: "reg2" });
    backend.dated.wake();
    await expect.poll(() => backend.dated.retrying).not.toBeNull();
    expect(model.requests.map(isLook)).toEqual([false, true]);
    // nothing of the reading was written: the mark stays, unclaimed, and nothing says "nothing asked"
    expect(await backend.store.dated.marks.count()).toBe(1);
    expect(asked(failed.id)).toBe(0);
    expect(await backend.store.dated.ofThread(failed.thread)).toEqual([]);
    // the provider back, the message's own wait over: read again whole, its look asked again, and only now "nothing asked"
    model.answer = () => reply();
    clock.now += 61_000;
    backend.dated.wake({ network: true });
    await expect.poll(() => backend.store.dated.marks.count()).toBe(0);
    expect(model.requests.map(isLook)).toEqual([false, true, false, true]);
    expect(asked(failed.id)).toBe(1);
  });

  it("plan 362 (Codex code review 6): a look that keeps failing backs off, though the reading before it answers each time", async () => {
    const { backend, model, receive, clock } = await setup();
    model.answer = (req) => (isLook(req) ? Promise.reject(new AiError("Service Unavailable", "unavailable")) : reply());
    await receive(backend, { from: registrar, to: [me], cc: [], subject: "Spring 2027 registration is open", bodyText: REGISTRATION, providerThreadId: "reg" });
    backend.dated.wake();
    await expect.poll(() => model.requests.filter(isLook).length).toBe(1);
    await expect.poll(() => backend.dated.retrying).not.toBeNull();
    clock.now += 61_000;
    backend.dated.wake();
    await expect.poll(() => model.requests.filter(isLook).length).toBe(2);
    // the second failure waits two minutes: a minute on, nothing is asked
    clock.now += 61_000;
    backend.dated.wake();
    await new Promise((r) => setTimeout(r, 50));
    expect(model.requests.filter(isLook)).toHaveLength(2);
    expect(await backend.store.dated.marks.count()).toBe(1);
  });

  it("iteration 5's code review: a list's post the reader isn't named on is read once, never looked at again; the registrar's list mail to them still is", async () => {
    const { backend, model, receive, read } = await setup();
    model.answer = () => reply();
    await receive(backend, { cc: [], listId: "pageturners.lists.people.test" });
    await read(backend);
    expect(model.requests.map(isLook)).toEqual([false]);
    model.requests.length = 0;
    await receive(backend, { from: registrar, to: [me], cc: [], subject: "Spring 2027 registration is open", bodyText: REGISTRATION, providerThreadId: "reg", listId: "students.lists.uni.test" });
    await read(backend);
    expect(model.requests.map(isLook)).toEqual([false, true]);
  });

  it("one claim across a restart: a look cut off by a stop is never asked again, and the reading is still written", async () => {
    const { backend, model, receive, open, stop } = await setup();
    model.gate = new Promise(() => {});
    model.answer = (req) => (isLook(req) ? reply([EVENT]) : reply([HOST]));
    const { thread } = await receive(backend);
    backend.dated.wake();
    await expect.poll(() => model.requests.filter(isLook).length).toBe(1);
    await stop();
    model.requests.length = 0;
    model.gate = null;
    const again = await open();
    // what a start does with what a quit left marked
    await again.backend.dated.start();
    await expect.poll(() => again.backend.store.dated.marks.count()).toBe(0);
    expect(model.requests.map(isLook)).toEqual([false]);
    expect((await again.backend.store.dated.ofThread(thread)).map((r) => r.kind)).toEqual(["respond"]);
  });

  it("Spam or a mute between the reading and its look: nothing more leaves, and nothing is written", async () => {
    for (const between of ["spam", "mute"] as const) {
      const { backend, model, receive, raw } = await setup();
      let release!: () => void;
      const first = new Promise<void>((r) => (release = r));
      model.answer = async (req) => {
        if (!isLook(req)) await first;
        return isLook(req) ? reply([EVENT]) : reply([HOST]);
      };
      const { thread } = await receive(backend);
      backend.dated.wake();
      await expect.poll(() => model.requests.length).toBe(1);
      if (between === "spam") raw(backend).run("UPDATE messages SET is_spam = 1 WHERE thread_id = ?", thread);
      else await backend.store.dated.mutes.add({ on: "sender", key: dolores.email, name: "", at: 0 });
      release();
      await expect.poll(() => backend.store.dated.marks.count()).toBe(0);
      expect(model.requests.map(isLook)).toEqual([false]);
      expect(await backend.store.dated.ofThread(thread)).toEqual([]);
    }
  });
});
