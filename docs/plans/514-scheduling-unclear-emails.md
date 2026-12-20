# 514 — Scheduling in Mail: the emails the rules can't settle

The owner, on what would take the test team to 9 out of 10 (plan 511): "yes use AI for the unclear emails, get the baseline first".

## The baseline

Eight testers, new emails, the build at `719be58f2`: **6.4** on average; of 218 conversations **156 right (72 %)**, 52 missed, 9 wrong, 1 harmless. Scores: Omar 8, Elena 8, Sofía 7, Jon, Dev and Maya 6, Rhea and Lin 5. Their emails, each with the line it should get, are `scripts/ai-real/corpus/scheduling/round3.json`.

What they missed is mostly how people write ("call time 6:30am sat, wrap by 5", "recce's off", a call sheet, "pls put in diary" over a forwarded invitation, "9 is fine"). What was wrong came from a part the rules couldn't read: an offer's day in the sentence before it, so "2pm works" went on today.

## What the user sees

1. An email whose time the rules can't settle gets the same line a moment after it opens, read by the user's AI, where AI may run for its account. Nothing shows while it reads, and nothing at all when it arranges nothing.
2. When the words can be read two ways, the line says so and quotes them: **Check the time · Fri, Oct 23, 4:00 PM · “Could we meet Friday at 4 pm?”**. Its button opens the time to check, never adds it at once.
3. Any line's time can be put right before it's added or changed: the day, the start and end, and the zone, in a small panel on the line.
4. No AI, or AI off for the account: the rules, as today.

## Design

- **The AI proposes, the code decides.** A new job, `scheduling` (Luna, or Haiku where only Claude has a key; a local server's own model), returns the day, the clock and its zone as the email gives them, and a quote. Code checks the quote is in that message, the clock's hour is in the conversation, the zone and the day exist, and works out the instants. What fails is repaired once or dropped; a clock the mail doesn't hold, or a zone it only hints at, is never sure. The result is a `ConversationScheduling`, so `withEvents`, the line and every press are the rules' own: the AI changes nothing in the calendar, and a press still reads the conversation again first.
- **When it's asked** (`core/scheduling/unclear.ts`, no model): a clock in the conversation the rules made nothing of; a change they can't say how to make; a machine's mail that states a time; a later message with words that may move or end what's arranged and that the rules made nothing of; "fri" beside an event a week or more away. Never a list's mail, Promotions, Social, Spam or Trash.
- **Where they disagree** about a change's new time, the line asks.
- **`scheduling.read`** returns `{ view, unclear }`. With `unclear`, the client waits a beat (a conversation passed over with j and k asks nothing) and reads again with `ai: true`; the line shows when that's back, or the rules' when it fails. Readings are kept in memory by conversation and its messages, so a calendar change or a press asks nothing again. One request at a time per conversation, two in all, ten seconds at most.
- **What's sent**: the last six messages' text (3,000 characters each, forwarded parts included), the sender names and times, the subject, and the events already made from the conversation. Nothing else from the calendar.
- **The panel** reuses the event editor's day and time fields and its zone picker (`calendar/event-when.tsx`, moved out of the inspector).

## Faults that aren't about AI, fixed with it

1. Find a time says "No openings" when the week has an all-day event, while the line calls that day free.
2. After two changes, an older message offers the first time again, and a press makes a second event.
3. A clock alone is placed on today when the message it answers had times the rules couldn't read.
4. An event already in the calendar for what an email arranges (added by hand, or from the calendar itself) reads as a conflict: "Overlaps Dinner with Ana".
5. The keyboard's place is lost after Remove and after Undo.
6. **Reply** on a saved time starts a yes: it's called what it does.
7. The note above Send misses "11:30am my time", "el jueves a las 10" and a time after a refusal.
8. Several times with a button each: one button wraps left while the others stay right.

## Evaluation

`scripts/ai-real/scheduling.real.ts` marks a reading of each conversation as right, asked, missed or wrong. Two sets: the baseline's (the prompt was written against it) and 214 earlier sentences from `corpus.test.ts` (it wasn't; the rules were, so they score 213 there).

| Round 3 (218) | Right | Asked | Missed | Wrong |
|---|---|---|---|---|
| Rules | 161 | 4 | 44 | 9 |
| AI alone (Haiku / Luna) | 215 / 213 | 2 / 2 | 0 / 1 | 1 / 2 |
| Rules, AI where unclear | 217 / 216 | 0 | 0 / 1 | 1 / 1 |

On the earlier sentences the AI alone gets 178 (Haiku) and 179 (Luna): it takes errands for meetings and misplaces some weekdays, which the rules don't. Together they get 192 and 194, and most of the difference is the AI asking where the old answer was to say nothing ("I'm in New York this week. Can we meet Friday at 3?"). So the rules keep what they're sure of. About half the conversations that name a time are read by the AI, in 2 to 2.5 seconds, for about $0.0005 each.

## Tests

Unit: the task's checks (a quote or clock not in the mail, zones, past midnight, a flight's arrival, the event index), `unclear` on the corpus, the merge, the backend's gates (renderer only, account's switch, Spam, two at once, cached, failure falls back), the engine (dwell, a press on an AI line reads no model again). E2e with the offline model: an unclear email gets its line; a doubtful one asks, is put right and added. Perf: `unclear` in the scheduling gate.

## Out of scope

All-day and several-day holds, hotel stays, guests, holding offered times, booking links.

## Revisions after the Codex review

Astra read the plan against the code (12 points). What changed:

1. **No doubtful Remove.** A cancellation the reading isn't sure of, or one that doesn't say which event, is "This may have changed" with Open only (`settle` in `core/scheduling/reading.ts`). A change or cancellation is only sure when it names the event, the quote is in the sender's own words (not what they forward or quote), and the rules read no other new time.
2. **Evidence for a time.** The clock must be in the mail with its minutes ("4:37" isn't "4 pm"), the weekday the quote names must be the date's, an hour the clocks show twice is never sure, and an end the mail gives no clock or length for is dropped (the app's length stands in). Dates are checked by a round trip (February 30 is refused), and an end past midnight is the next civil day on its own clock.
3. **Whose switch.** The thread's account, and the account of every calendar whose events the model would be told about, must each allow AI, checked on every read, kept readings included (`Scheduling.mayAsk`). List mail is left out of what's sent; only the reader's window (renderer origin) can ask or see a reading.
4. **A press means what was shown.** `add`, `update` and `remove` take the view the line rendered; the engine compares it with what it shows and with a fresh read (title, place, link, source message, account and doubt included), and the option must be one of its own. A reading that arrives while the check panel is open makes the press do nothing.
5. **Kept readings.** In memory by account, zone, subject and the messages' ids and text lengths. Events aren't part of the key: a reading names its event by id, and its old time is that event's time when it's used, so a press (which changes the event) asks nothing again. A reading of a change made before the event existed is doubted.
6. **Abandoned reads.** The wait before asking stops when the last watcher lets go, and a reading is only asked for while someone watches. Two at once; a third makes the oldest give way (it's the one left behind). Failures aren't asked again for a minute.
7. **Mail as data.** Subject, sender names and event titles are cut, at most five events are told (more: no AI), and a title or place the model gives is kept only when it's in the mail.
8. **Fault 2 (an older message offering the first time again)**: an event changed after the message the rules settle on makes that message old news (`withEvents`' `sentAt`). Test: the test team's A2 thread.
9. **Fault 3**: a clock alone is today's only when no earlier message named a day.
10. **Faults 1 and 4** were kept apart: Find a time keeps all-day events busy, and offers "Count all-day events as free" when they're what left nothing. An event at the same time that shares a word with the title or the other person's first name is "Already in your calendar as …" with Open first; it's never updated or removed from the line.
11. **Fault 7** went to the draft reader: "my time" in the user's own words is the user's clock, "is tight … how about 1pm" offers only the second, and a short draft with one time ("el lunes a las 10") is read for it, unless it's a deadline.
12. **Faults 5, 6, 8**: focus lands on the line's next button, or the conversation when the line is gone, for a moment after a press or its Undo (`landing` in `mail-scheduling.ts`); Reply is "Reply yes"; several times share two columns, so a long status wraps its words, not its button.

Not taken: separating a forward's instruction from what it forwards in the prompt (the quote check above covers the change case); the relay records `scheduling` as its own feature without a deploy (it records unknown ones as "other").

## Evaluation after the review

The stricter checks ask the user more often and are wrong less often. Round 3 (218), rules with the AI where unclear: Luna 213 right, 3 asked, 1 missed, 1 wrong; Haiku 214 right, 3 asked, 1 wrong. The earlier sentences (214): Haiku 194, Luna 191. The rules alone, after faults 2, 3 and 7: 161 right, 7 wrong (was 9). Spend for the whole series: $2.48 of the $5 ledger.

## What the code review changed

Astra reviewed `719be58f2..73eca20dc` (12 findings). Each fix has a test that fails without it.

1. **A switch turned off before the request listened.** `SchedulingAi.ask` registers under the permission first, then looks again at every account it tells the model of (the thread's and the events' calendars'), just before sending (`scheduling-ai.test.ts`).
2. **Lists in a conversation.** A conversation with any list message isn't read by the AI at all: a reply to a newsletter still carries its subject (`scheduling.test.ts`).
3. **"Cancel Thursday's, move it to Friday at 10".** A cancellation the model reads in the same message the rules read a time in is unsure, so Remove isn't offered (`unclear.test.ts`).
4. **The check panel holds what it opened on.** It keeps the view and the option it opened with, gives them back with Done, and closes when the line's meaning changes under it (`scheduling-check.test.tsx`).
5. **Clocks.** An `am` or `pm` after the clock has to be the hour's half, the hour of "6:30" isn't "6", "6h30" isn't 6:00, and noon isn't midnight (`ai/scheduling.test.ts`).
6. **Zones.** A zone the model gives is sure only when the mail names one with the same offset at that instant. That can be a zone right after the clock ("10am Pacific"), a zone or city named anywhere ("the client in London"), or where the writer says they are. The user's own clock is sure only when no mention of that clock names another zone, and the quoted words, when they hold that one clock alone, name no other zone either ("1pm CST / 8pm BST" gives each clock its own).
7. **Ends.** An end is kept when the mail says its clock or a length that matches it ("30 minutes", "a 45-minute call", "ninety minutes", "an hour and a half"); "quick" no longer allows any end. An end the clocks show twice isn't sure.
8. **A corrected move offered again.** Update now sets the event's source message to the message that moved it, so a reread finds it already made from there, at the time read or the one the user put right (`view.test.ts`, the client's update test).
9. **Daylight-saving changes in the check panel.** A start or end the clocks skip or show twice is marked, says "The clocks change at that time that day. Pick another time." and can't be saved (e2e: New York, November 1, 1:30 AM).
10. **"Count all-day events as free" applies only to the current search.** It isn't remembered for the next search (`rememberedSearch`), and Reset clears it.
11. **Two at once.** A displaced read leaves the running set at once, and its own cleanup removes only itself (`scheduling-ai.test.ts`).
12. **Day words are whole words.** `DAYISH` no longer takes "money", "friend", "market" or "maybe", and "may" counts only beside a date (`conversation.test.ts`).

The first rerun of round 3 after these checks (Luna, the app's model) found them too strict: "45-minute" and "ninety minutes" weren't read as lengths, and "10am Pacific" and "the client in London" weren't read as zones. Each of those cases is now a test. With them fixed, round 3 with the AI where the rules are unclear gives 213 right, 3 asked, 2 missed and 0 wrong. Before the review it gave 213 right, 2 asked, 2 missed and 1 wrong. The model alone gives 210 right, 6 asked and 0 wrong. The ledger shows $1.37 of its $5 spent.

