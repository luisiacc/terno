import { describe, expect, it } from "vitest";
import { figuresOf, namesDay, replyPlace, shownElsewhere } from "./summary-rows";

// Tuesday 15 December 2026, 9:00
const now = new Date(2026, 11, 15, 9).getTime();

describe("plan 476: a text names a day only as a date", () => {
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

describe("plan 476: what a text says in figures beside its date", () => {
  it("times with their half of the day, a range by its start, amounts whole, other days and numbers as written", () => {
    expect(figuresOf("Discovery meeting, Thursday 17 December, 3–3:30pm CST", "2026-12-17")).toEqual(["t:3pm"]);
    expect(figuresOf("Thursday 3:00 PM · Invited", "2026-12-17")).toEqual(["t:3pm"]);
    expect(figuresOf("Board meeting at 3:00pm", "2026-12-17")).toEqual(["t:3pm"]);
    expect(figuresOf("Payment of $17 by 17 de diciembre", "2026-12-17")).toEqual(["a:$17"]);
    expect(figuresOf("Card payment of $100.50", "2026-12-17")).toEqual(["a:$100.50"]);
    expect(figuresOf("Visit on December 10 at 10", "2026-12-10")).toEqual(["t:10"]);
    expect(figuresOf("Board meeting in Room 2", "2026-12-17")).toEqual(["n:2"]);
    expect(figuresOf("Annual conference, Dec 17–18", "2026-12-17")).toEqual(["d:12-18"]);
    expect(figuresOf("Board meeting, 17th December at 3 PM", "2026-12-17")).toEqual(["t:3pm"]);
  });
});

describe("plan 476: a date row a line above already shows is hidden", () => {
  const invite = { kind: "date" as const, due: "2026-12-17", text: "Discovery meeting with Tristin Spruill, Thursday 17 December, 3–3:30pm CST" };
  const line = { text: "Invited: Luisiacc LLC | Reddit Discovery Meeting", shown: "Thursday 3:00 PM · Invited: Luisiacc LLC | Reddit Discovery Meeting", day: "2026-12-17" };
  const on = (text: string, shown: string, day = "2026-12-17") => ({ text, shown, day });

  it("the owner's invitation: the line shows Thursday, the same meeting and its start", () => {
    expect(shownElsewhere(invite, [line], now)).toBe(true);
  });
  it("two things on one day both stay: one shared word isn't the same thing (critique 1)", () => {
    expect(shownElsewhere({ kind: "date", due: "2026-12-17", text: "Board meeting at the office" }, [on("Dentist meeting", "Thursday · Dentist meeting")], now)).toBe(false);
    // the same person on both isn't the same thing either
    expect(shownElsewhere({ kind: "date", due: "2026-12-17", text: "Call with Tristin about pricing" }, [on("Lunch with Tristin", "Thursday · Lunch with Tristin")], now)).toBe(false);
    // a place is a name: "flight" alone doesn't make Madrid San Francisco (code review 5)
    expect(shownElsewhere({ kind: "date", due: "2026-12-17", text: "Flight to San Francisco" }, [on("Flight to Madrid", "Thursday · Flight to Madrid")], now)).toBe(false);
  });
  it("the day's own words never make two things one (critique 2)", () => {
    expect(shownElsewhere({ kind: "date", due: "2026-12-17", text: "Entrega el jueves 17 de diciembre" }, [on("Consulta el jueves 17 de diciembre", "jueves · Consulta el jueves 17 de diciembre")], now)).toBe(false);
  });
  it("the line's own words, not its \"Due\", carry the meaning (code review 7)", () => {
    expect(shownElsewhere({ kind: "date", due: "2026-12-18", text: "Tax return due" }, [on("Pay property tax", "Due Friday · Pay property tax", "2026-12-18")], now)).toBe(false);
  });
  it("a row with a time or an amount the line doesn't give stays (code review 2)", () => {
    expect(shownElsewhere({ kind: "date", due: "2026-12-17", text: "Board meeting at 2 PM" }, [on("Board meeting at the office", "Thursday 9:00 AM · Board meeting at the office")], now)).toBe(false);
    expect(shownElsewhere({ kind: "date", due: "2026-12-17", text: "Board meeting at 9" }, [on("Board meeting at the office", "Thursday 9:00 AM · Board meeting at the office")], now)).toBe(true);
    // re-check 1–4, 6–7: the half of the day, a room isn't an hour, an amount whole, a second day; and the same time or
    // date written another way still matches
    const board = on("Board meeting in Room 2", "Thursday 9:00 AM · Board meeting in Room 2");
    expect(shownElsewhere({ kind: "date", due: "2026-12-17", text: "Board meeting at 9 PM" }, [board], now)).toBe(false);
    expect(shownElsewhere({ kind: "date", due: "2026-12-17", text: "Board meeting at 2 PM" }, [board], now)).toBe(false);
    expect(shownElsewhere({ kind: "date", due: "2026-12-17", text: "Credit card payment of $100" }, [on("Credit card payment of $100.50", "Due Thursday · Credit card payment of $100.50")], now)).toBe(false);
    expect(shownElsewhere({ kind: "date", due: "2026-12-17", text: "Annual conference, Dec 17–18" }, [on("Annual conference", "Thursday · Annual conference")], now)).toBe(false);
    const three = on("Board meeting", "Thursday 3:00 PM · Board meeting");
    expect(shownElsewhere({ kind: "date", due: "2026-12-17", text: "Board meeting at 3:00pm" }, [three], now)).toBe(true);
    expect(shownElsewhere({ kind: "date", due: "2026-12-17", text: "Board meeting, 17th December at 3 PM" }, [three], now)).toBe(true);
  });
  it("a line of another day, last week's same weekday, or one that doesn't show the day hides nothing (code review 1)", () => {
    const pay = { kind: "date" as const, due: "2026-12-17", text: "Credit card payment" };
    expect(shownElsewhere(pay, [on("Credit card payment", "Was due Thursday · Credit card payment", "2026-12-10")], now)).toBe(false);
    expect(shownElsewhere(invite, [{ ...line, shown: line.text }], now)).toBe(false);
    expect(shownElsewhere({ ...invite, kind: "action" }, [line], now)).toBe(false);
    expect(shownElsewhere({ ...invite, due: undefined }, [line], now)).toBe(false);
  });
});

describe("plan 476: the card's one Reply", () => {
  it("on the row when one row is answered by replying, after the list when more are, nowhere when none", () => {
    expect(replyPlace(0)).toBeNull();
    expect(replyPlace(1)).toBe("row");
    expect(replyPlace(2)).toBe("list");
    expect(replyPlace(4)).toBe("list");
  });
});
