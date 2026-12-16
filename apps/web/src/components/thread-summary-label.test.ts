// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";

vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
const { dueWords, newFirst, offersReply, overdue } = await import("./thread-summary");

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

describe("plan 279's panel: Reply only where replying does it", () => {
  it("Reply on questions and on to-dos done by replying; never on a call, a payment or what you wait on", () => {
    expect(offersReply({ kind: "question" })).toBe(true);
    expect(offersReply({ kind: "action" })).toBe(true);
    expect(offersReply({ kind: "action", byReply: false })).toBe(false);
    expect(offersReply({ kind: "waiting" })).toBe(false);
    expect(offersReply({ kind: "date" })).toBe(false);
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
