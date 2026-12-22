# Plan 535: the calendar's events move, arrive and leave

## The request

The report asked for with plan 531's last section ("find them all that will make our product look way more beautiful and
polished, those little animations count a lot") proposed seven; then (2026-12-22):

> do all 7 and show me a video where they happen so i know

## What exists

Paging, the view picker, the surface switch and the card's lines move. Events don't: an Undo, a cancelled move, a new time, a
delete or a calendar's checkbox swaps the grid in one frame. `lib/flash.ts` has the WAAPI idiom (`motionNow`, `motionToken`,
a copy that fades), `lib/input-way.ts` knows whether a key was the last act.

## Design

One module, `calendar/event-motion.ts` (and the pure `pair-events.ts`, which event is which), for what the grid's events do (1, 2, 3 and the landing of 5). It listens to the
calendar's store: a listener runs before React draws, so it measures the events about to change where they are; a layout
effect plays the change once it's drawn. Nothing is measured unless the change moves, and nothing is kept between changes.

1. **Glide.** An event of the same id at another time goes there from where it was: `translate` (and `height` when it got
   longer or shorter), `--motion-slow` on the drawer's curve. In Month a day clips what's in it, so there it fades.
2. **A calendar shown or hidden:** its events fade in at `--motion`, out at two thirds of it.
3. **Deleted, and brought back:** the same, with a scale of 0.97, when it's one event.
4. **The card's questions** come from 4 px above, faded, at `--motion-base`. Their room opens at once.
5. **A drag lifts:** the shadow comes in as the event is picked up, and goes as it lands. Once a drag, not at every day crossed.
6. **The card comes back** faded at `--motion-base` after a drag; it leaves at once.
7. **"Drop to import"** fades in with its panel from 0.97, and out faster.

**When it doesn't move:** motion off or reduced; a key did it; nobody did it here (a sync, another window); another range, view or space; an event out of sight; a drop, already where the pointer put it; a new
event saved, whose block is there already; List, whose rows are read and close up.

The card asks where its event is while it glides: `restingRect` answers where it's going.

## Tests

- Unit: `pairEvents` (moved, a series whose keys change, deleted, brought back, split into another series at the same time).
- e2e, in the tests that share the page: a cancelled move glides, Undo by key doesn't, a checkbox fades, paging doesn't, a drop
  doesn't glide, motion off does nothing.
- The film the owner asked for, at full speed and slowed.

## Performance

The diff is one pass over the two lists, only for a change a pointer asked for here. Only events in sight are
measured. `test:ui-perf` has no gate on the calendar; the calendar's e2e render checks stay.

## Out of scope

Neighbours changing width as an overlap goes, dragging in Month, List's rows, the phone.

## Revisions after the Codex critique

- **An act, not a recent pointer.** Where a change starts (a save, a delete, an Undo, a calendar's box, a move called off) says so
  (`calendar-act.ts`): by the pointer or not. The next change drawn is its own, and uses it up. A drop's preview comes before any
  act, so it never glides; a new event's save isn't one, since its block is there.
- Two changes in one frame are measured once, from where the events are on screen.
- Occurrences pair by their key; a moved series, which keeps none of its keys, in order; anything unclear goes and comes.
- The shadow's time carries over from one day's ghost to the next; drafts and suggestions aren't lifted.
- The card reads where its event will be, everywhere it looks. A copy that fades has no name, key or focus.

## What the Codex code review changed

A save whose change was already drawn kept its act, so a second quick drop glided from its old place; two calendars' events of one
name were taken for one that moved; the last all-day event went with its band, unseen; a drag while a new event was open lifted the
new one; Esc brought the card back softly; and a file held over the window redrew the calendar at every step.
