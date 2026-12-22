# Plan 529: every open Calendar finding

## The request

> lets fix all of them and run the visual ratings again

"All of them" is the list given after plan 528's round (7.45 of 10). Standing rules from the owner: Calendar is
judged as a desktop app, and testers and raters run one at a time.

## What exists

`packages/client/src/calendar` holds the logic both apps share, `apps/web/src/calendar` the desktop surface and
`apps/web/src/components/settings/calendar-tab.tsx` its settings. The parts fit this work without a refactor: each
finding belongs to one owner below. Nothing changes in the stores, the RPC contract or sync.

## Design

### Behaviour

1. **Undo of an occurrence.** The open editor follows the restored event, whatever a concurrent read did first. A test
   reproduces the failure before the fix.
2. **Leaving a new event.** × and Esc do the same thing: a titled new event asks Add event or Discard. Esc or ×
   on that question goes back to the fields. The footer has a visible Add event button, and Save while a saved event has
   unsaved changes. Return and clicking away keep working.
3. **Conflicts.** An all-day event never conflicts with a timed one unless it is Out of office. The warning names the
   event it means.
4. **Find a time.** Working days with no opening are listed with the reason (the events in the way, or no
   working hours), not left out.
5. **Working hours** shade the hours outside them in Day and Week. Days off are shaded whole. With no working hours set,
   nothing is shaded.
6. **Keys.** With an event focused, the arrows move between events, by time and across days, and never page the range.
   j and k still page. Focus returns to the event, or to the grid if it is gone, after a scope answer, a creation, a
   delete and an Undo.
7. **List** drives the title and the small month from the first day in view. Its end says which date it reaches and
   offers the next six weeks.
8. **Calendar's `?`** opens the shortcut sheet at Calendar.

### Week and Month

- One event shape at every length: one fill, one radius, one label size that fits. A 15-minute event is at least 20 px
  tall and is one hit target.
- Stronger fills for upcoming events. Past ones are quieter by fill, never by ink below AA.
- Overlaps: a later event that starts after an earlier one's title line may cover its tail, so both
  titles keep width. Events starting together still share the width.
- The first scroll shows working hours: from an hour before the first event or the start of work, and never so
  early that the end of the working day is hidden when it could fit.
- Dragging a new event shows its times.
- Month: one line per event. The full title is the tooltip and the accessible name. One click selects a day.

### Editor

- Guests show their answers without expanding ("1 going, 1 maybe, 1 waiting"). Answers come first, adding people next,
  Optional and Email guests last and quiet. "Guests" is the only word used.
- Repeat, reminders and availability are separate rows with the same label column and right edge.
- A quick entry's suggested time replaces the shown time as a preview, in the row and on the grid, until accepted.
- Placeholders inside Calendar's editor reach 4.5:1. The app keeps the lighter placeholder the owner chose elsewhere.

### Day, List, Settings, navigation

- Day's side panel shows the next event in full (the day's first, on another day) and the time still free, each stretch
  a click from an event. It never repeats the timeline, nor the selected event: its card already shows that.
- List puts the date in a left column beside its events, and names the calendar on each row. "1 left" goes.
- Settings' calendar rows hold color, add and remove, from the same components as the sidebar menu. Calendar defaults
  is one aligned row with room under it, and opening it scrolls it into view.
- Dark switches and the view picker get a visible track, from tokens.
- Toolbar buttons that were icons alone carry a short label where there is room.

## Tests

Unit tests for conflicts, Find a time's reasons, placement, the opening scroll, answers summary and Undo. e2e in
`calendar.spec.ts` for leaving, focus, arrows, List following, drag preview, shading and Settings. Axe in both modes. Shots
at 1440×900 and 1100×700, light and dark, are looked at. `calendar.spec.ts` runs with one worker.

## Performance

One new query: Day's panel reads its day in every calendar, hidden ones too. Shading is one background per day. List reports a day only when it changes. The grid's render counts
stay asserted.

## Out of scope

Phone screens, new providers, and any change to app-wide placeholder color.

## Revisions after the Codex review

1. Undo's cause is known: a read during a save makes a new draft object, which the save took for typing, so the draft
   kept `08:30` against the stored `08:30:00` and Undo read that as the user's. A save now settles the draft by field.
2. The Add/Discard question stays in the desktop's code. The phone keeps its own leaving.
3. × and Esc ask before a field's blur can save: the press on × marks the leave first.
4. The all-day exception applies both ways, to `conflictIn` only. Mail's fits and Find a time keep their own rules.
5. The two tests that expect the old conflict are replaced.
6. Find a time reuses the daily availability it has, and only adds the reason per day.
7. A 15-minute event keeps its exact drag and resize bounds. Its label box may grow only into vacant space, as now. With
   no vacant space it is drawn at 12 px as one plain shape. (Changed while building: what's drawn is what's pressed, so
   the grown part belongs to the event too. A drag moves by its distance, so the times never jump.)
8. The first scroll waits for the range, and never moves a restored or user-scrolled grid.
9. Horizontal arrows are taken only by a focused event. j and k still page.
10. List's visible day is its own small store, not the engine's anchor.
11. The quick entry's preview is derived, never written to the draft.
12. The management dialogs take their focus target from the caller.

## Decided while building

- Tail overlaps are Week's only. A Day column is wide enough for events side by side.
- An event is one opaque fill (25 % of its calendar's color over the page, 12 % once past) with the page's ink. 28 % fell
  under 4.5:1 in one palette; a test holds every palette.
- Within Calendar the machine is "this device" everywhere: "this Mac" is gone from its settings.
- Settings' calendar menu has Rename, the color and Delete. Add calendar sits under the list. Both use the sidebar's
  parts (`calendar-palette.tsx`, `calendar-management.tsx`).
- `keep-focus.ts` holds the focus rule once: when the control that had it is gone, the focus goes to the open card, the
  same event drawn again, or the title of the dates.

## Revisions after the Codex code review

Twelve findings. Eleven are fixed, with a regression test where a test can catch it:

1. Add event, Done and Send invitations keep a time still being typed.
2. A new event is never saved by its guests' field losing focus, so what's discarded was never kept.
3. However a new event is left, the time its card shows is the one kept. A time set by hand wins over the title's.
4. Not changed: a short event's grown box also takes the drags that start on it (see revision 7 above).
5. Day offers free time only once that day has been read.
6. Free time counts what hidden calendars hold, and isn't offered while a calendar can't be read.
7. When a new event can't be added yet, the question's focus is on Keep editing, never on Discard.
8. The hours outside work are placed as the events are, also on the day the clocks change.
9. Find a time names the working days with too few hours left.
10. An event past midnight reads "Now" only under today.
11. Left and right go one event at a time across events side by side.
12. Day's panel does nothing while it's hidden, and an older reply never replaces a newer one.

A second pass over the fixes found six. Four are fixed: taking the shown time no longer calls off the switch to another
event, a length or a zone set by hand counts as a time set by hand, and Day reads its free time itself, once per day shown,
from every calendar and with the time kept around their events. Two are left as very rare: a title saying "tomorrow" left
open over midnight, and a working day that ends inside the hour a clock change skips.

Testing found three more: the card moved a pixel as its options opened (its top fell on a half pixel), List's card opened over
the sidebar in the styles with a wider one, and the free time buttons' names didn't hold their visible text.

## The rating round

Rated on `cbbb2fe8d` in the five styles, one rater at a time, all ten reports complete. The gate failed: 621 of 630 scores
are below 9. The mean of the ten overall scores is **7.05**, down from 7.45 (UI 7.35 → 7.0, UX 7.6 → 7.3). Over every
score it is 7.28, from 7.54. Claude fell the most (7.33 → 6.90); Codex moved less (7.75 → 7.66).

Two of the findings were this plan's and are fixed after the round, so the rated build still had them:

- The focus put back on an event opened its tooltip over the event above it. It was in every Day screenshot. A tooltip now
  opens on focus only for an arrow or Tab onto an event.
- A short event with another a quarter of an hour after it was drawn 2 px above its start line, so the same stand-up sat at
  two heights in a week. It now leaves the line only when the room below can't hold its title.

One claim didn't hold: 3.39:1 for the event card's secondary rows in dark Graphite. The screenshots measure 5.56:1.

What raters still name most:

1. Arrows move between events with nothing to see on List and Month, and only a tooltip in Week. Rings follow Tab only
   (plan 54), so this needs a mark of its own: the owner's decision.
2. The event card covers two or three days, scrolls once guests are open, and changes its rows from event to event.
3. At 1100×700 titles hyphenate or cut, and short events lose their time.
4. Times are written three ways (9:30, 9:30a, 9:30 – 9:45 AM).
5. The days outside the month are barely dimmed; the switches in dark Settings barely tell on from off.
6. Icons with no words: time zones, calendar sets, the padlock, Add details' four.

## The owner's answer to the round (2026-12-21)

- Keyboard marks and small windows aren't pursued: findings 1 and 3 above are closed.
- No colored stripe on an event's left edge: the fill alone says whose calendar it is.
- In dark, a switch that's off is hollow, with a light knob; one that's on keeps its filled track. Two filled greys read
  alike. It's the shared `Switch`, so every switch in the app follows, and Calendar's own `EdgedSwitch` is gone.
- A time is written one way everywhere, "9:30 AM" (finding 4): Month drops its "9:30a", and a narrow event no longer drops
  AM or PM. Where a line has no room, the time leaves whole rather than being cut, and it never shortens the title.
- Icons with no words (finding 6) stay as they are.
