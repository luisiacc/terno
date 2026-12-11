/** Plan 388: People's own words, from what the page holds: a task without the person's name, and the brief opening their page. */
import type { FollowupRow, PersonItem, ThreadSummary, TodayWhy } from "@terno/core";
import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import es from "@terno/i18n/locales/es";
import { afterEach, describe, expect, it } from "vitest";
import { briefKind, oldestSince, personBrief, withoutName } from "./people-text";

afterEach(() => setLocale("en", en));

const thread = (id: number, subject: string) => ({ id, subject, fromName: "Priya Natarajan", fromEmail: "priya@example.com", snippet: "", lastDate: 1_000 }) as ThreadSummary;
const today = (why: TodayWhy, t = thread(1, "Homepage concepts")): PersonItem => ({ kind: "today", item: { id: `x:${Math.random()}`, thread: t, why } });
const asked = (t?: ThreadSummary, came = 500) => today({ kind: "dated", text: "Pick a concept", came, item: { id: 1, revision: 0, kind: "ask", dueDay: "2026-12-11", timed: false, dated: false } } as TodayWhy, t);
const todo = (t?: ThreadSummary) => today({ kind: "dated", text: "Pay the invoice", came: 400, item: { id: 2, revision: 0, kind: "pay", dueDay: "2026-12-11", timed: false, dated: false } } as TodayWhy, t);
const promised = (t?: ThreadSummary) => today({ kind: "promise", text: "Send the deck", sentAt: 300, promise: { id: 3, revision: 0, dated: false } } as TodayWhy, t);
const waiting = (t?: ThreadSummary) => today({ kind: "waiting", reply: { since: 200, message: 9, rev: 1 } } as TodayWhy, t);
const owed = (t = thread(5, "Contract")): PersonItem => ({ kind: "awaiting", row: { text: "", sentAt: 100 } as FollowupRow, thread: t });

describe("withoutName (en)", () => {
  it("the person's name, full or first, gives way to them or their; whole words only, any case", () => {
    expect(withoutName("Answer Priya about trying C", "Priya Natarajan")).toBe("Answer them about trying C");
    expect(withoutName("Send Priya Natarajan the brief", "Priya Natarajan")).toBe("Send them the brief");
    expect(withoutName("Review Priya’s draft and PRIYA's notes", "Priya Natarajan")).toBe("Review their draft and their notes");
    expect(withoutName("Buy a banana for Ana", "Ana")).toBe("Buy a banana for them");
    expect(withoutName("Call Anabel", "Ana")).toBe("Call Anabel");
  });

  it("names with accents and other scripts; a name leading the words is their subject and stays", () => {
    expect(withoutName("Confirmar con José el viernes", "José Pérez")).toBe("Confirmar con them el viernes");
    expect(withoutName("Reply to Zoë", "Zoë")).toBe("Reply to them");
    expect(withoutName("Priya will send the deck to Priya's team", "Priya")).toBe("Priya will send the deck to their team");
  });

  it("nothing to take out, an address for a name, or nothing left: the words as they were", () => {
    expect(withoutName("Pay the invoice", "Priya")).toBe("Pay the invoice");
    expect(withoutName("Answer priya@example.com", "priya@example.com")).toBe("Answer priya@example.com");
    expect(withoutName("Answer them", "")).toBe("Answer them");
    expect(withoutName("Priya's", "Priya")).toBe("Their");
  });

  it("Codex review: a name written surname first; never inside an address or another hyphenated name", () => {
    expect(withoutName("Send Ana the revised SOW", "García, Ana")).toBe("Send them the revised SOW");
    expect(withoutName("Thank Ana García for the notes", "García, Ana")).toBe("Thank them for the notes");
    expect(withoutName("Send Ana a note at ana@example.com", "Ana Ruiz")).toBe("Send them a note at ana@example.com");
    expect(withoutName("Copy luis.ana@example.com and Mary-Ana", "Ana")).toBe("Copy luis.ana@example.com and Mary-Ana");
    expect(withoutName("Call Ana.", "Ana")).toBe("Call them.");
  });

  it("regex characters in a name are only letters to match", () => {
    expect(withoutName("Thank J.R. for (it)", "J.R.")).toBe("Thank them for (it)");
    expect(withoutName("Thank JxRx for it", "J.R.")).toBe("Thank JxRx for it");
    expect(withoutName("Thank Ann-Marie today", "Ann-Marie Smith")).toBe("Thank them today");
  });
});

describe("withoutName (es)", () => {
  it("no word stands in: the name goes with a preposition before it, and the sentence is tidied", () => {
    setLocale("es", es);
    expect(withoutName("Responder a Priya sobre la opción C", "Priya Natarajan")).toBe("Responder sobre la opción C");
    expect(withoutName("Confirmar con José, el viernes", "José Pérez")).toBe("Confirmar, el viernes");
    expect(withoutName("Priya enviará el contrato", "Priya")).toBe("Priya enviará el contrato");
  });
});

describe("briefKind and personBrief", () => {
  it("each kind as People's line names it: a request from the person is asked, any other dated item to do", () => {
    expect([asked(), todo(), promised(), waiting(), owed()].map(briefKind)).toEqual(["asked", "todo", "promise", "waiting", "awaiting"]);
  });

  it("a sentence per kind in a fixed order, the conversation named when they're all in one", () => {
    const one = thread(1, "Homepage concepts");
    const other = thread(2, "Launch");
    expect(personBrief([todo(other), asked(one), asked(one), promised(other)], { name: "Priya Natarajan", email: "priya@example.com" })).toBe(
      "Priya asked you 2 things in Homepage concepts. You promised Priya something in Launch. Priya sent you something to do in Launch.",
    );
    expect(personBrief([asked(one), asked(other)], { name: "Priya Natarajan", email: "p@example.com" })).toBe("Priya asked you 2 things.");
    expect(personBrief([waiting(one)], { name: "Priya", email: "p@example.com" })).toBe("Priya is waiting on your reply in Homepage concepts.");
  });

  it("no name: the address's own part; nothing open, no brief", () => {
    expect(personBrief([owed()], { name: "", email: "billing@example.com" })).toBe("billing owes you a reply in Contract.");
    expect(personBrief([], { name: "Priya", email: "p@example.com" })).toBeNull();
  });

  it("in Spanish", () => {
    setLocale("es", es);
    expect(personBrief([promised(thread(2, "Lanzamiento"))], { name: "Priya", email: "p@example.com" })).toBe("Le prometiste algo a Priya en Lanzamiento.");
  });

  it("the oldest open item's start", () => {
    expect(oldestSince([asked(), owed(), promised()])).toBe(100);
    expect(oldestSince([])).toBeNull();
  });
});
