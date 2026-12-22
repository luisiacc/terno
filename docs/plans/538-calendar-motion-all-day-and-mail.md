# Plan 538: all day keeps the new event in sight, and five more quiet changes

The request (2026-12-22): "do all 6 and show me a video again", after a third search of the calendar for places that
should move and don't (plans 535 and 536 built the first two).

## What exists

- `calendar/event-motion.ts` measures the grid's events before a change done here and plays it after: glide, fade in, fade
  out. It hears changes of `instances`, a new event's preview coming (its session) and going. A new event's time changed in
  its card changes neither, so its preview jumps.
- `calendar/time-grid.tsx` draws a new event's preview (`useFreshBlock`) only in the hours. With All day on there's none.
  The card (`event-popover.tsx`) then finds nothing to stand beside and goes to New event in the corner: measured in Week,
  from (626, 336) to (1128, 58). A bug, not only a missing animation.
- `allDayToggled` (client) turned off always says 9 to 10 AM, whatever the time was before it was turned on.
- `components/scheduling-line.tsx`: Add to calendar becomes "In your calendar" in one frame, about 92 ms after the press.
- `calendar/card-foot.tsx`, `calendar/event-conflict.tsx`: the foot (95 px) and the overlap note pop in.
- `components/settings/calendar-tab.tsx`: Calendar turned on, its sections come in one frame and their rows in the next.
- `calendar/calendar-management.tsx`: a deleted calendar's row and events go in one frame.

## Design

1. **All day.** The preview is an instance like any other, all-day or not. The all-day row lays it out among the others
   (`bandLayout`), so it's where the event will be. It carries what the hours' preview does (`calendar-ghost`,
   `data-fresh`), so the card and the motion find it with no case of their own. Turned on or off, the block fades out where
   it was (50 ms) and in where it is (75 ms). The card stands beside the row's preview.
   **Off gives back the time it had**: the start and end from before are kept while the card is open, put on the day the
   event now starts. An event that was all-day when opened still gets 9 to 10.
2. **Another date or time** for a new event, picked with the pointer in its card: the preview glides there as a moved event
   does (`--motion-slow`, the drawer curve), and the card follows it to another day as it does for a saved one.
3. **Add to calendar** (and Update) in an email: the old words fade out as a copy (`--motion-fast`), "In your calendar"
   fades in after, and the calendar icon is the drawn tick Send update has, for as long as the conversation shows.
4. **The foot and the note.** Their room opens at once (a height that grows moves the card under the pointer); what's in it
   comes as the card's questions do: from 4 px above, `--motion-base`. That's one class shared by all of them
   (`calendar/coming.ts`). What the card opened with is just there.
5. **Calendar turned on in Settings**: the sections wait, transparent, for the list to be read, then fade in as one.
6. **A deleted calendar**: `calendar.deleteCalendar` is an act (`actWhile`), so its events fade out as deleted ones do. Its
   row closes as a copy in its place, height and all, `--motion-base`, in the sidebar and in Settings.

Nothing moves for a key, with motion off or reduced, or for what came from elsewhere. Only the tick is longer than 100 ms.

## Tests

- Unit: `allDayToggled` with the time from before, across a new date and a two-zone event.
- e2e (`calendar.spec.ts`, `scheduling.spec.ts`): the preview is in the all-day row with the card beside it; off gives the
  time back; a date picked glides, one typed doesn't; the tick, and none by key, with focus where it was; the foot and note
  fade when they come later and not as the card opens, the card's top still; Settings' sections in one step; a deleted
  calendar's row and events.

## Performance

No timers and no listeners beyond the ones there. Measuring happens once per change of a new event's time or act, over what
is drawn. The row's height animates one row of a short list. No new work in a scroll or a page of dates.

## Out of scope

The phone. Deleting an account's connection. A preview in Month (its day is ringed already).

## Revisions after the Codex critique

Twelve points; what they changed:

- **Off keeps an end date changed meanwhile**: days added to the event (or taken) while it was all-day stay, with the times it
  had. Taken so far that it would end before it starts, it keeps the length it had.
- The preview's dates are UTC's, as a saved all-day event's are (`spanOfDraft`, shared and unit tested in two zones): from
  the device's midnight they'd be a day early in Europe.
- The tick is this press's own: an add that failed, or whose calendar is still to be picked, takes it back.
- The times from before live with the card's form, by its session, so closing the When line doesn't lose them.
- Settings waits for the read to be over, failed or empty too, never for a list with something in it.
- The card follows a timed preview to another day as well. Given a day that isn't shown, it waits where it is.
- **A calendar that's gone takes its events with it in the same step** (`engine.ts`): before, they turned slate until the
  range was read again.
- An account left with one calendar loses its heading and list, and the row's place with them: the copy closes in what held
  them.
- The hours keep their place on screen as the all-day row comes and goes, so what fades in them is where it was.

Not taken: a note brought by a sync also comes softly (it's a fade in the open card); an all-day save whose range is read
before the save answers could show two rows for a moment (the answer is one step ahead of that read); a time typed and left by
a click glides (the click is what set it).

## What the Codex code review changed

Nine findings, all fixed:

- The times from before stay remembered once All day is off: an Undo can bring it back, and off then said 9 to 10 again.
- After an add with its time put right, the keyboard's place went to the copy that fades; a copy's buttons are never it.
- The hours are kept in place only between two readings of the same dates: back in Week from a day, they crept 26 px a trip.
- A timed event made longer than a day goes to the all-day row, and its card now goes with it.
- An all-day preview shows no time kept around it in the hours.
- A key's Add drew its tick all the same (the tick's own CSS won); the test had motion reduced and couldn't tell.
- Settings' sections take no focus or press while they wait to be shown.
- A deleted calendar's row is noted as its deletion starts, not as the list last changed: an account closed and opened again
  since has other rows.
- An all-day preview let go of fades where it was, though its row goes with it.

Tests: each has one, but the noted row. In one run, before these fixes and with other work on the machine, "the card never
shakes" (plan 531) turned once as a new event was saved; it hasn't in the 18 runs since.
