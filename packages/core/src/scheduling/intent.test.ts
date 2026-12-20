import { describe, expect, it } from "vitest";
import { readScheduling, type TimeOption } from "./intent";

// the acceptance corpus of plan 511 (Astra's review): Monday, October 26, 2026, 9:00 in New York
const zone = "America/New_York";
const sentAt = Date.UTC(2026, 9, 26, 13, 0);
const f = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
const day = (ms: number) => {
  const p = Object.fromEntries(f.formatToParts(ms).map((x) => [x.type, x.value]));
  return `${p.month}-${p.day} ${p.hour}:${p.minute}`;
};
const one = (t: TimeOption) => day(t.startMs) + (t.endMs ? `–${day(t.endMs).slice(6)}` : "");
/** what it does, in a line */
function read(text: string): string {
  const r = readScheduling(text, { sentAt, zone });
  return [
    r.cancels && `cancels${r.cancels.at ? ` ${day(r.cancels.at.startMs).slice(0, 5)}` : ""}`,
    r.moves && `moves ${r.moves.from ? `${day(r.moves.from.startMs)} ` : ""}to ${one(r.moves.to)}`,
    r.settled && `settled ${one(r.settled)}`,
    r.accepts && `yes${r.accepts.nth !== null ? ` #${r.accepts.nth + 1}` : ""}`,
    r.declines && "no",
    r.proposes.length && `asks ${r.proposes.map(one).join(", ")}`,
  ].filter(Boolean).join("; ");
}

describe("what an email does with a time", () => {
  it.each([
    ["Can we meet Thursday at 3 PM to review the designs?", "asks 10-29 15:00"],
    // one still ahead, and the one after: it doesn't say which
    ["Can we meet next Thursday at 3 PM?", "asks 10-29 15:00, 11-05 15:00"],
    ["Got 20 minutes tomorrow at 10am?", "asks 10-27 10:00–10:20"],
    ["Are you free Wed 14:30?", "asks 10-28 14:30"],
    ["Could we do one of these instead?\nAmerica/New_York\nFri, Oct 30, 9:00 – 9:45 AM\nFri, Oct 30, 1:00 – 1:45 PM", "asks 10-30 09:00–09:45, 10-30 13:00–13:45"],
    ["Friday at 3pm?", "asks 10-30 15:00"],
    ["¿Puedes el viernes a las 10 am?", "asks 10-30 10:00"],
    ["¿Podríamos tener una llamada el viernes a las 10 am?", "asks 10-30 10:00"],
    ["¿Puedes reunirte con nosotros el viernes a las 10 am?", "asks 10-30 10:00"],
    ["Is the call still on for Friday at 10am?", "asks 10-30 10:00"],
    ["Some times that work (PT):\n- Wed 10:00 AM\n- Fri 1:00 PM", "asks 10-28 13:00, 10-30 16:00"],
    ["Coffee Friday at noon?", "asks 10-30 12:00"],
    ["Let's talk Thursday from 3 to 4 pm.", "asks 10-29 15:00–16:00"],
    ["Can you do Tue 2 PM or Wed 11 AM?", "asks 10-27 14:00, 10-28 11:00"],
    ["Thursday at 3 or 4 pm for our call?", "asks 10-29 15:00, 10-29 16:00"],
    ["Would Thursday at 4 PM PT work for you?", "asks 10-29 19:00"],
    ["Can we talk Thursday at 11 PM PT?", "asks 10-30 02:00"],
    ["¿Nos vemos mañana a las tres de la tarde?", "asks 10-27 15:00"],
    ["¿Te sirve el jueves a las 15:30?", "asks 10-29 15:30"],
    ["¿Podemos hablar el miércoles de 14:00 a 14:30?", "asks 10-28 14:00–14:30"],
    ["¿Le queda bien el viernes a las 9 a. m.?", "asks 10-30 09:00"],
    ["¿Martes a las 10 am o jueves a las 4 pm para la entrevista?", "asks 10-27 10:00, 10-29 16:00"],
    ["Thursday won't work. How about Friday at 10 AM?", "no; asks 10-30 10:00"],
    ["Any of these work for you?\n\n- October 29 at 9 AM\n- October 30 at 11 AM", "asks 10-29 09:00, 10-30 11:00"],
    ["October 29 at 9 AM\nOctober 30 at 11 AM\n\nLet me know which one works best for you.", "asks 10-29 09:00, 10-30 11:00"],
    ["How about Friday at 10 AM instead?", "moves to 10-30 10:00"],
    ["Can we meet next week, Thursday October 29 at 3 PM, to go over the designs?", "asks 10-29 15:00"],
    ["Mejor el viernes a las 10 de la mañana.", "moves to 10-30 10:00"],
    ["Here are some times that work on our side:\n- Tue Oct 27, 10:00 AM\n- Wed Oct 28, 2:00 PM\n- Thu Oct 29, 4:30 PM", "asks 10-27 10:00, 10-28 14:00, 10-29 16:30"],
    ["Tuesday Oct 27 at 10:00 AM\nWednesday Oct 28 at 2:00 PM\n\nWould either of those work for you?", "asks 10-27 10:00, 10-28 14:00"],
    ["Do you have time for a quick call on Wednesday? I can do 11am or 2pm.", "asks 10-28 11:00, 10-28 14:00"],
  ])("a proposal: %s", (text, expected) => expect(read(text)).toBe(expected));

  it.each([
    ["Your appointment is confirmed for October 29 at 10:15 AM.", "settled 10-29 10:15"],
    ["Su cita quedó confirmada para el 30 de octubre a las 11:00 a. m.", "settled 10-30 11:00"],
    ["Your table for 4 is booked for Friday at 8:30 PM.", "settled 10-30 20:30"],
    ["Your appointment is Thursday at 3 PM. Please arrive at 2:45 PM.", "settled 10-29 15:00"],
    ["Great, see you Thursday at 3 PM!", "settled 10-29 15:00; yes"],
    ["Dale, nos vemos el jueves a las 3 p. m.", "settled 10-29 15:00; yes"],
    ["Works for me!", "yes"],
    ["Sounds good, talk then", "yes"],
    ["Perfecto, ahí nos vemos", "yes"],
    ["El segundo me sirve.", "yes #2"],
    ["The first one works for me, thanks!", "yes #1"],
  ])("settled or agreed: %s", (text, expected) => expect(read(text)).toBe(expected));

  it.each([
    ["Can we move our call from Thursday at 3 PM to Friday at 10 AM?", "moves 10-29 15:00 to 10-30 10:00"],
    ["¿Podemos pasar la reunión al viernes a las 10 de la mañana?", "moves to 10-30 10:00"],
    ["Something came up, can we push our meeting to Wednesday at 4pm?", "moves to 10-28 16:00"],
    ["Se canceló la cita del jueves a las 3 pm.", "cancels 10-29"],
    ["I have to cancel our call tomorrow, sorry!", "cancels 10-27"],
  ])("a change: %s", (text, expected) => expect(read(text)).toBe(expected));

  it.each([
    "Please send the deck by Thursday at 3 PM.",
    "We shipped it Tuesday at 2 PM.",
    "Our office is open Friday from 9 AM to 5 PM.",
    "If we met Friday at 3 PM, we'd miss the train.",
    "Are you free at 4 PM?",
    "Let's meet 11/12 at 3 PM.",
    "Can we talk Thursday at 3 PM CST?",
    "Join our free webinar Thursday at 3 PM!",
    "La entrega vence el viernes a las 17:00.",
    "¿Hablamos mañana por la mañana?",
    "La clínica abre el martes a las 8 a. m.",
    "El vuelo salió ayer a las 16:00.",
    "Gracias, lo reviso.",
    "¿Podemos reunirnos el jueves a las 7?",
    "Deploying the new build Friday at 9 PM, expect a short outage.",
    "You can cancel any time before Friday at 5 PM for free.",
    "The report covers Monday at 9 AM through Friday at 5 PM.",
    "Your package arrives Thursday between 2 PM and 4 PM.",
    "I moved the files to the shared folder.",
    // Astra's review: a no on the change itself, an edge of a stretch, and something else asked for at a time
    "Please don't cancel our meeting.",
    "¿Podemos no cancelar la reunión?",
    "Don't move our meeting to Tuesday at 3 PM.",
    "No muevas la reunión al martes a las 15:00.",
    "Can we meet Tuesday after 3 PM?",
    "Can we meet Tuesday from 3 PM onwards?",
    "Could we talk Wednesday at 3 PM or later?",
    "¿Nos vemos el martes después de las 3 de la tarde?",
    "Can you send me the report on Friday at 2pm?",
    "¿Puedes enviar el informe el martes a las 15:00?",
    "Did the invoice go out Friday at 2pm?",
  ])("nothing: %s", (text) => expect(read(text)).toBe(""));

  it.each(["I can't meet Thursday at 3 pm.", "No puedo el jueves a las 15:00.", "Thursday at 3 PM is no longer available."])("only a no: %s", (text) => expect(read(text)).toBe("no"));
});
