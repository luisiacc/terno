import { describe, expect, it } from "vitest";
import { namesDay, replyPlace, shownElsewhere } from "./summary-rows";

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
  });
  it("a near day by its word, a day within six by its weekday, a far one never by its weekday", () => {
    expect(namesDay("Due today · Pay the bill", "2026-12-15", now)).toBe(true);
    expect(namesDay("Due tomorrow · Pay the bill", "2026-12-16", now)).toBe(true);
    expect(namesDay("Thursday 3:00 PM · Invited: Discovery Meeting", "2026-12-17", now)).toBe(true);
    expect(namesDay("Send it by Friday", "2026-12-18", now)).toBe(true);
    expect(namesDay("Send it by Friday", "2027-01-08", now)).toBe(false);
    expect(namesDay("Send it by Friday", "2026-12-17", now)).toBe(false);
  });
});

describe("plan 476: a date row the screen already shows is hidden", () => {
  const invite = { kind: "date" as const, due: "2026-12-17", text: "Discovery meeting with Tristin Spruill, Thursday 17 December, 3–3:30pm CST" };
  const line = { text: "Invited: Luisiacc LLC | Reddit Discovery Meeting", shown: "Thursday 3:00 PM · Invited: Luisiacc LLC | Reddit Discovery Meeting" };

  it("the owner's invitation: the line above shows Thursday and the same meeting", () => {
    expect(shownElsewhere(invite, [line], ["Tristin asked about your goals."], now)).toBe(true);
  });
  it("by the card's own text when it names the day and the row adds nothing but names and numbers it has", () => {
    expect(shownElsewhere(invite, [], ["Tristin invited you to a 30-minute discovery meeting on Thursday 17 December at 3pm CST."], now)).toBe(true);
  });
  it("two things on one day both stay: one shared word isn't the same thing (critique 1)", () => {
    const board = { kind: "date" as const, due: "2026-12-17", text: "Board meeting at the office" };
    expect(shownElsewhere(board, [{ text: "Dentist meeting", shown: "Thursday · Dentist meeting" }], [""], now)).toBe(false);
    // the same person on both isn't the same thing either
    const call = { kind: "date" as const, due: "2026-12-17", text: "Call with Tristin about pricing" };
    expect(shownElsewhere(call, [{ text: "Lunch with Tristin", shown: "Thursday · Lunch with Tristin" }], [""], now)).toBe(false);
  });
  it("the day's own words never make two things one (critique 2)", () => {
    const delivery = { kind: "date" as const, due: "2026-12-17", text: "Entrega el jueves 17 de diciembre" };
    expect(shownElsewhere(delivery, [{ text: "Consulta el jueves 17 de diciembre", shown: "jueves · Consulta el jueves 17 de diciembre" }], [""], now)).toBe(false);
  });
  it("a row that says more than the text stays: a place, a time (critique 3)", () => {
    const signing = { kind: "date" as const, due: "2027-03-19", text: "Lease signing at the notary, Thursday 19 March at 10" };
    expect(shownElsewhere(signing, [], ["The signing moved to 19 March."], now)).toBe(false);
    expect(shownElsewhere(signing, [], ["The lease signing at the notary moved to 19 March."], now)).toBe(false);
    expect(shownElsewhere(signing, [], ["The lease signing at the notary moved to 19 March at 10."], now)).toBe(true);
  });
  it("a line that doesn't show the day hides nothing; a to-do or a row without a day is never a date row", () => {
    expect(shownElsewhere(invite, [{ ...line, shown: line.text }], [""], now)).toBe(false);
    expect(shownElsewhere({ ...invite, kind: "action" }, [line], [""], now)).toBe(false);
    expect(shownElsewhere({ ...invite, due: undefined }, [line], [""], now)).toBe(false);
  });
  it("with a since, every text the card can show must say it, so both views keep the same rows (critique 10)", () => {
    const whole = "Tristin invited you to a 30-minute discovery meeting on Thursday 17 December at 3pm CST.";
    expect(shownElsewhere(invite, [], [whole, "Tristin added the agenda."], now)).toBe(false);
    expect(shownElsewhere(invite, [], [whole, whole], now)).toBe(true);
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
