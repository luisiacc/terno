# 511. Scheduling where the email is

> we said this, lets make a plan for this, groom the plan with astra and neon for how it would better work and make it work nicely. after you're done, get our calendar team tester to test that functionality with multiple ways they have to write and receive emails and give feedback once implemented, then take action on that feedback on what makes sense

"This" is the recommendation the owner quoted: a quiet contextual action above a message that names a time ("can we meet next Thursday at 3 PM to review the new designs?"), saying the day, whether you're free or what's in the way, with **Add to calendar** and **Suggest another time**. It also covers several proposed times, rescheduling, cancellations, and reservations and flights. Detection is in three stages: local words, what What matters already read, then JEV for the unclear ones, under the user's AI and privacy settings.

## What exists

| Piece | Where | Use here |
| --- | --- | --- |
| One line above a message's body | `InvitationCards` in `apps/web/src/components/reader.tsx`, shared logic in `packages/client/src/invitations.ts` | the place, the look and the engine's shape (watch, one read a conversation, versioned) |
| Words to an instant, English and Spanish, DST-safe | `packages/core/src/time-phrase.ts` (`parseWhen`, whole span only) | reads each span the finder cuts out |
| Days and clocks a mail names | `dated-days.ts`, the zone helpers in `today-items.ts`, `zone-clock.ts` | "4 PM PT", "15:00 CET" |
| Conflicts and free times | `packages/client/src/calendar/availability.ts` (`conflictingEvent`, `freeTimes`, coverage, Spaces) | "You're free", the event in the way, "can't tell" |
| An event made from an email | `apps/web/src/calendar/from-mail.ts`, `MailDestination`, `sourceMessageId` on the event | prefill, the account's calendar, the link back |
| Suggest times in a reply | `find-time.tsx`, `free-times.ts` | Suggest another time |
| Dated events read by AI | `dated.ofThread` rows of kind `event` (plan 204) | reservations, flights, appointments, no new request |
| One JEV question with a text-model fallback | `packages/ai/src/file-ask.ts`, `packages/backend/src/file-ask.ts` (plan 434) | the unclear cases |

JEV picks among fixed options and reports a probability. It writes nothing, so it can't extract a date. It can only say which of the times found locally is meant, and what the mail does with it.

## What the user sees

One line above the message it's about, in the invitation line's place and with its look. Never two lines for one thing: an invitation's line wins over it.

- **A proposal.** `📅 Thu, Oct 29 · 3:00 – 4:00 PM   You're free`  **Add to calendar** · **Suggest another time**. Busy: `Overlaps Brand review, 3:00 – 4:00 PM` in place of "You're free". When a calendar couldn't be read: no claim at all, never "free".
- **Several times.** Each is a row with its own state; a pick adds that one. Nothing is added by itself.
- **An agreed time.** "Works for me" (theirs or yours) after a message with one open time is that time, so the line sits on the latest message and says the time it's about.
- **Added.** The line becomes `In your calendar · Thu, Oct 29, 3:00 PM` with **Open**. It survives reload, because it's read from the event's link to the conversation.
- **A move.** The conversation already has an event and a later message gives a new time: `Moved to Fri, Oct 30 · 10:00 AM (was Thu 3:00 PM)` with **Update event**.
- **A cancellation.** `Cancelled?` with **Remove event**, only when an event is linked. Nothing to remove, nothing shown.
- **A reservation or a flight.** What matters' event row for that message: its words, its time, **Add to calendar**.

**Add to calendar** opens the event for review, as "New event from this email" does: title (the subject without Re:/Fwd:, or What matters' words), time, length (the mail's own, else an hour), the mail's meeting link, an explicitly labelled place, and the link back. The sender is offered as a guest, never invited. **Update** and **Remove** apply at once with Undo, except on an event with guests or a repeating one, which open for review with the change made in the form. Nothing is ever sent by itself.

**Suggest another time** opens the reply with Find a time on it, the asked length and day kept. What's picked goes into the draft as text.

**While writing.** A draft that names a time you're busy says so in one quiet line by the draft's controls: `Thu 3:00 PM overlaps Brand review`. Nothing when you're free, nothing about the past, and no AI.

Off where it can't be right: Spam and Trash (plan rule: spam triggers nothing), lists and bulk mail, your own unsent drafts, quoted history, a time already past, and everywhere while Calendar is off.

## Design

1. **`packages/core/src/scheduling/`, pure.**
   - `find-times.ts`: sentences to spans to `MailTime { startMs, endMs, allDay, quote, sure }`. A cheap test for a day or clock word comes first. Each span goes through `parseWhen` as of when the message was sent, in the reader's zone unless the mail names another. Ranges ("3–4 pm", "from 3 to 4"), lists ("Tue at 2 or Wed at 4", "Thursday at 3 or 4"), and lengths ("30 minutes") are read here.
   - `intent.ts`: what a sentence does with its time: propose, agree, move, cancel, decline, or only mention it ("we shipped it on Tuesday", "the deadline is Friday").
   - `conversation.ts`: the messages in order to one state for the conversation: open times, agreed, moved, cancelled.
2. **Backend `scheduling.read({ threadId })`.** Reads the conversation's own words (history and signatures out), the dated rows and the events linked to its messages, and returns views. Read when a conversation shows, never for lists, nothing stored. Linked events need a bounded lookup by source message (an index on `source_message_id` in both stores).
3. **The unclear ones.** A new AI job `scheduling`, shaped as `fileAsk`: JEV when it routes there, a small text model otherwise, never a local user's mail to JEV. Asked only when the local reading is unsure: what does this mail do (propose, agree, move, cancel, only mention) with which of these found times. One request a message, remembered for the session, under the account's AI switch and the same deadline. Below the probability bar, or with AI off, an unsure reading shows nothing.
4. **`packages/client/src/scheduling.ts`.** The engine every host shares: watching, availability of each option through `conflictingEvent`, refreshed on the `calendar` event, and what the line says.
5. **Web.** `SchedulingLine` in the reader, one row component. `from-mail.ts` grows from title-only to a prefilled draft, and `MailDestination` carries it.

## Stages

1. Core detection with a corpus of written cases, English and Spanish (this decides whether it's useful).
2. Backend read, the linked-event lookup, the client engine, the reader line for proposals, several times, agreed and added.
3. Moves, cancellations, What matters' events.
4. The AI question for unclear mail.
5. The busy warning while writing.
6. The test team, then its fixes.

## Tests and cost

- A corpus file of real-shaped mail with the expected reading, including what must stay silent. Precision first: a wrong line costs more than a missing one.
- Backend and store conformance for the lookup; client engine tests; e2e for the line's flows in both themes with axe; demo mail that shows each case.
- Detection under 2 ms for a usual message and bounded by characters; a 50k-thread mailbox adds nothing to lists; no timers, no request while idle.

## Out of scope

The phone's line (the engine is shared so it can follow), replying or accepting without the user, other people's availability beyond Find a time's explicit lookup, provider-side scheduling links, a setting of its own.

## Revisions after Astra and Neon

Both read the draft against the code. Where they agreed it changed; where they didn't, the choice and why are here.

1. **Add saves at once and Mail stays** (Neon; Astra wanted a review first). The event is private to the user, invites nobody, and has Undo and Open, so a review page costs more than it protects. It also keeps the conversation and its scroll. The editor's own autosave on leaving would have made a "review" save anyway. With no single calendar to add to, it opens in Calendar with its picker, filled in.
2. **Then the reply.** Once added, a proposal the user hasn't answered offers **Reply**, with "Thursday at 3:00 PM works for me." ready to edit. It never replaces what's typed and is never sent by itself.
3. **Busy turns the actions around.** Suggest another time comes first and Add stays as the second.
4. **No AI in this version** (both). An AI check fired by opening mail adds traffic on every conversation with a date in it. The local reading ships first and the test team measures what it misses.
5. **What matters' rows are left out** (Neon): they already show above the conversation with their own Add to calendar, so a second line would repeat them. Reservations and appointments are read from their words here, and by What matters there.
6. **30 minutes**, not an hour, when the mail says no length, so a quick call at 3:00 isn't in conflict with 3:30.
7. **Never "free" when a calendar can't be read.** One read of the calendars and one of a bounded range for all the times, with coverage checked (`conflictingEvent` doesn't check it).
8. **Guests are never filled in**: not every calendar can send invitations, and the event's editor already offers the sender.
9. **A change or a cancellation needs a linked event** in this conversation. Update and Remove act at once with Undo for a plain event of the user's. One that repeats, has guests or can't be changed opens instead.
10. **Group mail**: only in Cc, a proposal isn't the user's to answer. One person's yes isn't a group's.
11. **Automatic mail**: nothing from Promotions or Social. A list's mail shows a line only when it confirms something booked, and a sender no one reads gets no Suggest another time.
12. **A repeated clock hour** (the autumn change) and an unknown or ambiguous zone show nothing.
13. **While writing** it joins the line above Send (`BeforeSend`), last in priority, after the typing pauses. It never counts the events made from this same conversation.
14. **Several times** are short rows, each with its own state, and one Suggest another time for all.

## Found while building

- **A zone said once** ("All times ET", "(Horario de Madrid)", or the zone's name that Find a time writes above its times) is every time's zone. Read as the reader's, it would have claimed "You're free" at the wrong hour.
- **"Instead" and "mejor"** are a change when something is already arranged, and a first offer otherwise.
- **The reply's words** are the email's language and clock, not the app's.
- **The line above Send** reads the same words as the reader's line. "Works for me" alone isn't checked there: the line above the email already says what's in the way.

## Revisions after Astra's code review

Twelve findings, all fixed with a test that fails without the fix:

1. A press could mean an event the line wasn't showing yet. What's shown and what a press means are now one value, replaced whole, and the conversation is read again right before any change; anything different changes nothing and says so. This also stops an old **Add** from saving a time twice.
2. "Please don't cancel" and "don't move it" read as a cancellation and a move.
3. A change or cancellation that names its time ("from Friday at 3") is only about the event at that time; of several events, it picks that one.
4. A move keeps the event's length, and "You're free" is now checked for that length.
5. Events in another Space's calendars are neither spoken of nor changed.
6. "You're free" goes when a calendar can't be read any more.
7. "3 PM or 4 PM ET" is Eastern twice; "2pm eastern time" and "2pm pst" are read in small letters too.
8. "4 PM works for me", answering 3 PM, is another offer and never a yes. A clock alone is read on the day being talked about.
9. "After 3 PM", "from 3 PM onwards" and "3 PM or later" are edges, not meeting times.
10. "Can you send me the report on Friday at 2pm?" asks for something else.
11. The answer is never written into a forward or a pinned draft that goes to someone else.
12. Beyond the review: a mail that cancels and offers one other time is a move.

## Revisions after the test team

Eight simulated testers wrote and received email as their person would (about 200 emails, English and Spanish). Scores: Sofía, Rhea and Jon 7, Elena, Omar, Maya and Dev 6, Lin 4. Nothing was written to a calendar without a press. What they found, and what changed:

1. **Wrong times.** UTC, UK time and "16:00 London" weren't read; "dinner at 8" was a morning; "Thursday at 5", on a Thursday, was only next week's. All read now, with today's and next week's both offered when the mail doesn't say. A zone that reads two ways, or "I'm in New York this week", shows nothing.
2. **How people write**: "half past two till four", "9ish", "quick sync at 12:30?", "can do dinner Weds 28th, 7.30", a hold, either/or, someone asking for someone else, "me viene fatal". Their sentences are the corpus (`corpus.test.ts`).
3. **Changes in other words.** "An hour later", "same time Monday", "another time that day", "either is fine", "it's off". A change that can't be read for sure says **This may have changed** beside the saved event, with Open only: "In your calendar" alone was the most harmful answer.
4. **Length** said once, anywhere in the conversation, is the event's. The **place** too.
5. **Formatted mail** with no plain text is read by its lines, with its meeting link found behind Safe Links and Google's redirects. All of it on the Mac.
6. **All-day events** no longer read as busy: they're named, muted, beside the answer.
7. **Times written into a reply** say their zone by its city ("Mexico City time"), on lines of their own. Find a time opens on the evening or the weekend when the mail asks for one.
8. **The note above Send** names up to three taken times, after a shorter pause.
9. **The keyboard** stays on the line: after a press, focus is on its next button.

Left out on purpose: hotel and flight confirmations (What matters has them), a forwarded arrangement between other people, asking before adding over a taken time (the line already says so and Undo is there), and "when could you…" with no time in it (Find a time is in the composer).

### Astra's review of those fixes

Nine findings, each with a test: a clock that isn't the saved event's, or something else called off ("cancel my flight"), no longer offers Remove; a second meeting the same day is a new one, never an update; "I'll send the notes an hour later" moves nothing; "same time (London time)" counts London's own clock change; "push it back by 15 minutes" is how far, not how long; an agreed length survives a move before it's saved; "might be" and "no es" assert nothing; and splitting sentences takes bounded time.

### The second round

Lin, Dev, Elena and Omar came back with harder mail (about 170 emails): 5, 6, 6 and 7. All their wrong readings are fixed, each with its sentence in `corpus.test.ts`, and every email of both rounds was read again with the code before and after to see what else changed.

- **A weekday is the conversation's.** In a conversation about Friday, November 6, "Friday's walk is cancelled" was read as tomorrow's Friday: it hedged on the cancellation, and offered a new time on the wrong day. Another weekday there offers both weeks'.
- **No clock is guessed.** ", all London time", "hora de Madrid" and a list's shared zone are read. When a mail names another zone anywhere, a time with none beside it is never shown as the reader's. The line shows the sender's own clock too: "Tue, Oct 27, 9:00 AM · 3:00 PM London time".
- **A list keeps every time.** "Monday at 4 pm, Tuesday at 3 pm" lost the second and gave Monday the wrong hour.
- **Other cancellations** ("the hotel booking", "our review is still on") never offer Remove, and Cancelled names its event.
- **Changes** said as "10 instead of 9", "now 2-4", "start 1:30" or "bow out" are changes. One called off while a change was unanswered stays off.
- **Shifts and call times**: overnight ("Friday 11 pm to Saturday 7 am") is one time, "14-22" and "7a-3p" are read, and a call time that's stated gets a line.

Still out: all-day and several-day holds, forwarded invitations (the sender may be passing on someone else's plan), "any time Tuesday afternoon", and a meal's own length (30 minutes unless the mail says).

### Astra's last review

Eight findings, each with a test: "my other meeting" and "if we have to cancel" never offer Remove; a refused change ("I can't do 10 instead of 9") and someone else's start ("my next meeting starts at 11") never offer Update; a headcount isn't a clock; "18:00-08:00" and "10-6am" are whole nights; "pick up 2 boxes" is an errand; and "same time" looks for its zone once, however often it's said.

## The owner's review: on a card (2026-12-20)

The owner, on the screenshot: "i think this needs to be in a card otherwise people will think that's the body of the message". The line sat in the body's column, in its type, with only a hairline under it.

- It's on the reader's card (`ai-card`, the summary's, follow-ups' and dates' surface): what isn't the sender's is on that card, whether a model wrote it or not. An invitation's line had the same look and the same trouble, so both use `CALENDAR_CARD` (`ai-card.ts`).
- Its buttons are the card's outlined ones, as follow-ups' are: the grey fill would sink into the card. Where they don't fit beside the words they go under them, on the words' edge, rather than to the right.
- The reader's column is its own width again: no button's hover reaches past it now.
