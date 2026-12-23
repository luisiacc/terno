# Plan 543: the three emails become "What matters", in front of you

## The request (owner, 2026-12-22, verbatim, with a picture of the first step's sample Inbox)

> also i think it should be cool when clicking 'continue' on the first step, we take this, it moves to where the preview will be, and a short
> animation selects the 3 items that will go into the what matters section, and then it shows the what matters section in a continuous animations
> that looks cool and smooth, similar to how it is on the marketing app video on the hero

## What exists

- Plan 541: on Continue the first step's picture travels to its place beside the next step's words, and what it showed fades into "What
  matters" on the way. Where the three lines come from is never seen.
- The site's hero film (plan 403, `apps/site/shots/inbox-film.ts`), 4.9 s: the Inbox holds; three rows lift one after another as a wash of the
  selection's color sweeps over each; the rest falls back; the three gather and each turns into its line.
- `lib/setup-motion.ts`: setup's moves, on copies laid over the live picture (`layout` already does this for two panes). It leaves nothing behind.

## Design

The picture arrives **still showing the Inbox**. Then, in the picture alone (nothing else on the step moves; the words beside it are in already):

| From arrival | What |
| --- | --- |
| 0–160 ms | A beat. |
| 160 + 230 i, 340 ms each | Maya, Lumio, Daniel, down the list: the row lifts (a little larger, a shadow) and the selection's fill sweeps over it. |
| from the first lift | The rest of the Inbox falls back. |
| 1100 + 150 i, 640 ms each | They go to their places in "What matters", the bill first: the card widens, the face goes to the line's tile, the email's words fade and the line's come. The Inbox is gone by halfway. The sidebar's rows make room for "What matters", which takes the selection, and People. |
| then | The title and its count; then "40 automated messages". |

2.3 s after the travel. The end is the real step: the real lines take over from the cards in place.

- **State first, motion over it.** The tour starts in the Inbox when it arrives by travel (`arriving`), and goes to "What matters" as a new
  `setupMove` kind, `gather`: the change is committed at once and copies play over it. So whatever ends the film (a press, a key, Back, Continue,
  a closed window) leaves the step as it always was.
- A press on the picture or focus going into it ends the film, and does nothing else. Continue, Back and Skip work throughout.
- The line under the picture is the step's own from the start: words never change while the picture plays (plan 497).
- Reloaded on the step, come Back to from the look, motion off or reduced, or no picture in view: "What matters" at once, as today.
- It plays each time Continue is pressed on the first step.

`setup-motion.ts` holds four kinds and their helpers already. The shared helpers go to `lib/setup-ghosts.ts` and the film to
`lib/setup-gather.ts`; `setupMove` answers whether it played to its end, and `finishMoves(scope)` ends what plays.

## Motion

For setup only, by this request: 2.3 s, over the 240 ms the owner had set for setup, on their word for a film "similar to" a 4.9 s one. Nothing
waits for it, and it's off with motion off or reduced.

## Tests

- unit: `setupMove` answers; `finishMoves` leaves nothing; the tour's start.
- e2e, motion on: Continue shows the Inbox arriving, then the three cards named and in order, then the three lines in place, nothing left; each
  card starts on its row and ends on its line; a press halfway ends it and opens nothing; Continue halfway goes on; the hint never changes;
  motion off goes straight there; Back and Continue again.
- seen: frames in light and dark, and another style whose rows differ.

## Performance

Copies of what's on screen, three cards, one run; nothing loaded, no timer, no blur. Gone when it ends.

## Out of scope

The phone's reel; the site's film; narration.

## Revisions after the Codex review

1. A press while the picture is still on its way skips all of it: "What matters" is there when it lands.
2. Declined in part: in a window too short for the first step's picture, the film still plays where the picture appears (it tells the same
   story); the picture fades in there, as nothing travelled.
3. Until the film the Inbox is the first step's: no replies in it, and a sidebar without "What matters" and People, which come in during it.
4. Rows and lines are matched by thread. They lift down the list and land down the feed; the bill, which passes Maya's dinner, goes first and
   over it, opaque.
5. The press that ends it is spent: it presses and focuses nothing.
6. A list that was scrolled, or another email open, fades into the top of the Inbox on the way (the travel's cross-fade), so the three are there.
7, 8. The copied Inbox's three rows are hidden under their cards, each line shows once its card lands; a style without avatars has the tile
   come in with the line. The open email's fill is there already: it only lifts.
9. `finishMoves` ends copies and live parts alike.
10. The length is stated above as the owner's to confirm. Confirmed by the owner, 2026-12-22.

## As built, and what the Codex code review changed

Files: `lib/setup-gather.ts` (the film), `lib/setup-ghosts.ts` (what the moves share), `lib/setup-motion.ts`, `first-run-tour.tsx`.

1. Motion reduced or turned off while a move plays ends it there (every kind of setup's moves, not only this one).
2, 5. The picture on its way is inert: Tab passes over it, a wheel doesn't scroll it, a screen reader isn't read an Inbox that's about to go. A
   press on it still skips. If one of the three isn't in the Inbox shown, nothing plays: "What matters" is there at once.
3. Without motion the step starts as "What matters": the Inbox isn't there even for a frame.
4. The press that ends the film spends only a mouse's own click. A right press, or a drag away, left the next Enter doing nothing.
6. A window resized while a move plays ends it: where things go was measured.
7. All measuring comes before anything is added (one layout), and a card's layout is contained. Declined: a card of one size, clipped, instead of
   one that widens. Measured over the film: 0.02 ms of layout a frame, 1 to 1.2 ms of all work, no frame over 19 ms.
8. The tests hold each card to its own email's row at the start, one lift after another, and no line before its card; the press during the travel
   is checked with the film held, so it can't play unseen. The new tests fail without the fixes.
