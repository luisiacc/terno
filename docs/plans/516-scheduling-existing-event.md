# Plan 516: an event already in the calendar is recognized, even among others in the way

## The request

> yes go ahead, start with the stale line

This is item 2 of the test team's fourth round (`/tmp/terno-scratch/511/round4-Xwdx/report.md`), after the stale line (plan 515). The finding: "An event already in the calendar but not made from this thread is offered again and counted as its own clash." Sofia, Dev and Maya reported it. The check the report asks for: a confirmation of an event at the same time, with a matching title, place or person, says "In your calendar".

The cases, from the testers' `emails.json`:

| Tester | Mail | What the calendar had | What the line showed |
|---|---|---|---|
| Sofia | "Cena de hoy en Oliva", from Ana | Dinner with Ana, 7:00 PM, at Oliva | "Overlaps Climbing gym and 1 more", with Suggest and Add |
| Sofia | "Reminder: Your dentist appointment tomorrow" | Dentist, 11:30 AM | "Overlaps Proposal walkthrough and 1 more" |
| Maya | "Tonight at Oliva!", from Ana | Dinner with Ana at Oliva | "Overlaps Climbing gym and 1 more" |
| Dev | "Your reservation at Rosetta is confirmed" | the board dinner at Rosetta | "Overlaps Salsa class and 1 more"; the "1 more" was the dinner itself |

## What exists

Plan 514 already built this, in the client: `looksLike` in `packages/client/src/scheduling.ts`. An event that starts at the offered time and shares a word with the email's title, or with the other person's first name, is "Already in your calendar as …". It shows Open first and keeps Add, because the match is a guess, and it is never changed by a press. Every reported case slipped past it, for two reasons:

- **It looks only at `conflict.first`, the event most in the way, and only when `count === 1`.** In each case a second event (a climbing class, a walkthrough, a salsa class) began earlier and overlapped, so the dinner was "1 more".
- **It doesn't read the event's place, or the mail's.** "Your reservation at Rosetta" shares no word with "Board dinner", only with its place.

`draftClash` (the note above Send) leaves out only the conversation's own event, so a yes to such a confirmation warns of a clash with the meeting itself.

## Design

1. **A conflict carries every event in the way** (`Conflict.hits` in `packages/client/src/calendar/availability.ts`). `first` and `count` stay as they are.
2. **`sameMeeting(view, conflict, start)` replaces `looksLike`.** Of the events in the way, it finds the one this meeting is:
   - it starts at the offered time, is not all-day, and is not one the user declined;
   - its title or place shares a word with the email's title, the mail's place, or the other person's first name.

   Exactly one is the match. Two or more, and it can't say which, so the time is in the way as before.
3. **Words that tell no meeting from another don't count.** The list of minor words, which already held the common ones ("meeting", "call", "with" …), grows to hold:
   - weekdays and months, in English and Spanish;
   - "today", "tonight", "tomorrow", "hoy", "mañana";
   - what every confirmation says: "reminder", "appointment", "confirmed", "reservation", "booking", and their Spanish;
   - "office", "room", and their Spanish.

   So "Friday standup" at the office isn't "Dinner Friday at the office?".
4. **The line is unchanged otherwise.** "Already in your calendar as Dinner with Ana", not in the way, with Open first and Add second. Opening it goes to that event, at that start. The other events in the way overlap the dinner that is already there, not something new, so they aren't said.
5. **The note above Send leaves the match out too.** When a draft's time is busy, `draftClash` already reads the conversation's line, to leave out its own event. Without one, it now also leaves out the event `sameMeeting` finds at a time the mail offered, by event and occurrence. What's left in the way comes from the first read (see the code review below). Another event in the way is still named.

Nothing new is read: the events in the way come from the read the line already makes, and the backend and the AI are untouched.

## Tests

- **`scheduling.test.ts`, the line:**
  - Sofia's dinner found behind a climbing class, by the person's name.
  - A reservation found by the restaurant's name alone.
  - The dentist found by title.
  - "Friday standup" at the office, and "Doctor appointment", stay in the way.
  - Two events that both match, and a declined one, stay in the way.
- **`scheduling.test.ts`, `draftClash`:**
  - a yes to the dinner warns of nothing;
  - with a dentist at the same time, it names the dentist;
  - another meeting's mail is warned about the dinner.
- **`scheduling.spec.ts` (e2e):** a dinner at Oliva overlapped by a climbing class, then "Tonight at Oliva!". The line says "Already in your calendar as Dinner with Ana", with Open and no Suggest. Screenshots in light and dark.

## Performance

A few events more per conflict, kept in the array the read already built. The word match runs over the few events at an exact start. There are no new reads or timers.

## Out of scope

- **Matching by guest** (the sender among the event's attendees). The instances don't carry attendees, and the title or place covers the reported cases.
- **Events at nearly the same time** ("8" in the mail, 8:15 in the calendar).
- **A move or cancellation of an event the conversation didn't make.** The line offers the new time, as plan 511 does for a move of something never saved here.

## Revisions after the Codex review

Astra critiqued the first version, which matched in the backend and joined the match to `withEvents` as if it were the conversation's own event. The plan changed to the design above, for these reasons:

1. **The matcher already existed** (`looksLike`, plan 514), in the client, with Open kept beside Add for a guess. Widening it is the clean change. A second matcher in the backend would have been two answers to one question.
2. **A guess must never become "saved".** In the backend version, a weak match would have hidden real clashes and taken away Add. A guess also would have put a fabricated `messageId` into `withEvents`, which changes how it reconciles moves. It would also have needed the presses' write checks to learn about provenance. All of that is gone.
3. **Generic words**: weekdays, months and confirmation words are minor now (Astra's point 2).
4. **A declined invitation never matches**, and an all-day one never does (point 10).
5. **The draft note leaves out the match by event and occurrence**, so another occurrence of a repeating event is still a clash (points 7 and 12).
6. **No calendar data reaches the backend's read or the AI** (point 12): nothing there changed.

Not taken:
- the backend's query and its scope rules (points 9 and 11): there is no new query;
- matching for moves and cancellations without an original time (point 8): out of scope above.

## What the code review changed

Astra reviewed `00d32d920`. All five findings are fixed, each with a test that fails without its fix:

1. **The draft note leaves a match out only at a time the mail offered.** Before, a draft proposing Friday to a Thursday offer lost its warning about a different "Design review" already on Friday. Now only an exact, non-window option of the line counts. Test: "only at a time the mail offered".
2. **A room, a building or a conferencing service tells no meeting from another.** "Conference", "floor", "building", "street", "suite", "hall", "online", "virtual", "Zoom", "Teams", "Google" and their Spanish are minor now. So "Conference Room A" isn't "Conference Room B": their letters are too short to count.
3. **One calendar read in the draft note.** What's left in the way is worked out from the events the first read found (`Conflict.hits`), keeping the event most in the way when it's still there. Before, a second read could fail and drop a known clash. The own event is left out the same way, which also saves the read it took before.
4. **"May" is a month** in the minor words.
5. **An untitled event found by its place** says "Already in your calendar as Untitled event", not an empty name.

The line's tests now also match by the person's name alone.

