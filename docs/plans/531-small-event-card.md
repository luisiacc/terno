# 531. The small event card

## Request

> for the event card being too large, what would be the proposal(with poctures)

Three were drawn: A, a small card beside the event; B, a side panel; C, a bar at the foot of the week. The owner's answer:

> lets build the small card

What A promised, in words and in its picture: 300 px wide and about 228 px tall at rest; one line for each thing, the same
lines in the same order for every event; click a line to change it there, and the one open before it closes; no "Changes
save as you go" and no Done; Delete, Email guests, and repeat and availability in a ⋯ menu; the calendar's name a small line
under the title, clicked to move the event.

## What exists

`inspector.tsx` (648 lines) draws the card in `EventPopover` (400 px). Plan 491 gave it sections that open in place, one at a
time (`useEventForm.section`). What makes it large and uneven: a line of its own for the calendar and the buttons; the date
and the time on two lines; meeting link and location as two sections; a section only while it has something, behind "Add
details" with four icons; a reminder line only while there is one, and the reminders again in the options; a footer always.
Guests in a real Google or Outlook calendar are a plain list, with "Guests and rooms" as a button after the notes. An event
that can't be edited is drawn by another component (`EventDetails`), with other lines in another order.

## Design

**Shape.** 300 px (`w-75`). The head stays put: the title (16 px, semibold, click to rename, up to three lines), ⋯ and ×; under
it the calendar, its dot and name, a quiet select where it can change. The lines scroll under it when they must.

**Lines**, always in this order, each one icon, one text and at most one action:

1. **When.** "Tue, Oct 20  12:00 – 12:45 PM". Wraps only where it has to (over midnight, two dates); a second small line when
   the event was set in another time zone. Opens on all day, starts, ends (each a small label over a date and a time side by
   side) and time zones. The length is beside "Ends".
2. **Repeat and availability**, only when something is set (it repeats, shows as free, has travel time …) or while it is open:
   its values, joined. ⋯ opens it.
3. **Where.** One line for the call and the place: the call's mark and name with Join, then the place, quietly; a pin and
   the place when there is no call; else "Add a place or call". Opens on both fields. `meeting` and `place` become one
   section, `where`. A second, different call (the provider's own and a pasted one) keeps a line of its own.
4. **Guests.** "2 guests  1 going, 1 maybe", one guest by name; else "Add guests". Opens on the answers and the field, or on the
   list and "Guests and rooms" in a provider's calendar. Not there only where the calendar can't have guests.
5. **Reminders.** "10 minutes before  and 2 more"; else "Add reminder". Opens on the reminders in place, with the short choices
   when there are none: the picker over the card goes, and so does the second copy in the options.
6. **Notes.** One line; else "Add notes". Opens on the field, and the links in it.

"Open the email" follows for an event made from one. An empty line is quieter; none is hidden, so "Add details", its four
icons and `extra` go. An open line has a chevron; the others show the hover wash only.

**An event that can't be edited** has the same card and the same lines, without the empty ones and the edit controls; guests
and notes still open, to be read. `EventDetails` goes; Day's panel keeps `EventFacts`.

**⋯** (`DropdownMenu`): Repeat and availability · Email guests · Email guests with the time and place (the old checkbox) · Delete event.
A new event has the first only. An event that can't be edited has the guests' two, or no ⋯.

**Foot.** A new event: Add event. A saved one: only what invitations say, with Send. × or Esc or a click away closes, and what was
typed is kept, as before.

**Demo.** "Changes stay here and guests won't be notified" shows with the guests open, where it matters.

**Opening a line doesn't move the ones above it** (plan 487). The card keeps its top and grows down, and scrolls inside at the
window's foot. The room reserved under a late event is measured again for the smaller card.

### Code

The card is split along what it does, so that `inspector.tsx` composes and holds the editing rules only:

- `card-line.tsx`: a line that opens, and one that doesn't: one geometry for both kinds of event.
- `card-head.tsx`: title, calendar, ⋯, ×.
- `card-questions.tsx`: new event's Add or Discard, whom to tell, which occurrences, the conflicts (moved as they are).
- `card-guests.tsx`: `Guests` and `GuestRoles` (moved), and the line's words.
- `card-where.tsx`: the call and the place.
- `scheduling.tsx`: `Reminders` loses its picker. A whole number goes in the draft as it's typed (never lost to a click away),
  and is saved when the field or the line is left, once for a repeating event.
- `client/calendar/format`: `eventWhen` can give the short date.

## Tests

- Unit: the short date (one day, two, all day, another year, es).
- e2e (`calendar.spec.ts`): the card's size at rest and with each line open; the same lines in the same order for a full event, an
  empty one, a repeating one and one that can't be edited; a second line closes the first; the top stays; ⋯ does each of its
  things; reminders typed then closed at once are kept, once per series; keys and focus through the lines and ⋯; axe in both
  themes; Spanish fits. The existing flows move to the new lines.
- `scheduling.spec.ts` for the event made from mail. Typecheck, lint, the five designs, screenshots in light and dark.

## Performance

Fewer nodes at rest than today, and nothing mounted until a line opens. No query added. No schema change.

## Out of scope

The phone, the right-click menu, Day's panel, the composer's scheduling. A new rating round (offered after).

## Revisions after the Codex review of the plan

- Reminders keep saving on leaving the field, not at each digit; a series asks once, as the line closes.
- A new event's foot keeps Send invitations beside Add event.
- An event that turned read only while something was typed keeps the fields, to copy from, not the read lines.
- "Guests and rooms" is there without guests and without the right to change them, and what's typed in it outlives the line.
- What ⋯ runs is checked again once the menu is gone: a field left for it can have asked which occurrences it changes.
- With nothing set, closing "Repeat and availability" takes its line away: the focus goes back to ⋯.
- Copy link, the old links kept in a location, and one autofocused field were kept; the three kinds of conflict stay apart.

## Built (2026-12-21)

At rest 300 × 236 px in Atelier (the picture said about 228): 32 px a line, 24 px for the calendar. A repeating event is one
line taller. The picture's other promises hold as drawn.

Found while moving the tests, each from the rewrite: `TimeField` told its caller whether the time is whole at every render, so
a caller that keeps both ends in one object never rested (fixed in the field, `time-field.test.tsx`); a place without a call
wasn't shown; Delete from ⋯ left the focus on ⋯ rather than on the question; removing a reminder dropped the focus.

## Codex review of the code

Seven findings, all fixed, each with a test that fails without its fix:

1. A link of one's own beside a call kept in the location lost its field at the first letter retyped.
2. A very long title of an event that can't be edited pushed its lines out of the card: three lines, whole on hover.
3. A reminder begun as a mail, then the calendar changed to one that sends none, was never saved.
4. An event with an end that isn't after its start, from a feed, couldn't open its notes.
5. "Block this time on Google Calendar" was offered again after its line closed and opened.
6. An Outlook event offered "Add guests" where they can only be looked up: "Guests and rooms".
7. The links in the notes changed at each letter typed: they wait until the notes are left.

A second round confirmed them and found two more of the kind, fixed the same way: an imported event of one's own with an end that
isn't after its start opened no line at all, its time included (what's wrong now holds only the line it's on); and an Outlook event
that can't be edited still said "Add guests".

## The card stays beside a low event (2026-12-21, the owner)

> here the popove r shows too separated from the event, it happens when the events are kind of low , lets fix this

The card kept 196 px under itself for a section to open into, and 76 px more for a notice, so for an event in the last
hours it stood wholly above it, with no arrow.

- `cardTop` (`calendar/placement.ts`) places it: centred on the event, or higher to keep the section's room, but its foot
  never above the event's.
- The window's own margin (12 px) is its foot. A notice's room is taken only while one shows, so then a card at the very
  foot rises over it. A card under its event (List, a narrow Day) still always keeps that room: it would flip otherwise.
- A section opens downwards. Only at the window's foot does the card rise to make room, and it returns when the section
  closes. This gives up "what's above a line stays" for low events alone: a card apart from its event was worse.
- The room is 224 px, so the time's fields fit without a scroll.

The Codex review changed two things: a notice moves only a card it would cover, and never between a press and its click
(× could miss); and a saved draft's card is measured without the foot it lost. Left: in the day's last half hour the card
is beside its event but its corner has no room for the arrow.

## An open line is only a title (2026-12-21, the owner)

> when this is expanded it shows the name twice, make it so when its expanded we need some kind of animation fading that
> out or something and the invitees show them below, this must happen nicely

- Open, the guests' line says "Guests" and the people are in the list under it; the notes' line already did ("Notes").
  Always "Guests", never "Guests and rooms": a provider's panel has a button of that name.
- `LineSwap` (`card-line.tsx`) holds both words in one cell. The summary sinks and blurs away in `--motion-fast`; the title
  waits for it and ends with the panel, within `--motion-base`. Every line's panel slides out from under its line.
  Closing is the same backwards. Opened with the keyboard, or with motion reduced, it's there at once.
- The words not shown are `visibility: hidden`, so the line's name for a screen reader is the one on screen.
- The Codex review: how the last line was opened is kept once for the card, not by each line, so a key that opens one line
  closes the other at once too.

## The card never shakes (2026-12-21, the owner)

> clicking on the reminder button makes the entire popover shake for some milisecnds weirdly, same as removing it, fix this
> and other behaviour that could cause that as well

Recorded frame by frame over every act in the card, high and low in the window. Found, and what each does now:

- **Every save** cleared "Overlaps …" and asked again, twice: 52 px gone and back, twice, in a tenth of a second.
  `EventConflict` keeps what it said until the new answer, and asks by what the times say, not by their objects.
- **Opening** an overlapping event grew the card a moment after it showed. The events on screen answer at once
  (`conflictAmong`); the whole answer, from every calendar, follows.
- **A notice** pushed a low card up. The card stays, and the notice stands beside it (`notice-aside.ts`), staying there as
  the card closes. Only a page too narrow for both still lifts the card. This replaces the press-and-click guard above.
- **Another calendar** makes the event another one, and **a new event's first save** makes it one: for up to 50 ms it isn't
  in the grid, and the card flew to New event and back. It waits where it is.
- **A section getting shorter** let a low card drop, away from the pointer. It stays risen while a section is open, as far
  as its event lets it, and comes down as the section closes. All day waits for the event to move, then goes once.
- The reminder choices are as tall as the reminder that takes their place.

The Codex review: a card waits only until the grid is read again, so one whose event left the week doesn't stay there; the
notice moves aside too when the card goes to another event; the press-and-click guard is back for a page too narrow for
both; and All day on a repeating event, which asks first, doesn't hold the card.

## A title is never what stops you (2026-12-22, the owner)

> i'm confused as to why i can't click here, and its because there is no titlg,e we need to improve that

Add event was grey until the event had a title, and nothing said so.

- **Add event always works.** Without a title the event is "New event", the name the grid gives it all along. So does
  Return in the empty title, and Add event when Esc asks what to do. Undo takes it back as any other. The title's hint is
  "Add a title", no longer an order.
- **A click away keeps what was typed.** Guests, notes, a place or a link without a title were let go in silence; the event
  is now added, as one with a title is. An untouched card still goes. The phone's sheet follows: it adds as it's closed,
  never at each field.
- **Send invitations asks for the title**, because other people read it and it can't be taken back: it's pressable, puts the
  caret in the title and says why in the footer. The same for an event saved without one.
- One rule says what a new event holds (`unsavedIn`, `editing.ts`). Being asked for as it is goes with that one save, never
  kept on the event.

What still greys Add event is wrong where it shows: a time not finished, an end before its start, an address, a link.

The Codex review: a close that couldn't save left the event marked as wanted, so it was added later with nothing in it; Return
added an event past a wrong address; and the footer still asked for a title once the last guest was gone. Not taken: a time
half typed is saved as it last was when the card is left, as with a title; and one occurrence of an untitled series, given a
title of its own, sends the series' invitation as New event.

## Send says how it went, where it was pressed (2026-12-22, the owner)

> when i click this, there should be a subtle animation that's nice where it dissappears and shows a confirmation feedback
> inlined.

- The card's foot is its own component (`card-foot.tsx`). Pressed, Send update (or Send invitations, Send again) and its note
  lift and blur away in `--motion-fast`. "Sending…" comes up in their place, on the card's icon column, and becomes a tick that
  draws itself and "Update sent to 2 guests".
- **It says only what's true.** "Sent" waits for the mail server. A message that failed, or an edit after sending, brings the
  note and its button back.
- What left keeps its room, hidden, so the card never changes height (above).
- The bottom notice said the same at the same time: it now speaks only when the card was left before the guests were told.
- `DrawnTick` keeps the code chip's timing (plan 72), multiples of `--motion` past the 100 ms cap: a rare moment the owner
  asked for. Everything else is within the cap. Sent with the keyboard, or with motion off, it's all there at once.

The Codex review: a confirmation is over for good once the event changes (undoing the change brought it back, and it took the
caret after a keyboard send); leaving for Mail before the guests were told said nothing at all; a send with nobody to tell
showed the tick; the last guest's "Invitations sent to 0 guests"; and the spinner stops as it goes.
