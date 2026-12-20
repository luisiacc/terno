import { describe, expect, it } from "vitest";
import { conversationScheduling } from "./conversation";
import { placeIn } from "./place";
import { withEvents, type ScheduledEvent } from "./view";

// What the Calendar test team wrote and received (plan 511, "Revisions after the test team"): the line each conversation gets.
// Thursday, October 22, 2026, 9:00 in Mexico City (UTC-6, no daylight saving)
const zone = "America/Mexico_City";
const start = Date.UTC(2026, 9, 22, 15, 0);
const f = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
const at = (ms: number) => {
  const p = Object.fromEntries(f.formatToParts(ms).map((x) => [x.type, x.value]));
  return `${p.month}-${p.day} ${p.hour}:${p.minute}`;
};
const local = (when: string) => Date.parse(`2026-${when.replace(" ", "T")}:00-06:00`);

/** "them: …" or "me: …", an hour apart; `saved`: an event made from the first message, by its start */
function line(lines: string | string[], saved?: string, updated = start): string {
  const messages = [lines].flat().map((l, i) => {
    const [, who, text] = /^(me|them): ([\s\S]+)$/.exec(l) ?? ["", "them", l];
    return { id: i + 1, from: `${who}@example.org`, mine: who === "me", others: 0, sentAt: start + i * 3_600_000, text: text! };
  });
  const startMs = saved ? local(saved) : 0;
  const events: ScheduledEvent[] = saved ? [{ id: 7, calendarId: 1, title: "It", startMs, endMs: startMs + 3_600_000, allDay: false, messageId: 1, plain: true, updatedMs: updated }] : [];
  const v = withEvents(conversationScheduling(messages, { zone, events }), events, (id) => id);
  if (!v) return "";
  const times = v.options.map((o) => at(o.startMs) + (o.endMs ? `–${at(o.endMs).slice(6)}` : "") + (o.window ? " any" : ""));
  return [v.unsure ? "unsure" : v.kind, v.kind === "saved" ? "" : times.join(", "), `#${v.messageId}`].filter(Boolean).join(" ");
}

describe("asked or offered, as people write it", () => {
  it.each([
    // zones
    ["Can we do the incident retro Friday at 4pm UTC?", "proposed 10-23 10:00 #1"],
    ["Hey Jon, got 30 mins tomorrow at 9am PT to walk through the observability plan?", "proposed 10-23 10:00–10:30 #1"],
    ["Hi Maya, can we meet Friday at 16:00 London?", "proposed 10-23 09:00 #1"],
    ["Hi Maya, can we meet Friday at 4pm British Summer Time?", "proposed 10-23 09:00 #1"],
    ["Hi Maya, can we meet Friday at 4pm BST (UTC+1) to review the checkout flow?", "proposed 10-23 09:00 #1"],
    ["Hi Maya, can we meet Friday at 4pm UTC+1?", "proposed 10-23 09:00 #1"],
    ["Could we do the checkout flow design review tomorrow (Friday) at 4pm UK time? That should be 9am your time in Mexico City.", "proposed 10-23 09:00 #1"],
    ["Can we talk Monday at 10am Central?", "proposed 10-26 09:00 #1"],
    ["¿Te queda bien reunirnos el martes a las 3:00 pm hora Bogotá para revisar el entregable?", "proposed 10-27 14:00 #1"],
    ["I'm in New York this week. Can we meet Friday at 3pm?", ""],
    // other words for asking
    ["Hey Jon, can we grab coffee Saturday at 2pm to chat about the open staff eng role?", "proposed 10-24 14:00 #1"],
    ["quick sync at 12:30?", "proposed 10-22 12:30 #1"],
    ["Can do dinner Weds 28th, 7.30. Not Thursday.", "proposed 10-28 19:30 #1"],
    ["Hi Sofia, forwarding the thread below — can we instead do Tuesday Oct 27 at 4:00 PM?", "proposed 10-27 16:00 #1"],
    ["Can you cover reception on 29/10 at 16:30?", "proposed 10-29 16:30 #1"],
    ["Can we meet Saturday Oct 24 at 3:00 PM for 45 minutes to review the Bogotá launch plan?", "proposed 10-24 15:00–15:45 #1"],
    ["Tuesday Oct 27 at 1pm is another option on my end.", "proposed 10-27 13:00 #1"],
    ["Could we do the dock shoot on Saturday between 8 and 11am?", "proposed 10-24 08:00–11:00 any #1"],
    ["Could we do the tech recce on Friday at 9ish?", "proposed 10-23 09:00 #1"],
    ["Can you do Friday, half past two till four?", "proposed 10-23 14:30–16:00 #1"],
    ["Are you free Saturday from 8pm to midnight?", "proposed 10-24 20:00–00:00 #1"],
    ["holaa sofia oye podriamos hablar manana a las 12:30? es rapido como 20 mins", "proposed 10-23 12:30–12:50 #1"],
    ["Hola Sofía, ¿podemos dejarlo para el lunes a las 11?", "proposed 10-26 11:00 #1"],
    // said on that weekday: today's, or next week's
    ["Hi Sofia, does Thursday at 5pm work for you?", "proposed 10-22 17:00, 10-29 17:00 #1"],
    ["Hola Sofía, ¿te late hoy jueves a las 5 pm?", "proposed 10-22 17:00 #1"],
    ["Hi Sofia, does Thursday at 8am work for you?", "proposed 10-29 08:00 #1"],
    // for someone else
    ["Would Mr. Hale be available on Tuesday, 27 October, between 2:00 and 4:00 p.m.?", "proposed 10-27 14:00–16:00 any #1"],
    ["Either Monday, 26 October at 11:00 a.m. or Tuesday, 27 October at 9:30 a.m. would suit Ms. Okafor. Which would Mr. Hale prefer?", "proposed 10-26 11:00, 10-27 09:30 #1"],
    ["I am holding the following for Mr. Hale and Ms. Okafor:\n\n- Tuesday, 27 October, 2:30-3:15 p.m.\n- Wednesday, 28 October, 10:00-10:45 a.m.\n\nKindly let me know which you would prefer and I shall release the other.", "proposed 10-27 14:30–15:15, 10-28 10:00–10:45 #1"],
    ["Sir Alan would like to have dinner with Mr. Hale before the November board. I can offer the following holds:\n\n  Tuesday, 3 November at 7:30 p.m.\n  Thursday, 5 November at 8:00 p.m.\n\nBoth at The Delaunay. Please let me know which suits and I will release the other.", "proposed 11-03 19:30, 11-05 20:00 #1"],
    // stated
    ["This is to confirm that Mr. Hale and Ms. Okafor will meet on Tuesday, 27 October at 2:30 p.m. at Okafor Partners, 14 Finsbury Square.", "agreed 10-27 14:30 #1"],
    ["Confirmed for Saturday 8am at the dock, three hours.", "agreed 10-24 08:00–11:00 #1"],
    ["Pre-pro meeting 26/10 14:00-15:30", "agreed 10-26 14:00–15:30 #1"],
    ["Confirmed: Thursday, 5 November, 8:00 p.m. at The Delaunay, table booked under Whitby. I have released Tuesday.", "agreed 11-05 20:00 #1"],
    ["Your table is booked!\n\nContramar — Roma Norte\nParty of 2\nSaturday, October 24, 2026 at 8:00 PM\nConfirmation #RSY-88214\n\nNeed to cancel or modify? Visit https://example.org/resy", "agreed 10-24 20:00 #1"],
    ["Thank you. Mr. Hale would prefer Thursday, 5 November at 8:00 p.m. Please release the Tuesday.", "proposed 11-05 20:00 #1"],
    ["Let me know if Friday at 3pm works for you.", "proposed 10-23 15:00 #1"],
  ])("%s", (text, expected) => expect(line(text)).toBe(expected));
});

describe("a change to what's already in the calendar", () => {
  const ask = "Can we do the mill shoot Thursday, October 29 at 3 PM?";
  const on = "10-29 15:00";
  it.each([
    ["Heads up: mill shoot moved to Sunday 7-10am, same place.", "moved 10-25 07:00–10:00 #2"],
    ["Change of plan, owner needs the morning. The mill shoot is now Sunday 7–10am. Same place.", "moved 10-25 07:00–10:00 #2"],
    ["We need to reschedule to Friday, 30 October at 11:00 a.m., if Mr. Hale can manage it.", "moved 10-30 11:00 #2"],
    ["Could we push the meeting back by half an hour?", "moved 10-29 15:30 #2"],
    ["Can we start an hour earlier?", "moved 10-29 14:00 #2"],
    ["Thursday's meeting with Mr. Hale has been brought forward to 2:00 p.m. on the same day.", "moved 10-29 14:00 #2"],
    ["Make it 4 not 3. A", "moved 10-29 16:00 #2"],
    ["3.30 better for me. A", "moved 10-29 15:30 #2"],
    ["Same time Friday instead? A", "moved 10-23 15:00 #2"],
    ["cant do thurs 3pm, fri 30 oct at 10 ok?", "moved 10-30 10:00 #2"],
    ["Thursday at 3pm doesn't work for me anymore — how about Wednesday Oct 28 at 1:30pm instead?", "moved 10-28 13:30 #2"],
    ["Thursday at 3pm doesn't work for me — how about Monday at 2pm or Tuesday at 1pm instead?", "moved 10-26 14:00, 10-27 13:00 #2"],
    ["Wait — scratch Thursday, I just got pulled into a board prep. Can we do Wednesday Oct 28 at 1:30pm instead?", "moved 10-28 13:30 #2"],
    ["Perdón Sofía, me salió un imprevisto familiar. Mejor lo pasamos al lunes 26 a la 1 pm, ¿te parece?", "moved 10-26 13:00 #2"],
    ["Hola Sofía, disculpa el cambio — ¿corremos la reunión para el miércoles 28 a la 1:00 pm?", "moved 10-28 13:00 #2"],
    // called off
    ["The mill shoot is cancelled, sorry.", "cancelled #2"],
    ["Bad news — the mill shoot on Thursday, October 29 is cancelled, owner pulled the permit.", "cancelled #2"],
    ["Please stand down the meeting on Thursday, October 29", "cancelled #2"],
    ["Shift swap cancelled. No need to meet after all.", "cancelled #2"],
    ["Sir Alan will no longer be able to attend. Please release the time in Mr. Hale's diary.", "cancelled #2"],
    // it changes it, and doesn't say how: never only "In your calendar"
    ["We shall have to postpone; I will come back to you with new dates next week.", "unsure #2"],
    ["Can't make Thursday now. Sorry. A", "unsure #2"],
    ["I'm afraid I won't be able to join.", "unsure #2"],
    ["Can we find another time?", "unsure #2"],
    ["Ya no puedo el jueves, perdón.", "unsure #2"],
    ["I have to cancel our call tomorrow.", "unsure #2"],
    // and nothing that does
    ["Thank you, noted. Sir Alan will bring the Q3 papers.", "saved #1"],
    ["Great, see you then!", "saved #1"],
    ["No problem. I don't have the deck yet, I'll send it tonight.", "saved #1"],
    ["I moved the files to the shared folder.", "saved #1"],
    ["Can you call me at 5?", "saved #1"],
    ["Please don't cancel, we're still on.", "saved #1"],
  ])("%s", (text, expected) => expect(line([ask, text], on)).toBe(expected));

  it("keeps a dinner in the evening", () => {
    const dinner = "Dinner on Wednesday, November 4 at 8:00 p.m.?";
    expect(line([dinner, "Make it 7 not 8. A"], "11-04 20:00")).toBe("moved 11-04 19:00 #2");
    expect(line([dinner, "Make it 9 not 8. A"], "11-04 20:00")).toBe("moved 11-04 21:00 #2");
    expect(line([dinner, "Sir Alan now has to be in Edinburgh on the Wednesday, so the dinner has been moved from Wednesday, 4 November to Thursday, 5 November, still at 7:00 p.m."], "11-04 20:00")).toBe("moved 11-05 19:00 #2");
  });

  it("a change said after another change counts", () => {
    const move = "Sorry, can we move our call to Friday, October 30 at 10 AM?", later = "We shall have to postpone; I'll come back to you with new dates.";
    expect(line([ask, move, later], on)).toBe("unsure #3");
    expect(line([ask, move, later], "10-30 10:00", start + 4_000_000)).toBe("unsure #3");
    expect(line([ask, "I have to cancel, sorry.", "I'll find another time."], on)).toBe("cancelled #2");
  });

  it("is done with a change once the event has it", () => {
    const back = "Could we push the meeting back by half an hour?";
    expect(line([ask, back], "10-29 15:30", start + 7_200_000)).toBe("saved #2");
    expect(line([ask, "Same time Friday instead? A"], "10-23 15:00", start + 7_200_000)).toBe("saved #2");
    // moved by hand after "another time?" came
    expect(line([ask, "Can we find another time?"], "10-30 11:00", start + 7_200_000)).toBe("saved #1");
    // saved again with nothing about its time changed
    expect(line([ask, "Can we find another time?"], on, start + 7_200_000)).toBe("unsure #2");
  });
});

describe("what a conversation carries along", () => {
  it("brings back the times someone has no preference between, for the user to pick", () => {
    const two = "me: Could you do Tuesday, October 27 at 11am or Wednesday, October 28 at 3pm?";
    expect(line([two, "them: Either is fine"])).toBe("proposed 10-27 11:00, 10-28 15:00 #2");
    expect(line([two, "them: Any of those work for me!"])).toBe("proposed 10-27 11:00, 10-28 15:00 #2");
    expect(line([two, "them: Either is fine", "me: Let's do Wednesday then"])).toBe("agreed 10-28 15:00 #3");
  });
  it("keeps the length said earlier", () => {
    expect(line(["them: We need 45 mins for the checkout review. What works?", "me: How about Monday at 10am?", "them: Works for me!"])).toBe("agreed 10-26 10:00–10:45 #3");
  });
});

describe("nothing of it, whatever times it names", () => {
  it.each([
    "Heads up: the production deploy window is Friday 2pm - 4pm UTC. Please do not merge risky migrations during this window. Freeze lifts at 4:00 PM UTC.",
    "Scheduled Redis cluster upgrade will happen Sunday, Oct 25 from 02:00 to 03:30 UTC. Expect brief read-only mode (~2 min). No attendance required.",
    "ALERT: Primary DB replica lag exceeded 30s at 11:00 AM UTC.\nFailover completed at 11:04 AM.\nNext automated health report at 12:00 PM.",
    "Early bird closes tomorrow!\n\nTune in Wednesday, October 28 at 2:00 PM for our Config Recap webinar featuring design leaders.",
    "Left a few comments in the Figma file — overall looks super clean, no need to meet, just take a look whenever you have a sec.\n\nCatch my keynote at DesignConf on Friday, Oct 23 at 11am!",
    "Thanks for joining the Wednesday 2pm review yesterday. Here are the action items we agreed on before the Nov 6 launch freeze:",
    "Just a reminder to upload your Q4 roadmap slides to Drive by Friday at 5pm so leadership can read them over the weekend.",
    "Our monthly All-Hands is coming up on Friday, Oct 30 at 4pm in the main atrium, followed by a Halloween mixer at 5pm.",
    "Hi Sofia, quick reminder that the Q4 design deliverables are due Friday, Oct 23 at 3:00 PM. Please upload them to Drive.",
    "Hi Sofia, thanks for meeting yesterday at 2:00 PM! I attached the summary notes for your review.",
    "Hola Sofía, solo para avisarte que salgo de viaje mañana viernes a las 11:00 am y regreso el martes 27.",
    "El pago vence el viernes 23 de octubre a las 5:00 pm.",
    "Sofía, gracias por la llamada del martes a las 4 pm. Quedaron súper claros los siguientes pasos.",
    "Invoice #INV-4091\nDate issued: October 22, 2026\nPayment due: November 1, 2026\nAmount: $49.00 USD",
    "1. Disrupt 2026 kicks off Monday, October 26 at 9:00 AM in San Francisco with keynotes from AI founders.",
    "Hola David, mañana a las 5 pm me viene fatal. Te escribo luego.",
    "I have a call Thursday, October 29 at 3 PM, so I'll read it after.",
    "Can we meet the deadline Friday at 5pm?",
  ])("%s", (text) => expect(line(text)).toBe(""));
});

describe("where they'd meet", () => {
  it.each([
    ["Can we meet Friday at 1pm at Cafe Nube?", "Cafe Nube"],
    ["Could we do Saturday at 8am?\nLocation: the old mill, park round the back", "the old mill, park round the back"],
    ["They will meet on Tuesday, 27 October at 2:30 p.m. at Okafor Partners, 14 Finsbury Square.", "Okafor Partners, 14 Finsbury Square"],
    ["¿Nos vemos el viernes a las 12:30 en el Café de Tacuba?", "el Café de Tacuba"],
    ["Can we talk Friday at 3pm on Zoom?", null],
    ["Can we meet at Friday lunch, at 1pm ET?", null],
    ["I work at Acme Corp. Can we meet Friday at 3pm?", null],
    ["Location: https://example.org/map", null],
  ])("%s", (text, expected) => expect(placeIn(text)).toBe(expected));
});
