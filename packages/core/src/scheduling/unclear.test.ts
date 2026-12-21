import { describe, expect, it } from "vitest";
import { readConversation, type ScheduledMessage } from "./conversation";
import { settle, type SchedulingReading } from "./reading";
import { unclear } from "./unclear";

/** Plan 514: when the rules can't be taken at their word, and how a model's reading takes their place. */

const zone = "America/Mexico_City";
/** Thursday, October 22, 2026, 9:00 there */
const NINE = Date.UTC(2026, 9, 22, 15);
const HOUR = 3_600_000;
const at = (day: number, h: number, m = 0) => Date.UTC(2026, 9, day, h + 6, m);
const messages = (...texts: string[]): ScheduledMessage[] => texts.map((t, i) => { const [who, text] = t.split(": ", 2) as [string, string]; return { id: i + 1, from: `${who}@example.org`, mine: who === "me", others: 0, sentAt: NINE + i * HOUR, text }; });
const isUnclear = (m: ScheduledMessage[], events: { messageId: number; startMs: number; endMs: number }[] = []) => unclear(m, readConversation(m, { zone, events: events.map((e, i) => ({ ...e, id: i + 1, calendarId: 1, title: "", allDay: false, updatedMs: 0, plain: true })) }), { zone, events });

describe("an email the rules can't settle", () => {
  it("is one whose clocks they made nothing of", () => {
    expect(isUnclear(messages("ana: Hey! call time 6:30am sat at the quarry gate, wrap by 5"))).toBe(true);
    expect(isUnclear(messages("ana: Can we meet Thursday, October 29 at 3 PM?"))).toBe(false);
    expect(isUnclear(messages("ana: The deck is attached, thanks!"))).toBe(false);
  });

  it("is a later word that may change what's arranged, and a machine's mail that states a time", () => {
    const saved = [{ messageId: 1, startMs: at(29, 15), endMs: at(29, 16) }];
    expect(isUnclear(messages("ana: Can we meet Thursday, October 29 at 3 PM?", "ana: recce's off, sorry"), saved)).toBe(true);
    expect(isUnclear(messages("ana: Can we meet Thursday, October 29 at 3 PM?", "ana: thanks, see you then"), saved)).toBe(false);
    const auto = messages("billing: Payment is scheduled for auto-debit on Friday, October 30 at 9 AM.").map((m) => ({ ...m, automated: true }));
    expect(isUnclear(auto)).toBe(true);
  });

  it("is an answer the rules took nothing from to times still open (plan 515)", () => {
    const offer = "ana: Could you do Tuesday, October 27 at 8 PM or Wednesday, October 28 at 8 PM?";
    expect(isUnclear(messages(offer, "ana: go with the second one but make it half eight, traffic"))).toBe(true);
    expect(isUnclear(messages("ana: Can we meet Thursday, October 29 at 3 PM?", "ana: actually Friday's better for us"))).toBe(true);
    expect(isUnclear(messages(offer, "ana: the second one please"))).toBe(true);
    expect(isUnclear(messages(offer, "ana: I am out of the office with limited access to email").map((m, i) => (i === 1 ? { ...m, automated: true } : m)))).toBe(false);
    // read by the rules, the user's own, a copy, a machine's, or one already saved: theirs as now
    expect(isUnclear(messages(offer, "ana: Wednesday at 8 PM works, see you then"))).toBe(false);
    expect(isUnclear(messages(offer, "me: let me check and come back to you"))).toBe(false);
    expect(isUnclear(messages(offer, "ana: looping in Sam").map((m, i) => (i === 1 ? { ...m, copied: true } : m)))).toBe(false);
    expect(isUnclear(messages(offer, "ana: thanks, see you then"), [{ messageId: 1, startMs: at(27, 20), endMs: at(27, 21) }])).toBe(false);
    // a move of what's saved, still to answer: the event from before it asks all the same (Astra's review)
    const moving = messages("ana: Can we meet Thursday, October 29 at 3 PM?", "ana: Could we move it to Friday, October 30 at 10 AM or Saturday, October 31 at 10 AM?", "ana: the second one please");
    expect(isUnclear(moving, [{ messageId: 1, startMs: at(29, 15), endMs: at(29, 16) }])).toBe(true);
  });

  it("isn't one whose event was made or set from its newest message (plan 522)", () => {
    const saved = (messageId: number) => [{ messageId, startMs: at(30, 9), endMs: at(30, 10) }];
    const call = "ana: call time 6:30am sat at the quarry gate, wrap by 5";
    expect(isUnclear(messages(call), saved(1))).toBe(false);
    expect(isUnclear(messages(call, "me: works, see you there"), saved(1))).toBe(false);
    expect(isUnclear(messages("ana: Can we meet Thursday, October 29 at 3 PM?", call), saved(1))).toBe(true);
    expect(isUnclear(messages("ana: Can we meet Thursday, October 29 at 3 PM?", call), saved(2))).toBe(false);
  });

  it("isn't one that only takes back what it asked (Astra's review of plan 522)", () => {
    const saved = [{ messageId: 1, startMs: at(29, 15), endMs: at(29, 16) }];
    for (const off of ["Scratch 10am! Keep Thursday.", "Scratch Friday."])
      expect(isUnclear(messages("ana: Can we meet Thursday, October 29 at 3 PM?", "ana: Can we move it to Friday Oct 30 at 10am?", `ana: ${off}`), saved)).toBe(false);
  });

  it("is never a list's", () => {
    expect(isUnclear(messages("news: call time 6:30am sat, wrap by 5").map((m) => ({ ...m, list: true })))).toBe(false);
  });
});

describe("a model's reading, in the place of the rules'", () => {
  const reading = (over: Partial<SchedulingReading> = {}): SchedulingReading => ({ about: "changed", messageId: 2, times: [{ startMs: at(30, 10), endMs: null, window: false, zone: null }], eventId: 5, answered: false, sure: true, words: "can we push it to fri 10", place: null, title: null, ...over });
  const o = { zone, mine: () => false, written: () => "ok so can we push it to fri 10?", sentAt: () => NINE, events: [{ id: 5, startMs: at(29, 15), allDay: false }] };

  it("says a change of the event it names, from that event's time now", () => {
    expect(settle(null, reading(), o)).toEqual({ said: { kind: "moved", messageId: 2, options: reading().times, from: { startMs: at(29, 15), allDay: false }, answered: false }, doubt: null });
  });

  it("is checked by the user when it can't say which event, the words are only quoted, or the rules read another time (Astra's critique)", () => {
    expect(settle(null, reading({ eventId: null }), o).doubt).toBe("can we push it to fri 10");
    expect(settle(null, reading(), { ...o, written: () => "ok" }).doubt).not.toBeNull();
    expect(settle({ kind: "moved", messageId: 2, options: [{ startMs: at(30, 11), endMs: null, window: false, zone: null }], from: null, answered: false }, reading(), o).doubt).not.toBeNull();
    // a day before the event it moves, in words that don't say which week, is checked (plan 515's eval)
    const sooner = reading({ times: [{ startMs: at(23, 9), endMs: null, window: false, zone: null }], words: "can we do it at 9ish" });
    expect(settle(null, sooner, { ...o, written: () => "end of the week suits, can we do it at 9ish?" }).doubt).toBe("can we do it at 9ish");
    expect(settle(null, sooner, { ...o, written: () => "can we do it at 9ish?", sentAt: () => at(27, 9) }).doubt).toBeNull();
  });

  it("the week is the event's to say, whichever one the model read (plan 522)", () => {
    const said = (written: string, day: number, over: Partial<SchedulingReading> = {}) => {
      const r = settle(null, reading({ times: [{ startMs: at(day, 9), endMs: at(day, 10), window: false, zone: null }], words: written.slice(0, 20), ...over }), { ...o, written: () => written });
      return [r.said?.kind === "moved" ? r.said.options.map((p) => [p.startMs, p.endMs]) : null, r.doubt];
    };
    const [f23, f30] = [[at(23, 9), at(23, 10)], [at(30, 9), at(30, 10)]];
    for (const day of [23, 30]) {
      expect(said("can we push it to fri 9ish? for an hr", day)).toEqual([[f30], null]);
      // the way is said before the words it quotes (Astra's critique)
      expect(said("we need to postpone the recce, sorry! fri 9ish for an hr?", day, { words: "fri 9ish for an hr" })).toEqual([[f30], null]);
      expect(said("could it be fri 9ish for an hr?", day)).toEqual([[f23, f30], null]);
    }
    // a weekday that's something else's, beside a day it does name (Astra's review)
    const other = "We had to push the Friday deadline. Can we do tomorrow at 9am instead?";
    expect(said(other, 23, { words: "Can we do tomorrow at 9am instead" })).toEqual([[f23], "Can we do tomorrow at 9am instead"]);
    // a date is the model's to read
    expect(said("can we push it to fri 23rd 9ish?", 23)[0]).toEqual([f23]);
    expect(said("can we push it to fri 30 oct 9ish?", 30)[0]).toEqual([f30]);
    expect(said("can we do next friday 9ish?", 30)[0]).toEqual([f30]);
  });

  it("a cancellation it isn't sure of removes nothing: the event may have changed", () => {
    expect(settle(null, reading({ about: "cancelled", times: [], sure: false }), o).said).toEqual({ kind: "unsure", messageId: 2 });
    expect(settle(null, reading({ about: "cancelled", times: [] }), o).said).toMatchObject({ kind: "cancelled", at: { startMs: at(29, 15) } });
  });

  it("a cancellation in the words the rules read a new time in calls nothing off (Astra's review)", () => {
    // "cancel Thursday's call, move it to Friday at 10"
    const friday = { kind: "moved" as const, messageId: 2, options: [{ startMs: at(30, 10), endMs: null, window: false, zone: null }], from: null, answered: false };
    expect(settle(friday, reading({ about: "cancelled", times: [] }), o).said).toEqual({ kind: "unsure", messageId: 2 });
    // a time the rules read in an earlier message doesn't stand in its way
    expect(settle({ ...friday, messageId: 1 }, reading({ about: "cancelled", times: [] }), o).said).toMatchObject({ kind: "cancelled" });
  });
});
