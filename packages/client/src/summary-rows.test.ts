/** Plan 476's row-day words, shared by both clients since plan 478. */
import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import { describe, expect, it } from "vitest";
import { dueDate, dueWords, namesDay, newFirst, overdue, summaryLines } from "./summary-rows";

setLocale("en", en);

describe("plan 476: a text names a day only as a date", () => {
  // Tuesday 15 December 2026, 9:00
  const now = new Date(2026, 11, 15, 9).getTime();
  it("its number beside its month, in either order and language, or an ordinal", () => {
    expect(namesDay("Discovery meeting, Thursday 17 December, 3–3:30pm CST", "2026-12-17", now)).toBe(true);
    expect(namesDay("Firma el 17 de diciembre", "2026-12-17", now)).toBe(true);
    expect(namesDay("Hearing on Dec 17", "2026-12-17", now)).toBe(true);
    expect(namesDay("Hearing on December 17th", "2026-12-17", now)).toBe(true);
    expect(namesDay("Entrega 17 dic.", "2026-12-17", now)).toBe(true);
  });
  it("never a number elsewhere (Codex's critique 4)", () => {
    expect(namesDay("Pay the $17 December invoice", "2026-12-17", now)).toBe(false);
    expect(namesDay("Pay $17", "2026-12-17", now)).toBe(false);
    expect(namesDay("Between December 3 and January 17", "2026-12-17", now)).toBe(false);
    expect(namesDay("Hearing on 17 November", "2026-12-17", now)).toBe(false);
    // the time after a date isn't another day of that month
    expect(namesDay("Meeting, Thursday 17 December, 3–3:30pm", "2026-12-03", now)).toBe(false);
  });
  it("a near day by its word, a day ahead within six by its weekday, never a far or a past one by it", () => {
    expect(namesDay("Due today · Pay the bill", "2026-12-15", now)).toBe(true);
    expect(namesDay("Due tomorrow · Pay the bill", "2026-12-16", now)).toBe(true);
    expect(namesDay("Vence mañana · Pagar", "2026-12-16", now)).toBe(true);
    expect(namesDay("Thursday 3:00 PM · Invited: Discovery Meeting", "2026-12-17", now)).toBe(true);
    expect(namesDay("Send it by Friday", "2026-12-18", now)).toBe(true);
    expect(namesDay("Send it by Friday", "2027-01-08", now)).toBe(false);
    expect(namesDay("Send it by Friday", "2026-12-17", now)).toBe(false);
    // code review 1: last Thursday's weekday isn't this one's
    expect(namesDay("Was due Thursday · Credit card payment", "2026-12-10", now)).toBe(false);
  });
  it("another date given instead isn't this day (code review 1); the morning isn't tomorrow (code review 6)", () => {
    expect(namesDay("Board meeting on Thursday 24 December", "2026-12-17", now)).toBe(false);
    expect(namesDay("Vence esta mañana · Entrega de informe", "2026-12-16", now)).toBe(false);
    expect(namesDay("Enviar el informe por la mañana", "2026-12-16", now)).toBe(false);
  });
});

describe("plan 279's panel, round 2; plan 476: a row shows its day in the reader's line's words", () => {
  // Wednesday 25 November 2026
  const now = new Date(2026, 10, 25, 9).getTime();
  it("by its weekday within six days, its date further, today and tomorrow by name; a date's day alone", () => {
    expect(dueWords({ kind: "action", due: "2026-11-27", text: "Send the appendix" }, now)).toBe("by Friday");
    expect(dueWords({ kind: "action", due: "2026-11-25", text: "Send the appendix" }, now)).toBe("by today");
    expect(dueWords({ kind: "question", due: "2026-11-26", text: "Can you come?" }, now)).toBe("by tomorrow");
    expect(dueWords({ kind: "action", due: "2026-12-09", text: "Send the appendix" }, now)).toMatch(/^by Dec 9$/);
    expect(dueWords({ kind: "date", due: "2026-12-01", text: "Hearing" }, now)).toBe("Tuesday");
    expect(dueWords({ kind: "date", due: "2026-12-10", text: "Hearing" }, now)).toMatch(/^Dec 10$/);
    expect(dueWords({ kind: "action", text: "Send it" }, now)).toBeNull();
  });
  it("nothing when its words name the day as a date; a bare number isn't one (Pay $17)", () => {
    expect(dueWords({ kind: "action", due: "2026-11-27", text: "Send it by Friday 27 November" }, now)).toBeNull();
    expect(dueWords({ kind: "date", due: "2026-12-17", text: "Discovery meeting, Thursday 17 December, 3–3:30pm CST" }, now)).toBeNull();
    expect(dueWords({ kind: "action", due: "2026-12-17", text: "Pay $17" }, now)).toMatch(/^by Dec 17$/);
    // "por la mañana" is the morning, not tomorrow (code review 6)
    expect(dueWords({ kind: "action", due: "2026-11-26", text: "Enviar el informe por la mañana" }, now)).toBe("by tomorrow");
  });
  it("a to-do past its day says so, with the day or alone when its words give the day (Codex's critique 5)", () => {
    expect(dueWords({ kind: "action", due: "2026-11-13", text: "Send the final P&L" }, now)).toMatch(/^overdue, Nov 13$/);
    expect(dueWords({ kind: "action", due: "2026-11-24", text: "Send the final P&L" }, now)).toBe("overdue, yesterday");
    expect(dueWords({ kind: "action", due: "2026-11-13", text: "Send the P&L by 13 November" }, now)).toBe("overdue");
    expect(overdue("2026-11-24", now)).toBe(true);
    // a question's day passing doesn't make it overdue; a past day goes by its date, never a weekday that reads as the
    // next one (code review 8: last Friday as "by Friday")
    expect(dueWords({ kind: "question", due: "2026-11-13", text: "Can you?" }, now)).toMatch(/^by Nov 13$/);
    expect(dueWords({ kind: "question", due: "2026-11-20", text: "Can you?" }, now)).toMatch(/^by Nov 20$/);
    expect(dueWords({ kind: "date", due: "2026-11-20", text: "Hearing" }, now)).toMatch(/^Nov 20$/);
  });
});

describe("plan 279: with a since, rows from where it starts come first", () => {
  it("each group keeps its order; no since, or one not drawn, keeps them as they were", () => {
    const messages = [{ id: 1 }, { id: 2 }, { id: 3 }];
    const items = [{ messageId: 1, n: "a" }, { messageId: 3, n: "b" }, { messageId: 2, n: "c" }, { messageId: 1, n: "d" }];
    expect(newFirst(items, messages, 2).map((i) => i.n)).toEqual(["b", "c", "a", "d"]);
    expect(newFirst(items, messages, null).map((i) => i.n)).toEqual(["a", "b", "c", "d"]);
    expect(newFirst(items, messages, 99).map((i) => i.n)).toEqual(["a", "b", "c", "d"]);
  });
});

describe("plan 478: what leaves the card, and a digest's lines", () => {
  const now = new Date(2026, 11, 15, 9).getTime();
  it("Copy's day is a date that stays true, none when the words name it (Codex's critique 3)", () => {
    expect(dueDate({ due: "2026-12-17", text: "Bring the Q4 deck" }, now)).toMatch(/^Dec 17$/);
    expect(dueDate({ due: "2026-12-17", text: "Send the screenshots before Dec 17" }, now)).toBeNull();
    expect(dueDate({ text: "Send it" }, now)).toBeNull();
    // a weekday the words give isn't a date: pasted next week it means another day (code review 9)
    expect(dueDate({ due: "2026-12-17", text: "Send it by Thursday" }, now)).toMatch(/^Dec 17$/);
  });
  it("two or more lines are a digest; one paragraph, or a break with nothing after it, stays one", () => {
    expect(summaryLines("The ferry adds a crossing.\nThe library reopens.\r\nThe market moves.")).toEqual(["The ferry adds a crossing.", "The library reopens.", "The market moves."]);
    expect(summaryLines("Ana moved the signing to Mar 19.")).toEqual(["Ana moved the signing to Mar 19."]);
    expect(summaryLines("Ana moved the signing.\n\n")).toEqual(["Ana moved the signing.\n\n".trim()]);
  });
});
