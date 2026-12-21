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
    ["Heads up: mill shoot moved to Sunday 7-10am, same place.", "moved 10-25 07:00–10:00, 11-01 07:00–10:00 #2"],
    ["Change of plan, owner needs the morning. The mill shoot is now Sunday 7–10am. Same place.", "moved 10-25 07:00–10:00, 11-01 07:00–10:00 #2"],
    ["We need to reschedule to Friday, 30 October at 11:00 a.m., if Mr. Hale can manage it.", "moved 10-30 11:00 #2"],
    ["Could we push the meeting back by half an hour?", "moved 10-29 15:30 #2"],
    ["Can we start an hour earlier?", "moved 10-29 14:00 #2"],
    ["Thursday's meeting with Mr. Hale has been brought forward to 2:00 p.m. on the same day.", "moved 10-29 14:00 #2"],
    ["Make it 4 not 3. A", "moved 10-29 16:00 #2"],
    ["3.30 better for me. A", "moved 10-29 15:30 #2"],
    ["Same time Friday instead? A", "moved 10-23 15:00, 10-30 15:00 #2"],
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

describe("what isn't about the meeting (Astra's review of the test team's fixes)", () => {
  const ASK = "me: Can we meet Friday at 3pm?";
  it.each([
    // a clock that isn't its own
    ["Cancel our meeting at 4pm.", "unsure #2"],
    ["Cancelamos la reunión de las 4pm.", "unsure #2"],
    ["Cancel our meeting at 3pm.", "cancelled #2"],
    ["Can we cancel our 3 o'clock?", "cancelled #2"],
    ["Can we move our 4pm meeting to 5pm?", "proposed 10-23 17:00 #2"],
    ["Can we move our 3pm meeting to 5pm?", "moved 10-23 17:00 #2"],
    // other things called off
    ["Please cancel my flight.", "saved #1"],
    ["My flight was cancelled.", "saved #1"],
    ["Cancela mi vuelo, por favor.", "saved #1"],
    ["I had to cancel the delivery.", "saved #1"],
    ["Please cancel the hotel booking. Our quarterly review is still on.", "saved #1"],
    ["Please cancel the hotel booking.", "saved #1"],
    ["Could you cancel the room reservation for Friday?", "saved #1"],
    ["Cancelled my train. The meeting is going ahead as planned.", "saved #1"],
    ["I have to cancel the account review.", "cancelled #2"],
    ["I need to cancel, sorry.", "cancelled #2"],
    ["The client meeting is cancelled.", "cancelled #2"],
    ["Friday is cancelled.", "cancelled #2"],
    ["La reunión queda cancelada.", "cancelled #2"],
    ["Tengo que cancelar, perdón.", "cancelled #2"],
    ["Se cancela la junta.", "cancelled #2"],
    ["My flight got cancelled, can we do Monday at 10 instead?", "moved 10-26 10:00 #2"],
    ["Dave cancelled, so it's just us Friday.", "unsure #2"],
    ["Please cancel the catering for Friday.", "unsure #2"],
    // a second meeting the same day
    ["How about 5pm?", "unsure #2"],
    ["Can you call me at 5?", "saved #1"],
    ["Can we also meet Friday at 5pm?", "proposed 10-23 17:00 #2"],
    ["Can we meet for dinner Friday at 7pm?", "proposed 10-23 19:00 #2"],
    ["Can we meet Friday at 5pm instead?", "moved 10-23 17:00 #2"],
    // something else that's later
    ["I'll send the notes an hour later.", "saved #1"],
    ["The train leaves an hour earlier.", "saved #1"],
    ["My train is delayed 30 minutes.", "saved #1"],
    ["Could we do it an hour later?", "moved 10-23 16:00 #2"],
    ["An hour later?", "moved 10-23 16:00 #2"],
    ["My train is late, can we push it back 30 minutes?", "moved 10-23 15:30 #2"],
    ["¿Podemos atrasar la reunión media hora?", "moved 10-23 15:30 #2"],
    // how far, not how long
    ["Can we push it back by 15 minutes to 3:15pm?", "moved 10-23 15:15 #2"],
  ])("%s", (text, expected) => expect(line([ASK, `them: ${text}`], "10-23 15:00")).toBe(expected));

  it("'same time' is the clock of the zone it names, after its clocks changed", () => {
    expect(line(["them: Can we meet Friday at 4pm London time?", "them: Can we move it to Monday at the same time (London time)?"], "10-23 09:00")).toBe("moved 10-26 10:00 #2");
    expect(line(["them: Can we meet Friday at 4pm London time?", "them: Can we move it to Monday at the same time?"], "10-23 09:00")).toBe("moved 10-26 09:00 #2");
  });

  it("what they agreed it would take goes with it when it moves", () => {
    expect(line(["me: Can we meet Friday at 3pm for an hour?", "them: Yes, that works.", "them: Can we push it back 30 minutes?"])).toBe("proposed 10-23 15:30–16:30 #3");
  });

  it.each(["La reunión no es el viernes a las 3pm.", "The meeting might be Friday at 3pm.", "La reunión no está confirmada para el viernes a las 3pm.", "Client call possibly Friday at 3pm", "Reunión con Ana quizás el viernes a las 3pm"])("%s says nothing", (text) => expect(line(text)).toBe(""));
});

describe("shifts, as their coordinator writes them (the test team's second round)", () => {
  it.each([
    ["Can you cover Friday 11 pm to Saturday 7 am?", "proposed 10-23 23:00–07:00 #1"],
    ["Can you take Friday 2pm-10pm and Saturday 8am-4pm?", "proposed 10-23 14:00–22:00, 10-24 08:00–16:00 #1"],
    ["can u cover tmrw 14-22 pls", "proposed 10-23 14:00–22:00 #1"],
    ["can u cover tomorrow 7a-3p?", "proposed 10-23 07:00–15:00 #1"],
    ["¿Puedes cubrir el viernes de 14 a 22?", "proposed 10-23 14:00–22:00 #1"],
    ["Can you take a look on Friday at 3pm?", ""],
    ["Sam works Friday 2pm-10pm.", ""],
  ])("%s", (text, expected) => expect(line(text)).toBe(expected));

  it.each([
    ["Please join us Thursday, October 29 at 11:00 AM PT for our board call.", "proposed 10-29 12:00 #1"],
    ["Can we meet next Friday at noon?", "proposed 10-23 12:00, 10-30 12:00 #1"],
    ["Can you move it from Friday at 9 pm to Saturday at 9 am?", "proposed 10-24 09:00 #1"],
  ])("%s", (text, expected) => expect(line(text)).toBe(expected));

  it("one that's called off stays off, whatever was still unanswered", () => {
    const night = ["them: Can you cover tonight from 10 pm to 6 am?", "me: sure I'll take tonight 10pm-6am", "them: Can we move it to tonight from 11 pm to 7 am instead?"];
    expect(line([...night, "them: Tonight's shift is cancelled."])).toBe("");
    expect(line([night[0]!, "them: Stand down, not needed tonight."])).toBe("");
    expect(line([night[0]!, "them: Please cancel my flight."])).toBe("proposed 10-22 22:00–06:00 #1");
  });
});

describe("the day and the clock the conversation is on (the test team's second round)", () => {
  // a Friday two weeks ahead, 1 to 2 in the afternoon
  const WALK = "them: Can we do the walk Friday Nov 6 at 1pm for an hour?";
  it.each([
    ["New time for Friday's walk: 2pm to 4pm.", "moved 11-06 14:00–16:00 #2"],
    ["Friday's walk is cancelled.", "cancelled #2"],
    ["We need to cancel the walk on Friday.", "cancelled #2"],
    ["Stand down Friday, the walk is off.", "cancelled #2"],
    ["Releasing the hold for Friday.", "cancelled #2"],
    ["Scrap Friday.", "cancelled #2"],
    ["Walk now 2-4, same place.", "moved 11-06 14:00–16:00 #2"],
    ["Running behind for Friday, start 1:30pm.", "moved 11-06 13:30 #2"],
    ["Push the walk an hour, so 2 instead of 1.", "moved 11-06 14:00 #2"],
    ["They can only seat us at 2:30 pm rather than 1:00 on the Friday.", "moved 11-06 14:30 #2"],
    // this week's Saturday or that one's
    ["Let's do Saturday instead, same call time.", "moved 10-24 13:00, 11-07 13:00 #2"],
  ])("%s", (text, expected) => expect(line([WALK, `them: ${text}`], "11-06 13:00")).toBe(expected));

  it("'Friday at 1 works', of Friday the 30th", () => {
    expect(line(["them: Could you do Friday Oct 30 at 1pm or Monday Nov 2 at 1pm?", "me: Friday at 1 works"])).toBe("agreed 10-30 13:00 #2");
    expect(line(["them: Can we do Friday Oct 30 at 11am?", "me: Could you do Friday at 1pm?", "them: Friday at 1 works"])).toBe("agreed 10-30 13:00 #3");
  });

  it.each([
    ["Mr Hale could do Monday 26 October at 4 pm, Tuesday 27 October at 3 pm or Thursday 29 October at 4:30 pm, all London time.", "proposed 10-26 10:00, 10-27 09:00, 10-29 10:30 #1"],
    ["Mr Hale could do any of the following:\n - Tuesday 27 October at 3:00 pm London time\n - Wednesday 28 October at 10:00 am New York time\n - Thursday 29 October at 4:30 pm London time\nKind regards,", "proposed 10-27 09:00, 10-28 08:00, 10-29 10:30 #1"],
    ["¿Podría la directora atenderlo el martes 27 de octubre a las 16:00, hora de Madrid?", "proposed 10-27 09:00 #1"],
    ["¿Le vendría bien a la directora el miércoles 28 de octubre a las 17:00 (hora de Madrid)?", "proposed 10-28 10:00 #1"],
    ["Please note the following dates:\n\nAudit Committee: Wednesday 11 November 2026, 14:00-16:00 CET (Zurich)\nBoard of Directors: Thursday 12 November 2026, 09:00-13:00 CET (Zurich), followed by lunch", "proposed 11-11 07:00–09:00, 11-12 02:00–06:00 #1"],
    ["Proposing the investor update for Monday 2 November at 9am PT / 12pm ET / 5pm UK. Does that work for your director?", "proposed 11-02 11:00 #1"],
    ["Proposing the investor update for Monday 2 November at 12pm ET (5pm UK). Does that work?", "proposed 11-02 11:00 #1"],
    ["Might Friday 30 October at 4:30 pm London time suit Ms Whitcombe instead?", "proposed 10-30 10:30 #1"],
    ["Could Ms Whitcombe manage Tuesday 27 October at 9.30am UK time?", "proposed 10-27 03:30 #1"],
    ["Might we pencil in Monday 2 November, 10 to 11 am Central, for Mr Hale and Ms Whitcombe?", "proposed 11-02 10:00–11:00 #1"],
    ["Can you be at Estudios Churubusco Stage 4 tomorrow at 6:30am?", "proposed 10-23 06:30 #1"],
    ["Tech scout Friday Oct 30, 9 to 11am at the warehouse. OK?", "proposed 10-30 09:00–11:00 #1"],
    ["Call time Monday 26th is 6:30am at Estudios Churubusco.", "agreed 10-26 06:30 #1"],
    ["Call time tomorrow 6:30am, Estudios Churubusco Stage 4. Don't be late.", "agreed 10-23 06:30 #1"],
    ["can you meet at noon friday at the pier? need 3 hrs for the boat recce", "proposed 10-23 12:00–15:00 #1"],
    ["Hi Maya, can we meet Friday at 4pm?\n\nCheers,\nOliver\nLondon, UK", ""],
    // another clock is named, and not beside the time: whose it is isn't known
    ["Can we talk Friday at 3pm? I'll be working on London time that week.", ""],
    ["Would you join us for lunch on Thursday 12 November at 1 pm, while you are in London?", ""],
  ])("%s", (text, expected) => expect(line(text)).toBe(expected));

  it.each([
    ["Can you do a tech scout Friday Oct 30, 9 to 11am at the warehouse on Av. Ceylan 959?", "the warehouse on Av. Ceylan 959"],
    ["¿Vemos la locación en Xochimilco el martes a las 10? Nos vemos en el Embarcadero Nativitas.", "el Embarcadero Nativitas"],
  ])("%s is at %s", (text, place) => expect(placeIn(text)).toBe(place));
});

describe("somebody else's, only maybe, or not a time at all (Astra's last review)", () => {
  const ASK = "them: Can we meet Friday at 9am for the design review?";
  it.each([
    ["I cancelled my other meeting, see you Friday at 9am.", "saved"],
    ["We may need to cancel.", "unsure"],
    ["If we have to cancel, I'll call you.", "unsure"],
    ["¿Tenemos que cancelar?", "unsure"],
    ["Can we cancel?", "cancelled"],
    ["¿Podemos cancelar la reunión?", "cancelled"],
    ["I can't do 10 instead of 9.", "saved"],
    ["No puedo a las 10 en vez de las 9.", "unsure"],
    ["Please don't start at 10am.", "saved"],
    ["Can we do 10 instead of 9?", "moved 10-23 10:00"],
    ["Make it 10, not 9.", "moved 10-23 10:00"],
    ["My next meeting starts at 11am.", "saved"],
    ["The train starts at 10am.", "saved"],
    ["School starts at 10am.", "saved"],
    ["The review now starts at 10am.", "moved 10-23 10:00"],
    ["There will be 10 instead of 9 of us.", "unsure"],
    ["We need 10 instead of 9 chairs.", "unsure"],
    ["Somos 10 en vez de 9.", "unsure"],
  ])("%s", (text, expected) => expect(line([ASK, `them: ${text}`], "10-23 09:00").replace(/ #\d$/, "")).toBe(expected));

  it.each([
    ["Can you work Friday 18:00-08:00?", "proposed 10-23 18:00–08:00 #1"],
    ["Can you work Friday 10-6am?", "proposed 10-23 22:00–06:00 #1"],
    ["Can you work Friday 7am to 7pm?", "proposed 10-23 07:00–19:00 #1"],
    ["Can you work Friday 10-6pm?", "proposed 10-23 10:00–18:00 #1"],
    ["Can you pick up 2 boxes Friday at 3pm?", ""],
    ["Can you take 10 minutes to read this on Friday at 3pm?", ""],
  ])("%s", (text, expected) => expect(line(text)).toBe(expected));
});

describe("called off before it's saved (plan 522)", () => {
  const ask = "them: Hi! Let's meet Monday Oct 26 at 1:30pm for an hour to finalize the Q4 roadmap deck. Sound good?";
  it.each([
    "Actually hold on — just saw leadership moved our Monday review, so scratch 1:30pm! Don't put it on the calendar yet, I'll send new times next week.",
    "scratch 1:30pm, sorry!",
    "Scratch Monday. More soon.",
    "Scratch our call, I'll be in touch.",
    "Let's scratch the meeting on Monday.",
  ])("%s offers nothing", (text) => expect(line([ask, `them: ${text}`])).toBe(""));
  it.each(["Scratch that typo in the deck, it's fixed.", "I rebuilt slide 3 from scratch.", "Hold on, I'll send the deck first."])("%s calls nothing off", (text) => expect(line([ask, `them: ${text}`])).toBe("proposed 10-26 13:30–14:30 #1"));
  it("another time in its place is still offered, and a slot held is one", () => {
    expect(line([ask, "them: Scratch Monday, can we do Tuesday Oct 27 at 1:30pm instead?"])).toBe("proposed 10-27 13:30–14:30 #2");
    const two = "them: Could you do Monday Oct 26 at 2pm or 4pm?";
    expect(line([two, "them: Scratch the 2pm, sorry."])).toBe("proposed 10-26 16:00 #2");
    expect(line([two, "them: Scratch Monday, sorry."])).toBe("");
    expect(line("I'm holding Tuesday at 3pm for you.")).toBe("proposed 10-27 15:00 #1");
    expect(line("We could hold on Tuesday at 3pm for you.")).toBe("proposed 10-27 15:00 #1");
  });
});

describe("a weekday alone, in a change, is reckoned from the event (plan 522)", () => {
  // written Thursday, October 22, an hour after its ask
  const said = (day: string, text: string) => line([`them: Can we do the quarry recce on ${day} at 2pm?`, `them: ${text}`], `${{ "Wednesday Oct 28": "10-28", "Thursday Oct 29": "10-29", "Friday Oct 30": "10-30", "Thursday Nov 5": "11-05" }[day]!} 14:00`);
  const THU = "Thursday Oct 29";
  it.each([
    // later: the first one after it, whatever its distance
    ["Wednesday Oct 28", "can we push the recce to fri 9ish?", "moved 10-30 09:00 #2"],
    [THU, "can we push the recce to fri 9ish? truck is at the garage thurs", "moved 10-30 09:00 #2"],
    ["Friday Oct 30", "can we push the recce to mon 9ish?", "moved 11-02 09:00 #2"],
    ["Thursday Nov 5", "can we push the recce to fri 9ish?", "moved 11-06 09:00 #2"],
    [THU, "Delay the recce to Friday at 9am, please.", "moved 10-30 09:00 #2"],
    [THU, "We need to postpone the recce. Can we do Friday at 9am instead?", "moved 10-30 09:00 #2"],
    [THU, "¿Podemos aplazar la reunión al viernes a las 9?", "moved 10-30 09:00 #2"],
    [THU, "Hay que retrasar la reunión al viernes a las 9.", "moved 10-30 09:00 #2"],
    // earlier: the last one before it
    ["Thursday Nov 5", "Can we bring the recce forward to Monday at 9am?", "moved 11-02 09:00 #2"],
    ["Thursday Nov 5", "¿Podemos adelantar la reunión al lunes a las 9?", "moved 11-02 09:00 #2"],
    // no way said: both, when they aren't one
    [THU, "cant do thurs 2pm, fri 10 ok?", "moved 10-23 10:00, 10-30 10:00 #2"],
    [THU, "Can we move the recce to Friday at 9am?", "moved 10-23 09:00, 10-30 09:00 #2"],
    [THU, "¿Podemos pasar la reunión al viernes a las 9?", "moved 10-23 09:00, 10-30 09:00 #2"],
    [THU, "Can we move the recce to Tuesday at 9am?", "moved 10-27 09:00 #2"],
    [THU, "The board pushed our review to November, so can we move the recce to Friday at 9am?", "moved 10-23 09:00, 10-30 09:00 #2"],
    // its own weekday is its own day (Astra's critique)
    [THU, "Can we push Thursday's meeting back to Thursday at 4pm?", "moved 10-29 16:00 #2"],
    // a date, tomorrow or "next" says which itself
    [THU, "Can we push the recce to Friday Oct 23 at 9am?", "moved 10-23 09:00 #2"],
    [THU, "Can we move the recce to tomorrow at 9am?", "moved 10-23 09:00 #2"],
    // another meeting isn't reckoned from it (Astra's critique)
    [THU, "Can we also meet Friday at 5pm?", "proposed 10-23 17:00 #2"],
  ])("%s: %s", (day, text, expected) => expect(said(day, text)).toBe(expected));

  it("an answer that says only the weekday picks neither week; a date picks one", () => {
    const talk = [`them: Can we do the quarry recce on ${THU} at 2pm?`, "them: Can we move the recce to Friday at 9am?"];
    const both = "moved 10-23 09:00, 10-30 09:00 #2";
    expect(line(talk, "10-29 14:00")).toBe(both);
    expect(line([...talk, "me: Friday at 9 works"], "10-29 14:00")).toBe(both);
    expect(line([...talk, "me: Friday Oct 30 at 9 works"], "10-29 14:00")).toBe("moved 10-30 09:00 #3");
  });
});

describe("a move confirmed before it's pressed (plan 522)", () => {
  const ASK = "them: Can you meet me Thursday 10/29 at 15:00 for the dock handoff?";
  const said = (...lines: string[]) => line([ASK, ...lines], "10-29 15:00");
  it("is that move, whoever says it", () => {
    expect(said("them: cant do thurs 3pm, fri 10 ok?", "them: Confirmed for Friday Oct 30 at 10am. See you then!")).toBe("moved 10-30 10:00 #3");
    expect(said("them: Can we move it to Friday Oct 30 at 10am?", "them: Confirmed for Friday at 10am.")).toBe("moved 10-30 10:00 #3");
    expect(said("me: Can we move it to Friday Oct 30 at 10am?", "them: Confirmed for Friday Oct 30 at 10am. See you then!")).toBe("moved 10-30 10:00 #3");
    expect(said("them: Can we move it to Friday Oct 30 at 10am?", "me: Works for me!", "them: Confirmed for Friday Oct 30, 10 to 11am.")).toBe("moved 10-30 10:00–11:00 #4");
    // of both weeks still open, the weekday alone leaves both
    expect(said("them: cant do thurs 3pm, fri 10 ok?", "them: Confirmed for Friday at 10am.")).toBe("moved 10-23 10:00, 10-30 10:00 #3");
  });
  it("is another meeting's at any other time, and the event's own at its own (Astra's critique)", () => {
    expect(said("them: Can we push it to Friday Oct 30 at 10am?", "them: Separately, dinner is confirmed for Saturday Oct 31 at 7pm.")).toBe("agreed 10-31 19:00 #3");
    expect(said("them: Can we push it to Friday Oct 30 at 10am?", "them: All good after all. Confirmed for Thursday Oct 29 at 3pm.")).toBe("saved #3");
    expect(said("them: Your table is confirmed for Friday Oct 30 at 8pm.")).toBe("agreed 10-30 20:00 #2");
  });
  it("taken back, the event stays where it is (Astra's critique)", () => {
    expect(said("them: Can we move it to Friday Oct 30 at 1:30pm?", "them: Scratch 1:30pm! Keep Thursday as planned.")).toBe("saved #1");
    expect(said("them: Can we move it to Friday Oct 30 at 1:30pm?", "them: Scratch Thursday, sorry.")).toBe("cancelled #3");
    // by its clock, its weekday or both, of either week (Astra's review)
    for (const off of ["Scratch 10am! Keep Thursday.", "Scratch Friday! Keep Thursday.", "Scratch Friday at 10am, sorry."]) {
      expect(said("them: Can we move it to Friday at 10am?", `them: ${off}`)).toBe("saved #1");
      // and nothing saved: what they'd settled on stands
      expect(line(["them: Confirmed for Thursday Oct 29 at 3pm.", "them: Can we move it to Friday at 10am?", `them: ${off}`])).toBe("agreed 10-29 15:00 #1");
    }
    // "cancel" may be all of it: the event isn't left standing in silence, nor taken away
    expect(said("them: Can we move it to Friday at 10am?", "them: Regrettably Ana must cancel Friday's meeting altogether.")).toBe("unsure #3");
    expect(line(["them: Confirmed for Thursday Oct 29 at 3pm.", "them: Can we move it to Friday at 10am?", "them: Regrettably Ana must cancel Friday's meeting altogether."])).toBe("");
    // both are at 3
    expect(said("them: Can we move it to Friday Oct 30 at 3pm?", "them: Scratch 3pm! Keep Thursday.")).toBe("saved #1");
    expect(said("them: Can we move it to Friday Oct 30 at 3pm?", "them: Please cancel our 3pm.")).toBe("unsure #3");
    // another meeting asked for and taken back leaves the first
    expect(said("them: Can we also meet Friday Oct 30 at 5pm?", "them: Scratch Friday, sorry.")).toBe("saved #1");
  });
  it("is told by its weekday and clock, whatever else the mail says and however far its clocks changed (Astra's review)", () => {
    expect(said("them: Can we move it to Friday Oct 30 at 10am?", "them: Confirmed for Friday at 10am. Thanks for this!")).toBe("moved 10-30 10:00 #3");
    const ny = (...texts: string[]) => {
      const messages = ["Can we meet Thursday Nov 5 at 3pm?", ...texts].map((text, i) => ({ id: i + 1, from: "them@example.org", mine: text.startsWith("me: "), others: 0, sentAt: start + i * 3_600_000, text: text.replace(/^me: /, "") }));
      const read = conversationScheduling(messages, { zone: "America/New_York", events: [{ messageId: 1, startMs: Date.UTC(2026, 10, 5, 20), updatedMs: start }] });
      return read?.kind === "moved" ? read.options.map((p) => new Date(p.startMs).toISOString().slice(5, 16)) : read?.kind;
    };
    expect(ny("Can we move it to Friday Nov 6 at 10am?", "Confirmed for Friday at 10am.")).toEqual(["11-06T15:00"]);
    expect(ny("Can we move it to Friday at 10am?", "me: Friday works")).toEqual(["10-23T14:00", "11-06T15:00"]);
  });
  it("the time turned down is never the new one (Astra's review)", () => {
    for (const clock of ["4pm", "3pm"]) expect(said(`them: Can we move it to Friday at 10am instead of Thursday at ${clock}?`)).toBe("moved 10-23 10:00, 10-30 10:00 #2");
    expect(said("them: Can we push it to Friday at 10am instead of Thursday at 3pm?")).toBe("moved 10-30 10:00 #2");
  });
  it("takes back no more, and no less, than it says (Astra's second look)", () => {
    const FRIDAY = "them: Can we move it to Friday Oct 30 at 10am?";
    expect(said(FRIDAY, "them: Scratch Friday. Cancel Thursday too.")).toBe("unsure #3");
    // what it keeps is not the event
    expect(said(FRIDAY, "them: Cancel Friday's meeting altogether. I'll keep you posted.")).toBe("unsure #3");
    expect(said("them: ¿Podemos moverlo al viernes 30 de octubre a las 10am?", "them: Cancela la reunión del viernes. Te mantengo al tanto.")).toBe("unsure #3");
    expect(said(FRIDAY, "them: Cancel Friday's meeting, let's keep Thursday.")).toBe("saved #1");
    expect(said("them: ¿Podemos moverlo al viernes 30 de octubre a las 10am?", "them: Cancela lo del viernes, mantenemos el jueves.")).toBe("saved #1");
    // the user's own ask, taken back by the user
    expect(said("me: Can we move it to Friday at 10am?", "me: Scratch 10am! Keep Thursday.")).toBe("saved #1");
    expect(said("me: Can we move it to Friday at 10am?", "me: Please cancel Friday's meeting altogether.")).toBe("unsure #3");
  });
  it("a zone the mail names is the one its weekday and clock are in (Astra's second look)", () => {
    expect(said("them: Can we move it to Friday Nov 6 at 10am ET?", "them: Confirmed for Friday at 10am ET.")).toBe("moved 11-06 09:00 #3");
  });
  it("a day turned down with its clock is offered by no one (Astra's second look)", () => {
    for (const ask of ["¿Podemos moverlo al viernes en vez del jueves a las 4pm?", "Can we move it to Friday instead of Thursday at 4pm?", "Could we do Friday instead of Thursday at 4pm?"]) expect(said(`them: ${ask}`)).toBe("unsure #2");
    expect(said("them: Instead of Thursday at 3pm, could we do Friday Oct 30 at 10am?")).toBe("moved 10-30 10:00 #2");
    expect(said("them: Can we do instead Friday Oct 30 at 4pm?")).toBe("moved 10-30 16:00 #2");
  });
  it("the second of two weeks is a pick", () => {
    expect(said("them: Can we move it to Friday at 10am?", "me: The second one works")).toBe("moved 10-30 10:00 #3");
  });
});
