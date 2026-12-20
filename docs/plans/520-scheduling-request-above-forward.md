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

## Revisions after the Codex review

Astra (gpt-6.3-astra) made 12 points. These revisions replace the Design above where they differ.

1. **The forward's own date is the clock** (point 1). Two reads two days apart can't tell an old Friday from the next one. Instead:
   - The header's Date or Sent line is read with `findTimes` from 60 days before the forward, and the forwarded words are read from that date.
   - With no header date, only a time with an explicit date counts: it must read the same from the forward's date and from eight days before. So "Friday at 11am" with no header offers nothing, and Elena's case is no longer expected to.
   - A time already past at the forward's date offers nothing.
2. **One split, at a forward marker that isn't quoted** (point 2). `forwardParts` splits the text at the first marker line that doesn't start with `>`. The words above it and the words below it are each cleaned by `writtenText`.
3. **The time's own sentence** (points 3 and 5). `findTimes` runs on the cleaned forwarded words with their own sentences. The sentence that holds the time must not be:
   - past (`notAMeeting`);
   - a deadline or opening hours;
   - tentative: maybe, tbc, tbd, tentative, pencil, quizás, tal vez, provisional.

   `readScheduling` of the forwarded words must find no cancellation, decline or move. "Friday at 11am is cancelled" offers nothing.
4. **What counts as one time** (point 4). A time counts only if it is sure, has a clock, and is not all-day, a window, an edge or one of two readings (`or`). The same start said twice is one time only when the ends agree. The time keeps its end and its zone.
5. **A narrower ask** (point 6). It must ask the user to join, attend, come, make it or be there:
   - "can/could/would you … join/attend/come/make it/be there/sit in";
   - "please join/attend/come";
   - "join us/me/this/the call/the meeting";
   - "are you free/available for/to";
   - "¿puedes/podrías/quieres … sumarte/unirte/asistir/venir/estar";
   - "te sumas/unes/apuntas".

   "Please sort", "can you make slides" and "on my behalf" alone don't count, so Dev's "pls sort" offers nothing. Mail from a machine offers nothing, and neither do own words with any day or clock in them (`DAYISH`, or a `findTimes` hit).
6. **Its own length** (point 7). The end is the forwarded range's end, then the length the forwarded words give, then the default. It is never inherited from an earlier meeting.
7. **A fresh offer** (point 8). The forward's time becomes the open offer, and it is registered in `named` and `known`. It never goes into `r.proposes`, where `pick()` would take it as a yes to an earlier offer at that time. A later yes to it is agreed.
8. **`unclear()` sees the cleaned words** (point 9). For a forwarding message, `whole` is the words above the forward plus the forwarded words, without the header, so the header's timestamps aren't times left unread. The AI is still told the raw text, header date included, which is its clock. The test runs with AI on and allowed.
9. **Plan 515 and events** (points 11 and 12) are tested:
   - an unread reply after a recognized forward is quoted;
   - a forward whose time an event already has is saved, not offered again;
   - a forward at another time is offered and never updates the event;
   - Yes goes to the forwarder, at the forwarded time and zone.

Not taken: **point 10**, holding an AI offer to the sender's own words. It would also catch readings plan 514 made right, and here the AI sees the header date the rules would need. A relative forwarded time stays the AI's to read where AI is on, as since plan 514.

## What the code review changed

Astra's code review made 10 findings, all fixed. Each fix has a regression test in `forward.test.ts`, or in the perf gate for the scan, and each test fails without its fix.

1. **A header date after the forward is no clock**: past a 10-minute skew, it is read as none.
2. **No header, no date far ahead.** A forwarded time more than 90 days ahead offers nothing, so "October 12" isn't taken for next year's.
3. **Every time it names must be the one time, said plainly.** An unsure other, a window, "after 3" or a day on another date means nothing is offered. The check runs on all of them before any is left out.
4. **The header ends at its blank line.** Only a blank line before any header line (Apple's "Begin forwarded message:") is skipped. The header is looked for in its first 12 lines.
5. **Tentative anywhere in what's forwarded** offers nothing. `findTimes` names a time said twice only once, so a later "is tentative" wasn't seen.
6. **A header in another zone is no clock** for "tomorrow".
7. **The ask is narrower.** "Please do not join", "no need to come" and "I will join" don't count, and neither do "go" or "come over". The bare "join this" pattern is gone.
8. **The marker must stand alone on its line**, so "Original message attached for reference." is no forward.
9. **A forwarded meeting's length carries on** to a later move. It is reset only when the forward gives none.
10. **The header scan is linear.** A perf case covers a forward with 7,800 blank lines after its marker.

The scorer (`scripts/ai-real/scheduling-score.ts`) now reads messages through the same `scheduledWords` as the backend. On the 218 eval cases the rules alone give the same marks and the same `unclear` as before (161 right, 4 asked, 46 missed, 7 wrong), so the AI path is unchanged and nothing was spent. The eval corpus has no forwards with an ask.
