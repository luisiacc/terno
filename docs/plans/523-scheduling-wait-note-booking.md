# Plan 523: say an email is being read, check every time a draft gives, and don't add a booking twice

## The request

> yes go ahead, start with the unclear email wait

Problems 9, 5 and 6 of the test team's fifth round (`/tmp/terno-scratch/511/round5-Nk2K/report.md`; offered to the owner as 7, 5 and 6):

- "Nothing says an unclear first email is being read." Five of eight testers. Most of the recorded misses were them looking 0.5–1.2 s after opening mail that had just arrived.
- "The note above Send still misses times." "1pm, 2pm or 3pm" is read as 3 PM only. "3:45 works for 15 min" is checked as 30 minutes and warns wrongly. "could we do 5:30pm before?" isn't checked.
- "A confirmation of something already in the calendar is a clash, with Add." When it is recognised, Add still stands beside Open and makes a second event.

## What exists

**The wait.** The engine (`packages/client/src/scheduling.ts`) publishes `reading: "ai"` for a conversation as soon as its first read says it's unclear, about 50 ms after it opens. `SchedulingLine` draws nothing without a view, so on a first open the 2–4 s pass with nothing on screen. Mail read on arrival (plan 519) has its reading already and never waits.

Of the 107 unclear conversations in the eval corpus, the model finds nothing to arrange in 40 (receipts, opening hours, "thanks for yesterday's 3pm"). A card that comes for the wait would go again in 4 of 10, and the message's text would jump under the reader's eyes.

**The note** (`draftTimes`, plans 511, 514, 517):
- `spansOf` takes the longest run of words that reads as a time, and "1pm, 2pm or 3pm" reads as one, its last clock. "1, 2 or 3pm" gives the last too. The same reader reads the mail that comes in.
- An accepted time is checked for `DEFAULT_MEETING_MS`, whatever length the draft or the offer says.
- A clock with no day ("4pm works") names no day, so it isn't checked. In a reply, the day is the one being talked about, and the line above the message holds it.

**A booking** (plan 516): `sameMeeting` matches an event at the same start by a word it shares with the mail's title, place or sender. "Your reservation at Contramar", for the event "Lunch: Mr. Hale / Dr. Brandt", shares none; the mail does say "Name Brandt". When it matches, the line offers Open, then Add.

## Design

### 1. The wait is said in the message's header

While the AI reads a conversation that shows no line, the message's header says **"Checking for a time…"**, with a spinner, just before its date. Its own component, `SchedulingReading`:

- It takes no height, so nothing in the message moves when it comes or goes. When the reading finds a time, the line comes as it does now. When it finds none, or fails, the words go.
- It's on the message the line would be on (`scheduling` in the reader): the newest. In the sender-card header (one message), it's before that card's date.
- In a narrow reader (`@max-[560px]`) only the spinner shows.
- Only while `reading === "ai"` and there's no line. A conversation that shows one says "Reading the newest reply…" in it, as now.
- A screen reader hears it once from the status region `SchedulingLine` already keeps outside its card; that region is now there without a line too. The header's words are hidden from it, so they never join the name of the header's button.
- It is not said during the 50 ms the rules take, nor for a kept reading. It is at once when AI is asked, before the 400 ms dwell, for that wait is a wait too.

No mention of AI: the owner wants no provenance labels, and the words say what's awaited.

### 2. Every time a draft gives, for the length it says, on the day being talked about

- **A list of clocks is each of them.** In `sentences.ts` or `find-times.ts` (one place, for mail and drafts): a run never spans two clocks joined by a comma, a slash or "or". A list whose last clock alone says its half ("1, 2 or 3pm", "10, 12 or 2pm") gives it to the ones before: the same half when they come before it on the clock, else the other one. Only after a day, "at", "a las", or with a half at the end, so "2, 3 or 4 people" stays a count.
- **The length:** the draft's own (`lengthMs`), else the length of the offer at that very start, else 30 minutes as now.
- **The day:** `draftTimes` takes `offered`, the times of the line shown for this conversation (its options, or its event). When they're all on one day, a clock with no day is on that day (`near`, which `findTimes` has). Offers on several days, or no line: nothing, as now. The composer reads the line from the state already in the window: no new read.

### 3. A booking is known by the name it's under, and what's there already is only opened

- **`bookedFor(text)`** in core beside `placeIn`: the name a booking is under, from a label ("Name Brandt", "Guest: Mr. Jonathan Hale", "Nombre: …") or "under the name …", "a nombre de …". The view carries it (`SchedulingView.name`), without the words of the user's own names. `sameMeeting` counts its words with the others. Still an exact start and one event only.
- **No Add beside Open.** When a time is already in the calendar as something else, its button is Open: for one time, and for that row of several. The match is a guess, so Add stays one step away: a quiet plus button, "Add as a new event", opens the time to check (`SchedulingCheck`), whose button is Add to calendar. The pencil isn't there then: it would be a second way to the same panel.

## Tests

- **Client `scheduling.test.ts`:** the first read of an unclear conversation publishes "ai" with no line, and lets go when it finds nothing, fails or is left. `sameMeeting` by `name`; the user's own name doesn't count; the row's and the line's actions; two matches are still a clash.
- **Core:** `corpus.test.ts` and `draft.test.ts` for the lists (English, Spanish, with and without halves; counts of people stay counts), the lengths, the day from the offers. `bookedFor` beside `placeIn`'s tests.
- **Backend `scheduling.test.ts`:** the view's `name`, without the user's own.
- **E2e `scheduling.spec.ts`** (fake AI held on its way): the header says it while the first email is read, the message's text doesn't move when it comes and goes, a screen reader's status says it, axe in light and dark, both header variants, narrow. The Contramar booking: Open, no Add, and the plus adds after the check. The note above Send for "4pm works" in a reply.
- **Eval:** the free rules run (no worse), and a paid one if the set sent to the AI or the rules' readings change (about $0.10).

## Perf

No new read, no new model call. One more selector per message header that holds the line. The list rule is one regular expression per sentence with a digit; `scheduling.perf.test.ts` covers it.

## Out of scope

The wrong options of the report's item 7 ("before your 4pm"), "Suggest another time" on "No openings" (8), and the details lost on an event (10).

## Revisions after the Codex review

Astra critiqued the plan against the code (12 points). Where these differ from the design above, these hold.

1. **The wait has its own place.** With no line there's no message the line is on. The conversation picks the newest message while the AI reads and no line shows.
2. **One status region for the conversation**, outside every message and button, always there. A newest message the user has folded shows no words; the region still says it.
3. **The words give way before the name does.** The indicator is one 16 px line inside the header's row, as wide as there is room for: the address gives its space first, then the indicator's words drop to the spinner alone, and the sender's name and the date never move for it. Tested by coordinates: header height, date and body, wide and narrow.
4. **A refresh doesn't blink it.** A read that supersedes one the AI was on keeps saying "ai" until it knows better.
5. **The day comes from its own option, not `near`**, which also re-reads weekdays and halves. `FindTimesOptions.day` is used only when the draft names no day at all, as `today` is.
6. **A borrowed day needs an answer or an offer.** The short-draft fallback ("el jueves a las 10") never takes a borrowed one, so "I leave at 4pm" and "No, 4pm is too late" say nothing; a clock alone ("4pm", "a las 4") does. The offers come only from a line that shows, isn't being read again, isn't cancelled or unsure, and only in a reply.
7. **A day at the end of a list is every clock's**: "10am, 11am or 12pm on Friday".
8. **Halves are inferred from the neighbour**, last to first: the half that puts the clock nearest, and at most three hours away; farther, it isn't read. So "11, 12 or 1pm" is 11 AM, noon, 1 PM, and "3, 2 or 1pm" all PM. A half that's written stays.
9. **A list needs evidence it's of clocks**: a written half in it, or "at" / "a las" before it. Never after a month, and never before what it counts ("people", "personas", "min", "weeks"). A list out of order loses its first number after a weekday ("viernes 6, 4 o 5 pm": the 6th). Compact "1/2/3pm" isn't read: it's a date's shape.
10. **One place says how long a time is**: its own end, the draft's length, the length of the offer at that start, the usual half hour; for offers, answers and the fallback alike. The composer reads its text again when the offers change.
11. **A name is weak evidence.** Only the last name counts, without honorifics ("Mr. Jonathan Hale" is "hale"), from the message the line is on, without the words of the user's own names (as that message was addressed) and addresses. It never silences the note above Send: a clash with an event known only by the name is still said there.
12. **Open belongs to its row.** Each matched time of several opens its own event and has its own plus, named with its time. The plus is under the same guards as every press (busy, reading, the fresh read).

## Code review

Astra reviewed the four commits and found eight problems. Each is fixed with a test that fails without the fix.

1. "viernes 6, a las 7 u 8 pm" read the 6th as six o'clock on the next Friday. A number after a weekday is its date when what follows it says "a las".
2. "at 4pm or 5pm before Friday" was two times on Friday. Only the words that put a list on a day do ("on Friday", "work for you Friday"); a deadline after a single clock isn't its day either.
3. "Friday at 8, 9, 10pm" was 8 AM, 9 AM and 10 PM. A list that starts with "at" needs no "or"; "Friday 2, 3pm" still does.
4. "works for 45 minutes" wasn't an answer, while "45 min" was.
5. "I can do 3pm but I leave at 4pm" was checked at both. A clock on the conversation's day counts only when its own clause answers or asks.
6. A range anywhere in the sentence stopped its lists being read.
7. The user's own last name could match when the mail was to the address alone. The names of their accounts count as theirs too.
8. "Smith-Jones" matched "Call with Bob Smith". A last name matches whole or not at all.

Also found: a long run of spaces after "Name" took 46 ms (runs are now read as one space, with a perf gate), and a table of times took twice as long as before (each phrase is now worked out once: 14 ms, from 18 before the plan).

A restaurant's own confirmation comes from an automated address, so it's read by the account's AI; the name it's under is read by the rules either way. The rules' eval is unchanged (161 right, 5 asked, 46 missed, 6 wrong; the same 107 sent to the AI), so the paid one wasn't run.
