# Plan 522: a change lands on the event it changes, once

## The request

> yes go ahead, start with the wrong Friday

These are problems 1 to 4 of the test team's fifth round (`/tmp/terno-scratch/511/round5-Nk2K/report.md`), all reproduced:

1. **A moved event can land a week off.** "can we push the recce to fri 9ish?", about a Thursday Oct 29 event, written Thursday Oct 22: Oct 23 in 6 of 17 runs, else Oct 30.
2. **Confirming a move adds a second event.** The move wasn't pressed yet; "Confirmed for Friday Oct 30 at 10am" then offers Add, and both events stay.
3. **Add is still offered after the sender calls it off.** "Actually hold on — just saw leadership moved our Monday review, so scratch 1:30pm! Don't put it on the calendar yet, I'll send new times next week."
4. **After Update the line says "Reading the newest reply…" for 2 to 3 s**, with nothing new to read, and every keyboard shortcut is dead meanwhile.

## What exists, and why each happens

1. `find-times.ts` `placed` reads a bare weekday as the next one after the mail, unless the event is more than 7 days ahead (`far`), where it offers both. The recce is exactly 7 days ahead, so the rules say Oct 23, *surely*. `unclear` sees a time a day or more before an event over 6 days ahead and asks the AI, which answers Oct 23 or Oct 30 from one run to the next. `settle` marks either "Check the time". Nothing decides.
2. `readConversation` takes a confirmation as a yes only from the other side (`answers`), so the asker's own "Confirmed for…" is a new `agreed`; `withEvents` finds no event at that time and says `event: null`, which is Add. The AI's path has the same hole: `validate` turns an "offer" at another time for a named event into a change, but not an "agreed".
3. `OFFERS` has `hold(s|ing)?` for "holding Tuesday at 3", and "hold **on**" matches, so the message offers 1:30 again. `scratch` is no word for calling off either.
4. Update sets the event from the message (`sourceMessageId`) and moves it. Read again, the event's new time makes the rules' reading of the same words differ, `unclear` says yes, and the AI's kept reading isn't found because the key holds the event's times and `updatedMs`. The dead keys are Base UI's: a `focusableWhenDisabled` button calls `preventDefault` on every key but Tab while disabled, and the window's shortcuts skip handled keys.

## Design

### 1. A weekday in a change is worked out from the event (core)

One function in `find-times.ts` says which day a bare weekday ("fri", not "Friday 30", "next Friday", "tomorrow") means in words about an event at `near`. `next` is the first such weekday after the mail (as now), `theirs` the one nearest the event (`weekOf`, as now).

- The words say which way (**later**: push, postpone, delay, put/push back, aplazar, posponer, atrasar, retrasar; **earlier**: bring/move forward, adelantar): the first such weekday after the event, or the last one before it that is still ahead of the mail. One day, sure.
- The message turns down the event's own day by name ("cant do thurs 3pm, fri 10 ok?") and `theirs` is one or two days after it: `theirs`. One day, sure.
- `next` and `theirs` are the same day: that one, sure (as now).
- Else it can be either: both are offered, sooner first, each with its own Update. This is what the `far` rule does today past 7 days; the 7-day limit goes.

"mill shoot moved to Sunday 7–10am" (no question in it) offers both too, instead of only `touches`.

The AI's path uses the same function: for a change of a known event, when the quoted words name the reading's weekday bare, its day is replaced by the rule's one or two. So a model never picks the week. `unclear`'s and `settle`'s "a day before the event it moves" clauses (plan 515) go: they asked the model exactly this.

### 2. A confirmation of a move is the move (core, ai)

- `readConversation`: while a move is open, or was the last word, a settled time that isn't the event's present one is `moved` (answered, from the same `from`), whoever says it.
- `validate`: "agreed" that names an event and gives another time is a change, as "offer" already is.
- A confirmation in a conversation with an event and **no** move asked for stays `agreed` with Add: it may be a second meeting. The report's check is met for a proposed move; the wider rule would replace a first meeting with a second.

### 3. Called off before it's saved (core)

- "hold on", "hold off", "hold up" offer nothing.
- "scratch" + a day, a clock or a meeting's name calls it off; "scratch that", "from scratch" don't.
- What's left ("Don't put it on the calendar yet") already declines, and takes the offer back.

### 4. A press leaves nothing to read (core, backend, ui)

- `unclear`: when an event was made or last set from the newest message that isn't the user's, the user has dealt with it: false.
- `withEvents`: what an older message said than the one the event was set from is old news: `saved`. Without it, an older offer could come back in place of the AI's reading.
- The reading's key holds what the AI is told of an event (title, times, all day), not `updatedMs`: Undo finds the reading it had.
- `Button`: while disabled and focusable, a key it has no use for is left alone (`preventBaseUIHandler`); Enter and Space stay swallowed. This fixes the shortcuts for every such button, a real newer reply's wait included.

## Tests

- `corpus.test.ts`: the recce at 6, 7, 8 and 14 days ahead; both directions, English and Spanish; the day turned down by name; both offered; dated and "next" weekdays unchanged; the confirmation by the asker, by the other side, at a third time, at the event's own time, and with no move open; "hold on", "scratch 1:30pm", "scratch that", "from scratch", "holding Tuesday at 3".
- `unclear.test.ts`, `view.test.ts`: the reading's day by the rule; nothing unclear after a press; an older offer doesn't come back.
- `ai/scheduling.test.ts`: "agreed" at another time for an event.
- `backend/scheduling.test.ts`: Update of an AI-read change, then read again: no second call; Undo: none either.
- `ui/button.test.tsx`: ⌘2 on a disabled focusable button isn't prevented; Enter and Space are.
- `e2e/scheduling.spec.ts`: after Update, the line is "In your calendar" and a shortcut works.
- The free rules-only eval (218 cases) and one paid run with Luna (about $0.10): no worse than before. The four reproductions, run again.

## Perf

No new model call; fewer than before. One extra pass over a message's few sentences. `scheduling.perf.test.ts` covers it.

## Out of scope

Problems 5 to 13 of the round's report.

## Revisions after the Codex review

Astra read the plan against the code (12 points). Where these differ from the design above, these hold.

1. **A confirmation is the move only when it names a time offered for it** (its weekday and clock; its date too, when it says one). "Separately, dinner is confirmed for Saturday" stays a time of its own, with Add. A confirmation at a third time stays Add too: it can't be told from a second meeting.
2. **The event's own weekday is its own day**, as now: "push Thursday's meeting back to Thursday at 4pm" never crosses a week. The new rule is for the other six.
3. **Turning Thursday down doesn't settle which Friday.** That exception goes: "cant do thurs 3pm, fri 10 ok?" offers Oct 23 and Oct 30, the same on every run. An answer that names only the weekday ("Friday works") picks neither.
4. **After a press** (points 4 to 6), `withEvents` stays as it is: its test that an event from a later message leaves an earlier move alone holds. Instead the backend looks for the event made or last set from the newest message that isn't the user's. `withEvents` already says "In your calendar" for it whatever that message is read as (`own`), so an AI reading changes nothing and isn't asked for; an older message's offer doesn't show in its place. That is also so after the user edits the event by hand, as now. A message that arranges two things shows only the first after its Add, as now: out of scope.
5. **Both weeks keep the end** the mail gives ("7–10am").
6. **The AI's path** reads the way and the weekday from the sender's whole message, not only the quote. Where the message doesn't name the reading's weekday, plan 515's doubt stays.
7. **"delay … to", "retrasar/atrasar … al"** count as a move. "Move forward" and "push forward" say no direction.
8. **Only a message that changes something** (moves, turns down, "instead") is read this way: "Can we also meet Friday at 5pm?" isn't, nor are drafts and forwards.
9. **"Scratch 1:30pm! Keep Thursday"**, of a replacement still open, takes back the replacement: the event stays "In your calendar". Of several times offered, the others stand.
10. **The button:** a handler passed as a prop isn't called while Base UI's button is disabled. One on the rendered element is, and runs first; `Button` uses that, with a test on the real primitive.
11. "agreed" for a named event at another time, from the AI, is a change to check, never a sure one.

## Code review

Astra read the code (8 findings, all taken; each has a test that fails without its fix, in `corpus.test.ts` and `unclear.test.ts`).

1. **An ask taken back offered to remove the event it left alone.** "Scratch Friday! Keep Thursday" was a cancellation unless it named the ask's date. Now the ask is matched by whatever the message gives: its date, its weekday or its clock. The event stays, or what they had settled on when nothing is saved.
2. **When both are at that clock** ("cancel our 3pm") it doesn't say which: a change to check. "Keep Thursday" says.
3. **"Friday instead of Thursday at 4pm"** offered Thursday. The new time is found first, then its week.
4. **A confirmation with a "this" anywhere in it** ("Thanks for this!") counted as dated and gave Add. What a time was read from is now told by its reading (`MailScheduling.loose`), not looked for in the whole message.
5. **Weekdays and clocks are compared in the zone**, not a week's milliseconds apart: an hour changes in between.
6. **The AI's day moved to a weekday from another sentence** ("the Friday deadline. Can we do tomorrow at 9?"). Only the sentence it quotes, and the one before for the direction; "tomorrow" stays the model's.
7. **Withdrawing a weekday that could be two weeks** left the other week open. Both go.
8. **A withdrawal the rules read** was still sent to the AI. It isn't.

Two cases of the eval (218) showed what the first fix got wrong, and it was narrowed:

- An offer the event was made from isn't open any more, wherever the user then put it: calling it off is a cancellation.
- "She must cancel Friday's meeting altogether", after asking to move it there, may be all of it. Only "scratch", "forget", "never mind" and the like take the ask back; "cancel" is a change to check.

### Second look

Astra checked the fixes and found five more, three of them older than this plan. All taken, with tests that fail without them.

1. **"Scratch Friday. Cancel Thursday too."** showed nothing. A message that calls off more than one thing (`cancels.more`) is a change to check.
2. **"I'll keep you posted", "te mantengo al tanto"** counted as keeping the event. What's kept must be named: a day, the original, the meeting.
3. **The user taking back their own ask** was offered to remove the event. It stays.
4. **"Confirmed for Friday at 10am ET"** is compared in Eastern time, not the reader's: the week the clocks change apart, it was Add on another Friday.
5. **"Friday instead of Thursday at 4pm"** offered Thursday. A time said after "instead of", "rather than", "en vez de" is never offered; with no clock left for the new day, it's a change to check.
