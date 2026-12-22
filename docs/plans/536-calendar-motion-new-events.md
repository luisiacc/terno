# Plan 536: a new event settles, a hold fills, and what's left out of plan 535 moves

## The request

After plan 535 the owner asked to "do another search in case you missed anything". It found seven more; then (2026-12-22):

> do all 7 and show me a video again

## What exists

`calendar/event-motion.ts` (plan 535) measures the events before React draws a change done here by the pointer, and plays it once
it's drawn; `calendar-act.ts` says which change is such an act. Recorded frame by frame in the running app: a new event's block
goes about 25 ms before the saved one is drawn (its draft becomes a saved event before the range is read again); the box of a held
press says nothing for its 1.5 s; the event card goes in one frame while every other popover fades; two events that come to share
a time snap to half their width.

## Design

1. **A new event's block** (`time-grid.tsx`, `event-motion.ts`). Saved, its preview stays until the range is next read, so there's
   always one of the two. The saved one takes its shadow off as a dropped one does (`land`), from the preview's place and width.
   Made by the pointer the preview comes in as an event does (0.97, faded), except where the press already drew its box; let go
   (Discard, a click away from an empty one) it goes as a deleted one does.
2. **Press and hold.** The box fills from the left over the hold, linear: it's the time left, not decoration, as the Undo pill's
   border is, so it runs for as long as the hold. A drag stops it. Let go, box and fill fade. Motion off: the box as it was.
3. **The card closes** as other popovers do: a copy fades where it was at `--motion-fast`. Never from one event to another, by a
   key, or during a drag. A copy, because the card's content is the open event's: with none there's nothing to keep drawing.
4. **Events side by side.** Whatever an act changes, the others drawn in the hours and the band that got another place or width go
   there with it, `--motion-slow` on the drawer's curve. A drop is such a change too: the one dropped goes from its ghost's place,
   so it moves only if it has to share the time.
5. **An account's calendars are in:** the tick draws itself (`DrawnTick`), its count fades in; only in the row that was pressed.
6. **Events imported or subscribed to** come in faded, together: the import and the subscription are acts, begun again as they
   answer, since either can take longer than an act is kept.
7. **An invitation to review** in the sidebar opens and closes its room (a grid row from 0fr to 1fr) with a fade.

As before: nothing for a key, paging, another view, a change from elsewhere, or with motion off or reduced.

## Tests

- e2e, in one test that shares the page: the block never leaves between Add event and the saved one, lands, arrives and leaves; the
  hold's fill, and none after a drag; the card's copy after ×, none after Esc or on the way to another event; both events glide on a
  drop at one time and on its Undo; an import arrives; the pending row's room; none of it reduced.
- Unit: the tick is drawn only in a row that was pressed (`add-calendar.test.tsx`).
- The film, at full speed and slowed.

## Performance

Every event in sight is measured for an act (it was only the ones that changed): one read before React draws and one after, never
on paging or a sync. No timers.

## Out of scope

Month's lines and List's rows closing up, the phone, the card's own content.

## Revisions after the Codex critique

- The preview stays until the saved event has been read, not until the save answers: those are two moments, and the gap between
  them was the blink.
- A dropped event's place is read from its ghost before the preview goes, and places are compared as laid out, so one still on its
  way isn't started again by the refresh that follows its save.
- Whether a key or the pointer did it is kept from when it was asked for, not from when its answer comes.
- The pending row's room holds the space above it, and it's there for the focus at once when its card closes.
- `DrawnTick` keeps its own length (about 270 ms), past the 100 ms cap as everywhere it's used; the hold's fill is the hold.

## What the Codex code review changed

Eight findings, all fixed:

1. The kept preview outlived a draft made all-day or invalid, and typing drew the grid twice: it's now derived from the draft, with
   only the session kept.
2. A quick save changed a dropped block's key and cut its glide: a single event keeps one key.
3. The saved range can come before the save's answer: the new event is then known by its calendar, time and title.
4. Events over midnight were paired by the parts in sight, so one could glide between days: all parts are kept, and only those seen
   are played.
5. An import that added nothing, or a late answer, left an act open for the next change from elsewhere: an act has its own number,
   and ends if nothing was added.
6. The mark that a press had drawn the box could be left for a later event: it's set as that event opens.
7. An event already open when Calendar is shown came in: it's only there.
8. A drag with no card open closed its event's pending row.

Found on the way: deleting an event from its right-click menu, with nothing to ask, showed its card for a moment. It no longer does.
