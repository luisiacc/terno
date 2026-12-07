// @vitest-environment jsdom
import type { FollowupRow } from "@terno/core";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
vi.mock("~/rpc/connection", () => ({ client: { call: vi.fn(), on: () => () => {}, connectionVersion: 1 } }));
vi.mock("~/lib/open-dwell", () => ({ onExplicitOpen: () => {}, noteExplicitOpen: () => {}, dwellOn: { shown: () => true } }));

const { followupLine, followupWhen, withoutPerson } = await import("./followups");
const { setLocale } = await import("@terno/i18n");
const en = (await import("@terno/i18n/locales/en")).default;
const es = (await import("@terno/i18n/locales/es")).default;

/** Plan 161: what the thread's line says, at a fixed instant: Thursday 22 October 2026, 4:00 PM local. */
const NOW = new Date(2026, 9, 22, 16, 0).getTime();
const MIN = 60_000, DAY = 86_400_000;
const row = (o: Partial<FollowupRow> = {}): FollowupRow => ({ id: 1, threadId: 7, messageId: 3, kind: "awaiting", state: "open", personName: "Arjun Ramírez", personEmail: "arjun@x.test", text: "", quote: null, sentAt: NOW - 2 * MIN, dueAt: new Date(2026, 9, 27, 9, 0).getTime(), ...o }) as FollowupRow;

afterEach(() => setLocale("en", en as never));

describe("the follow-up's line (plan 161)", () => {
  it("minutes after sending it's 'yet', never 'in 1 day'; whole days after that", () => {
    expect(followupLine(row(), NOW)).toBe("Waiting for Arjun Ramírez’s reply");
    expect(followupLine(row({ sentAt: NOW - DAY + MIN }), NOW)).toBe("Waiting for Arjun Ramírez’s reply");
    expect(followupLine(row({ sentAt: NOW - DAY }), NOW)).toBe("Arjun Ramírez hasn’t replied in 1 day");
    expect(followupLine(row({ sentAt: NOW - 5 * DAY - 3 * 3_600_000 }), NOW)).toBe("Arjun Ramírez hasn’t replied in 5 days");
  });

  it("under the fact, when it comes back, with its date and why; a due one says it's due (pass 3)", () => {
    // the fact is the title now ("hasn't replied yet"): this line says what happens, and on what condition
    expect(followupWhen(row(), NOW)).toBe("Comes back to your Inbox Tue, Oct 27, 9:00 AM if there’s no reply");
    expect(followupWhen(row({ dueAt: new Date(2026, 9, 23, 9, 0).getTime() }), NOW)).toBe("Comes back to your Inbox Tomorrow 9:00 AM if there’s no reply");
    expect(followupWhen(row({ state: "due", dueAt: NOW - MIN }), NOW)).toMatch(/^Due Today /);
  });

  it("the fourth panel round (revision 10): a promise of yours says its day as Today does, never a time; one with no day, nothing", () => {
    const promise = (o: Partial<FollowupRow>) => row({ kind: "promise", text: "send the contract", dated: true, ...o });
    expect(followupWhen(promise({}), NOW)).toBe("Due Tuesday");
    expect(followupWhen(promise({ dueAt: new Date(2026, 9, 22, 17, 0).getTime() }), NOW)).toBe("Due today");
    expect(followupWhen(promise({ dueAt: new Date(2026, 9, 23, 9, 0).getTime() }), NOW)).toBe("Due tomorrow");
    // its day over: Missed's words, by the day (due earlier today is still today's)
    expect(followupWhen(promise({ state: "due", dueAt: new Date(2026, 9, 22, 9, 0).getTime() }), NOW)).toBe("Due today");
    expect(followupWhen(promise({ state: "due", dueAt: new Date(2026, 9, 21, 9, 0).getTime() }), NOW)).toBe("Was due yesterday");
    expect(followupWhen(promise({ dated: false }), NOW)).toBeNull();
    expect(followupWhen(promise({ dated: false, state: "due", dueAt: NOW - DAY }), NOW)).toBeNull();
  });

  it("in Spanish too", () => {
    setLocale("es", es as never);
    expect(followupLine(row(), NOW)).toBe("Esperando la respuesta de Arjun Ramírez");
    expect(followupWhen(row(), NOW)).toMatch(/^Vuelve a tu Entrada mar, 27 oct, 09:00 si no hay respuesta$/);
    expect(followupWhen(row({ kind: "promise", dated: true }), NOW)).toBe("Vence el martes");
  });
});

/** Plan 210 (iteration 3): Jess's promise, as the reader's line and the lists say it. */
const jess = (o: Partial<FollowupRow>) => row({ kind: "promise", personName: "Jess Okafor", personEmail: "jess@board.test", dated: true, ...o });
const script = jess({ text: "send Jess the script" });

describe("a promise never names its person twice (plan 210, iteration 3)", () => {
  it("the person goes from the words when they stand without them", () => {
    expect(withoutPerson("send Jess the script", ["Jess Okafor", "Jess"])).toBe("send the script");
    expect(withoutPerson("send the script to Jess Okafor", ["Jess Okafor", "Jess"])).toBe("send the script");
    expect(withoutPerson("share the deck with Jess", ["Jess Okafor", "Jess"])).toBe("share the deck");
    expect(withoutPerson("enviar a Valeria Ochoa el guion", ["Valeria Ochoa", "Valeria"])).toBe("enviar el guion");
    expect(withoutPerson("send the contract", ["Tom Reed", "Tom"])).toBe("send the contract");
  });

  it("where they can't, the words keep the name and the line doesn't add it", () => {
    expect(withoutPerson("email Jess", ["Jess Okafor", "Jess"])).toBeNull();
    expect(withoutPerson("review Jess's deck", ["Jess Okafor", "Jess"])).toBeNull();
    expect(withoutPerson("enviar a Valeria Ochoa", ["Valeria Ochoa", "Valeria"])).toBeNull();
    // a name inside another word is no mention
    expect(withoutPerson("send the Jessup file", ["Jess"])).toBe("send the Jessup file");
  });

  it("the reader's line, the lists' line, in English and Spanish", () => {
    expect(followupLine(script, NOW, { short: true })).toBe("You told Jess you’d send the script");
    expect(followupLine(script, NOW)).toBe("You told Jess Okafor you’d send the script");
    expect(followupLine(jess({ text: "email Jess" }), NOW, { short: true })).toBe("You said you’d email Jess");
    setLocale("es", es as never);
    const valeria = jess({ personName: "Valeria Ochoa", text: "enviar a Valeria Ochoa" });
    expect(followupLine(valeria, NOW, { short: true })).toBe("Dijiste que ibas a enviar a Valeria Ochoa");
    expect(followupLine(jess({ personName: "Valeria Ochoa", text: "enviar el guion a Valeria" }), NOW, { short: true })).toBe("Le dijiste a Valeria que ibas a enviar el guion");
  });
});

describe("a promise of theirs (plan 280)", () => {
  const owed = (o: Partial<FollowupRow> = {}) => row({ kind: "theirs", text: "send you the contract", personName: "Alex Reed", personEmail: "alex@acme.test", personKey: "alex@acme.test", dated: true, dueDay: "2026-10-27", firm: true, sentAt: NOW - DAY, ...o });

  it("says who promised what, with no pronoun guessed; a tentative one, what they hope (the QA panel: 'hoped' read as given up)", () => {
    expect(followupLine(owed(), NOW)).toBe("Alex Reed promised to send you the contract");
    expect(followupLine(owed(), NOW, { short: true })).toBe("Alex promised to send you the contract");
    expect(followupLine(owed({ firm: false }), NOW)).toBe("Alex Reed hopes to send you the contract");
    setLocale("es", es as never);
    expect(followupLine(owed({ text: "enviarte el contrato" }), NOW)).toBe("Alex Reed prometió enviarte el contrato");
  });

  it("the second QA round: in a list, under the debtor's name, the thing alone", () => {
    expect(followupLine(owed(), NOW, { bare: true })).toBe("Promised to send you the contract");
    expect(followupLine(owed({ firm: false }), NOW, { bare: true })).toBe("Hopes to send you the contract");
    setLocale("es", es as never);
    expect(followupLine(owed({ text: "enviarte el contrato", firm: false }), NOW, { bare: true })).toBe("Espera enviarte el contrato");
  });

  it("its day is the day promised, never the moment it's late; undated, when it was promised (the second QA round: a late one says why)", () => {
    expect(followupWhen(owed(), NOW)).toBe("Due Tuesday");
    expect(followupWhen(owed({ dueDay: "2026-10-21", state: "due" }), NOW)).toBe("Was due yesterday");
    expect(followupWhen(owed({ dated: false, dueDay: null, sentAt: NOW - 9 * DAY }), NOW)).toMatch(/^Promised \w{3} \d{1,2}, no day given$/);
    setLocale("es", es as never);
    expect(followupWhen(owed({ dated: false, dueDay: null, sentAt: NOW - 9 * DAY }), NOW)).toMatch(/^Prometido el \d{1,2} \w+, sin fecha$/);
  });

  it("a tentative one says no day: its soft words read as a weekday no one said (the second QA round)", () => {
    expect(followupWhen(owed({ firm: false }), NOW)).toBeNull();
    expect(followupWhen(owed({ firm: false, dueDay: "2026-10-21" }), NOW)).toBeNull();
  });

  it("late for certain, what's red and counted: dated, firm, due, and no notice saying it may have come", async () => {
    const { owedLate } = await import("./followups");
    expect(owedLate(owed({ state: "due" }))).toBe(true);
    expect(owedLate(owed({ state: "open" }))).toBe(false);
    expect(owedLate(owed({ state: "due", firm: false }))).toBe(false);
    expect(owedLate(owed({ state: "due", dated: false, dueDay: null }))).toBe(false);
    expect(owedLate(owed({ state: "due", arrivedHint: 9 }))).toBe(false);
    expect(owedLate(row({ state: "due" }))).toBe(false);
  });

  it("may have arrived: the debtor wrote since, or a notice named them; never their own promise's message", async () => {
    const { mayHaveArrived } = await import("./followups");
    const m = (id: number, email: string, date: number) => ({ id, date, from: { name: "", email } });
    expect(mayHaveArrived(owed(), [m(3, "alex@acme.test", NOW - DAY)])).toBeNull();
    expect(mayHaveArrived(owed(), [m(3, "alex@acme.test", NOW - DAY), m(4, "bea@acme.test", NOW)])).toBeNull();
    expect(mayHaveArrived(owed({ dueDay: "2026-10-20" }), [m(4, "Alex+work@ACME.test", NOW)])).toBe("wrote");
    // the second QA round: for one with a day, only mail from that day counts (Marcus's "I'll keep you posted" before it)
    expect(mayHaveArrived(owed(), [m(4, "alex@acme.test", NOW)])).toBeNull();
    expect(mayHaveArrived(owed({ dated: false, dueDay: null }), [m(4, "alex@acme.test", NOW)])).toBe("wrote");
    expect(mayHaveArrived(owed({ arrivedHint: 99 }), [])).toBe("notice");
    expect(mayHaveArrived(row(), [m(4, "arjun@x.test", NOW)])).toBeNull();
    // the Fable review: the mail that moved its day isn't news about it; one after it is
    expect(mayHaveArrived(owed({ dueDay: "2026-10-20", movedAt: NOW }), [m(4, "alex@acme.test", NOW)])).toBeNull();
    expect(mayHaveArrived(owed({ dueDay: "2026-10-20", movedAt: NOW }), [m(4, "alex@acme.test", NOW), m(5, "alex@acme.test", NOW + 1)])).toBe("wrote");
  });
});
