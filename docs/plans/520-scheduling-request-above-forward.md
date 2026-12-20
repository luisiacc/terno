# Plan 520: a request written above a forward offers the forwarded time

## The request

> yes go ahead, start with the stale line

This is item 5 of the test team's fourth round (`/tmp/terno-scratch/511/round4-Xwdx/report.md`): "A forwarded request with the ask above the forward is missed." Rhea, Elena, Jon and Lin reported it. The check asked for: "Can you join this one?" above a forward with one time offers that time.

## What exists

`Scheduling.read` (`packages/backend/src/scheduling.ts`) reads each message's own words (`writtenText`), with no history and no signature. A forward's header (`FORWARD`: "Forwarded message", "Original Message", "Mensaje reenviado" …) ends those words. So the rules read only the words above the forward:
- "Can you join this one?" has no time, so the line says nothing.
- With AI on, the whole text goes to `unclear()` and to the model, which reads the forward too, but not reliably.

The testers' forwards (round 4's `emails.json`), with what the forwarded words alone give (`findTimes`, read from the forward's date):

| Above the forward | Forwarded | Header date | One time? |
|---|---|---|---|
| "Can you join this one?" (Rhea) | "Let's meet Friday, October 23 at 1pm for an hour." | none | yes |
| "Can you join this call on my behalf?" (Elena) | "Could we meet Friday at 11am for 30 minutes?" | none | yes |
| "Looping you in — can you join this one?" (Maya) | "confirmed for Thursday, October 29 from 3:30 PM to 4:30 PM CDMX (9:30 PM GMT …)" | yes | yes, the same instant twice |
| "Sofi, te reenvío esto, ¿puedes sumarte?" (Sofia) | "Quedamos el viernes 23 de octubre de 4:00 a 5:00 pm" | yes | yes |
| "Dev - pls sort. J" (Dev) | "can offer Monday, 2 November at 1:00 p.m." (`readScheduling` reads no offer here; `findTimes` finds the time) | yes | yes |
| "FYI only, no need to attend." (Elena), "FYI only" (Omar) | a time | — | nothing is asked: no line |
| "can you join the follow-up Monday at 11am?" (Jon), "Can you lock her … Wed 2–6?" (Lin) | other times | — | their own time is read already, and the forward isn't looked at |

## Design

1. **What counts as a forwarded request.** The message:
   - isn't the user's, a list's or a copy;
   - forwards something (`FORWARD`);
   - asks the user in its own words to take part: "can you join / attend / make / cover / sort …", "please join", "are you free", "on my behalf", "¿puedes sumarte / venir / asistir?", "te apuntas";
   - names no time of its own and offers, settles, moves or calls off nothing.
2. **The forwarded words.** They are the text after the forward's header, with the header's lines (From, Date, Subject, To, Cc, Sent, De, Fecha, Asunto, Para, Enviado) taken off. `writtenText` then takes off their signature and any history. The forwarded words are kept on the message (`ScheduledMessage.forwarded`), and only for a message that forwards.
3. **Exactly one sure time.** `findTimes` of the forwarded words must give exactly one clock time: sure, not all-day, and not an edge ("after 3"). The same instant said twice, as in "3:30 PM CDMX (9:30 PM GMT)", is one time.

   The words may be older than the forward. "Tomorrow" or a weekday already past would then be read from the wrong day. So the time is read a second time, from two days before the forward, and it counts only when both reads agree. "Friday, October 23" and "Friday at 11am" agree; "tomorrow at 10" doesn't, and offers nothing. Silence over a wrong time.
4. **Offered on the forwarding message.** It is a `proposed` time on the message that forwarded it, from its sender. Its length is the one the forwarded words give ("for an hour", "4:00 a 5:00"), or the default. "Yes" in a reply goes to the person who asked.
5. **The rules decide it, in `readConversation`** (core). The backend only fills in `forwarded`. `unclear()` then finds the forward's time among those read, so the AI isn't asked about something the rules settled.
6. `FORWARD` moves to core, beside the reading of the forwarded words (`forwardedWords`), and the backend imports it.

## Tests

- **`packages/core/src/scheduling/conversation.test.ts`:**
  - each tester's case above: Rhea, Elena, Maya, Sofia and Dev offer their one time; the two FYIs and a "Thanks" offer nothing;
  - two times in the forward: nothing;
  - "tomorrow at 10" forwarded: nothing;
  - the user's own forward, or a copy: nothing;
  - its own time wins over the forward's.
- **`packages/core/src/scheduling/forward.test.ts`:** `forwardedWords` drops the header's lines in English and Spanish and with an Outlook "Original Message"; text with no forward gives null.
- **`packages/backend/src/scheduling.test.ts`:** a delivered forward with a header gives the line on the forwarding message, and `unclear` is false.
- **`apps/web/e2e/scheduling.spec.ts`:** a "Can you join this one?" forward shows the line with its time, and Add adds it.

## Performance

One extra `findTimes` pass, two at most, for a message that forwards and asks, over at most 8 kB of its text. There is no new store read. The scheduling perf gate (`scheduling.perf.test.ts`) covers `readConversation`.

## Out of scope

- **"can offer Monday … at 1:00 p.m." read as an offer outside a forward.** That is a wording gap (item 7).
- **Several times in a forward** ("any of these?") offered as a choice. Who is asked to choose is unclear, so nothing is offered.
- **The header's date as the clock for the forwarded words.** The two-reads check covers the wrong-day risk without parsing headers.
