import { describe, expect, it } from "vitest";
import { conversationScheduling, type ConversationScheduling } from "./conversation";
import { withEvents } from "./view";

const zone = "America/New_York";
/** Monday, October 26, 2026, 9:00 */
const start = Date.UTC(2026, 9, 26, 13, 0);
const THU_3PM = Date.UTC(2026, 9, 29, 19, 0);
const FRI_10AM = Date.UTC(2026, 9, 30, 14, 0);

/** "ana: …" or "me: …", an hour apart; `others`: how many besides the user each went to */
function talk(lines: string[], others = 0): ConversationScheduling | null {
  return conversationScheduling(
    lines.map((l, i) => {
      const [, who, text] = /^(\w+): ([\s\S]+)$/.exec(l)!;
      return { id: i + 1, from: `${who}@example.org`, mine: who === "me", others, sentAt: start + i * 3_600_000, text: text! };
    }),
    { zone },
  );
}
const ask = "ana: Can we meet Thursday at 3 PM to review the designs?";

describe("what a conversation is arranging", () => {
  it("offers what someone asked, on their message", () => {
    expect(talk([ask])).toMatchObject({ kind: "proposed", messageId: 1, options: [{ startMs: THU_3PM }] });
    // a message that says nothing of it leaves the question where it was asked
    expect(talk([ask, "ana: Also, the deck is attached."])).toMatchObject({ kind: "proposed", messageId: 1 });
  });

  it("is agreed once either side takes the other's only time", () => {
    expect(talk([ask, "me: Works for me!"])).toMatchObject({ kind: "agreed", messageId: 2, option: { startMs: THU_3PM }, answered: true });
    expect(talk(["me: Does Thursday at 3 PM work?", "ana: Perfect, talk then"])).toMatchObject({ kind: "agreed", messageId: 2, option: { startMs: THU_3PM } });
    expect(talk(["me: ¿Te va bien el jueves a las 15:00?", "ana: Sí, perfecto"])).toMatchObject({ kind: "agreed", option: { startMs: THU_3PM } });
    // and a thanks after it moves nothing
    expect(talk([ask, "me: Works for me!", "ana: Thank you, have a good week."])).toMatchObject({ kind: "agreed", messageId: 2 });
  });

  it("takes the time an answer names out of several, and none when it doesn't say which", () => {
    const two = "ana: Could you do Thursday at 3 PM or Friday at 10 AM?";
    expect(talk([two, "me: Friday works for me"])).toMatchObject({ kind: "agreed", option: { startMs: FRI_10AM } });
    expect(talk([two, "me: The second one works"])).toMatchObject({ kind: "agreed", option: { startMs: FRI_10AM } });
    expect(talk([two, "me: Sounds good"])).toBeNull();
    expect(talk(["ana: I'm free between 2 PM and 5 PM on Thursday", "me: Thursday at 3 PM works for me"])).toMatchObject({ kind: "agreed", option: { startMs: THU_3PM, endMs: null } });
  });

  it("follows a counter-offer, and waits for the answer to the user's own", () => {
    expect(talk([ask, "me: Thursday won't work. How about Friday at 10 AM?"])).toBeNull();
    expect(talk([ask, "me: Thursday won't work. How about Friday at 10 AM?", "ana: That works!"])).toMatchObject({ kind: "moved", messageId: 3, options: [{ startMs: FRI_10AM }], from: null, answered: true });
    expect(talk(["me: Does Thursday at 3 PM work?", "ana: I can't do Thursday. How about Friday at 10 AM?"])).toMatchObject({ kind: "moved", messageId: 2, options: [{ startMs: FRI_10AM }], from: null, answered: false });
    expect(talk([ask, "me: Works for me!", "ana: How about Friday at 10 AM instead?"])).toMatchObject({ kind: "moved", messageId: 3, options: [{ startMs: FRI_10AM }] });
    // one of the times offered, taken "instead", is a yes
    expect(talk(["ana: Could you do Thursday at 3 PM or Friday at 10 AM?", "me: Let's do Friday at 10 AM instead"])).toMatchObject({ kind: "agreed", option: { startMs: FRI_10AM } });
    // and the user's own ask to move it waits too
    expect(talk([ask, "me: Works for me!", "me: Can we move our call to Friday at 10 AM?"])).toBeNull();
  });

  it("a clock alone after a day named in words it didn't read isn't today's (plan 514, the test team's third round)", () => {
    expect(talk(["me: What times do you have open tomorrow?", "ana: Would any of these 30-minute slots work for you tomorrow, October 27? 1pm, 2pm or 4pm.", "me: 2pm works"])).toBeNull();
    expect(talk(["ana: Can you call me at 5?"])).toMatchObject({ kind: "proposed", options: [{ startMs: start + 8 * 3_600_000 }] });
    // words that only begin like a day's name name none (Astra's review)
    for (const said of ["Thanks for the money!", "My friend says hi", "Saw you at the market, maybe next time", "You may want the deck"])
      expect(talk([`ana: ${said}`, "ana: Can you call me at 5?"])).toMatchObject({ kind: "proposed", options: [{ startMs: start + 8 * 3_600_000 }] });
    expect(talk(["ana: Free on May 3?", "ana: Can you call me at 5?"])).toBeNull();
  });

  it("a yes that names another hour isn't a yes to the one offered (Astra's review)", () => {
    const THU_4PM = THU_3PM + 3_600_000;
    expect(talk(["me: Does Thursday at 3 PM work?", "ana: 4 PM works for me."])).toMatchObject({ kind: "proposed", messageId: 2, options: [{ startMs: THU_4PM }] });
    expect(talk(["me: ¿Te va bien el jueves a las 15:00?", "ana: Sí, pero a las 4."])).toMatchObject({ kind: "proposed", options: [{ startMs: THU_4PM }] });
    expect(talk([ask, "me: 4 PM works for me."])).toBeNull();
    expect(talk([ask, "me: 3 works!"])).toMatchObject({ kind: "agreed", option: { startMs: THU_3PM } });
    // an hour named for something else is no answer, and its edge neither
    expect(talk([ask, "me: Works for me, I'm free until 5."])).toMatchObject({ kind: "agreed", option: { startMs: THU_3PM } });
    // of several days, the clock that only one of them has
    const two = "ana: Could you do Thursday at 3 PM or Friday at 10 AM?";
    expect(talk([two, "me: 10 AM works for me"])).toMatchObject({ kind: "agreed", option: { startMs: FRI_10AM } });
    expect(talk([two, "me: 11 AM works for me"])).toBeNull();
  });

  it("called off with another time in its place is a move", () => {
    expect(talk([ask, "me: Works for me!", "ana: I have to cancel our call on Thursday. Could we do Friday at 10 AM?"])).toMatchObject({ kind: "moved", options: [{ startMs: FRI_10AM }], answered: false });
    expect(talk([ask, "me: Works for me!", "ana: I have to cancel our call, sorry."])).toMatchObject({ kind: "cancelled", at: null });
  });

  it("asks nothing of someone copied, and a list only says what's booked", () => {
    const one = (text: string, over: { copied?: boolean; list?: boolean }) => conversationScheduling([{ id: 1, from: "ana@example.org", mine: false, others: 0, sentAt: start, text, ...over }], { zone });
    expect(one("Can we meet Thursday at 3 PM?", { copied: true })).toBeNull();
    expect(one("Can we meet Thursday at 3 PM?", { list: true })).toBeNull();
    expect(one("Your appointment is confirmed for October 29 at 3 PM.", { list: true })).toMatchObject({ kind: "agreed" });
  });

  it("stops asking once the user wrote back, whatever they said", () => {
    expect(talk([ask, "me: Let me check with the team and come back to you."])).toBeNull();
    expect(talk([ask, "me: Sorry, I can't make it."])).toBeNull();
  });

  it("never takes one person's yes for a group's", () => {
    expect(talk(["me: Does Thursday at 3 PM work for everyone?", "ana: Works for me!"], 3)).toBeNull();
    expect(talk([ask, "ben: Works for me too"], 3)).toMatchObject({ kind: "proposed", messageId: 1 });
    expect(talk([ask, "me: Works for me"], 3)).toMatchObject({ kind: "agreed", messageId: 2 });
  });

  it("knows a move, agreed to or not, and a cancellation", () => {
    const agreed = [ask, "me: Works for me!"];
    const move = "ana: Can we move our call from Thursday at 3 PM to Friday at 10 AM?";
    expect(talk([...agreed, move])).toMatchObject({ kind: "moved", messageId: 3, options: [{ startMs: FRI_10AM }], from: { startMs: THU_3PM }, answered: false });
    expect(talk([...agreed, move, "me: Sure, no problem"])).toMatchObject({ kind: "moved", messageId: 4, options: [{ startMs: FRI_10AM }], answered: true });
    expect(talk([...agreed, "ana: I have to cancel our call, sorry!"])).toMatchObject({ kind: "cancelled", messageId: 3, byUser: false });
  });

  it("is settled by a booking's own word", () => {
    expect(talk(["clinic: Your appointment is confirmed for October 29 at 3 PM."])).toMatchObject({ kind: "agreed", option: { startMs: THU_3PM }, answered: false });
  });

  it("matches all-day boundaries in the local zone across DST spring-forward and fall-back days (Codex review)", () => {
    // Spring-forward: Sun 2027-03-14 is 23h in America/New_York; Mon 2027-03-15 00:30 EDT is 04:30Z
    const springMsgs = (lines: string[]) =>
      lines.map((l, i) => {
        const [, who, text] = /^(\w+): ([\s\S]+)$/.exec(l)!;
        return { id: i + 1, from: `${who}@example.org`, mine: who === "me", others: 0, sentAt: Date.UTC(2027, 2, 10, 15 + i), text: text! };
      });
    // Mon March 15 at 12:30 AM offered, Sun March 14 accepted -> must NOT agree
    expect(conversationScheduling(springMsgs(["ana: Can we meet Monday, March 15 at 12:30 AM?", "me: Sunday, March 14 works!"]), { zone })?.kind).not.toBe("agreed");
    // Mon March 15 00:30 saved event must NOT be cancelled by "Sunday, March 14 is cancelled"
    const monEvent = { id: 1, calendarId: 1, title: "Review", startMs: Date.UTC(2027, 2, 15, 4, 30), endMs: Date.UTC(2027, 2, 15, 5, 30), allDay: false, messageId: 1, plain: true, updatedMs: 0 };
    const cancelled = conversationScheduling(springMsgs(["ana: Let's meet Monday, March 15 at 12:30 AM.", "ana: Our meeting on Sunday, March 14 is cancelled."]), { zone, events: [monEvent] });
    expect(withEvents(cancelled, [monEvent], (id) => id)?.kind).toBe("saved");

    // Fall-back: Sun 2027-11-07 is 25h in America/New_York; Sun 2027-11-07 23:30 EST is 2027-11-08T04:30Z
    const fallMsgs = (lines: string[]) =>
      lines.map((l, i) => {
        const [, who, text] = /^(\w+): ([\s\S]+)$/.exec(l)!;
        return { id: i + 1, from: `${who}@example.org`, mine: who === "me", others: 0, sentAt: Date.UTC(2027, 10, 3, 15 + i), text: text! };
      });
    expect(conversationScheduling(fallMsgs(["ana: Can we meet Sunday, November 7 at 11:30 PM?", "me: Sunday works!"]), { zone })).toMatchObject({ kind: "agreed", option: { startMs: Date.UTC(2027, 10, 8, 4, 30) } });
  });
});
