# Plan 352: new mail slides in from the top

- **Status**: built
- **Replaces**: plan 195's motion for new mail (its gates stay)

## The request

> when an email comes in while i'm on the list, [screenshot: the Inbox, a new LinkedIn row at the top, an arrow to it] like this one, it should have a simple smooth animation sliding from the top, lets make this work good, look for emil kowalski skills to get an actual good animation

## What exists

Plan 195 already decides *when* new mail arrives (`reloadList` in `state/list.ts`): live mail the backend names (`changed.arrived`), 1–3 rows above every row that was there (the Inbox's Pinned and Reminders passed over), a plain mailbox showing its own rows at its very top, no drag, motion on. That part works and stays.

*How* it arrives is the problem. The new row fades in from 4 px below over `--motion-slow` (100 ms), and the rows under it slide down a row (`[data-reflow]`'s CSS transition on `transform`, 100 ms). At 100 ms a 4 px rise is a blink: the owner sees the row appear, not arrive. And it rises *up* while everything else moves *down*: two directions for one event.

## Design

Emil Kowalski's frame, in order:

- **Should it animate?** Yes. New mail is occasional, never set off by the keyboard, and it moves what the user is looking at: without motion the row they were reading jumps a row down in one frame.
- **Purpose:** spatial consistency, and preventing a jarring change. The mail comes in at the top and pushes the list down, as Apple Mail does.
- **One motion, one direction.** The rows below the arrival slide down by the new rows' height. The new rows travel the same way: they start one arrival-height up and slide down into place as one block, revealed from the arrival's top edge as the gap opens beneath (the lowest new row shows first, as a drawer's content does) (`clip-path: inset(…)` on the row, so a new row never draws over Pinned, Reminders or the list's header, and never over the row below it). They fade in from 0 over the first 60 % of the move, so nothing appears from nothing. Every row shares one animation: one duration, one curve, one start frame.
- **Properties:** `translate` (composes with the virtualizer's own `transform: translateY(…)`), `clip-path`, `opacity`. Composite-only, plus a clip on ≤ 3 rows.
- **Curve:** `--motion-ease-drawer` (`cubic-bezier(0.32, 0.72, 0, 1)`, the iOS drawer curve). It's on-screen movement that should feel like Mail's: fast out of the gate, a long soft settle.
- **Duration:** `3.5 × --motion`, at most 300 ms: 175 / 263 / 300 ms at the setting's 50 / 75 / 100. Off (0, or the OS's reduced motion, or `motion-paused`): nothing plays. **This is an exception to the 100 ms cap**, as plan 306's setup is: a slide of a whole row can't be seen at 100 ms, and the owner asked for one that can. It still follows the user's setting.
- **Tool: WAAPI, as a FLIP.** Before the commit, `holdRows()` reads where every mounted row is painted (a slide still running included). After it, `slideIn(ids)` reads where each row is laid out now and animates `translate` from the difference to 0. Rows that weren't mounted before and sit below the arrival start where the others below do. That makes the slide independent of the virtualizer's internals, and continuous when a second arrival lands mid-slide (the running slide is cancelled and the new one starts from where it was painted).
- **The CSS reflow window is not armed for an arrival** (it would move the same rows twice). An Undo's motion (plan 271) arriving in the same answer is carried by the same FLIP: every row whose place changed slides.

## Code

- `lib/flash.ts`: `slideInMs()`, `holdRows()`, `slideIn(ids)`, and the pure `slideFrames()` (the keyframes for one row: translate, clip and opacity, with breakpoints where the clip starts and stops). `arrive()` stays for plans 196–198 and 271.
- `state/list.ts`: `listArrival` gains `hold` and `slide`; an arrival calls `hold` before the commit and `slide` after it (in place of `arm` and `play`). An Undo's moves keep `arm`/`play` when no mail arrives with them.
- `components/thread-list.tsx`: registers `hold: holdRows`, `slide: slideIn`.

## Tests

- Unit (`lib/flash.test.ts`): `slideFrames` for a new row (starts a slot up, clipped whole, fully shown at the end, fades by 60 %), the second of two new rows (its clip starts only once the first is in), a row below (translate only, no clip), a row that didn't move (nothing); `slideInMs` (0 off, 263 at 75, 300 cap); `slideIn` with motion off plays nothing.
- e2e (`motion.spec.ts`, plan 195's scenario): the recorder counts the slide; the new row and the row below it are seen mid-way between their places, the new row moving *down*; scrolled, nothing.

## Performance

One forced layout read of ≤ ~40 mounted rows before the commit and one after, only when mail arrives at the top. No render, no subscription.

## Out of scope

- A thread already in the list that a reply moves to the top (a re-order, plan 195's out of scope).
- Arrivals while scrolled (the anchor keeps the place; nothing moves on screen).

## Revisions after the Codex review

1. **The 100 ms cap.** Codex held to it (plan 306's exception is setup only). Kept: the owner asked for a slide that can be seen, and it still follows the setting. Flagged to the owner in the hand-off.
2. **A second arrival mid-reveal** carries on from the painted clip and opacity: the clip line is the same, so the clip continues exactly; the opacity is read before the slide is cancelled and fades on from there.
3. **A removal's reflow window still open** when mail arrives: no slide (the window's transition has the rows; a second motion on `translate` would move them twice).
4. **A leaving row caught mid-reveal**: its copy takes the painted `clip-path` too, so what was hidden stays hidden as it fades.
5. **The two-row order** is a block coming down: the lower new row shows first (unit test).
6. **Headings and anything else in the same answer**: the slide plays only when the rows below moved by exactly the new rows' height and the rows above didn't move; anything else (a heading that came, a row that left) just shows.
7. **Rows mounted by the commit** (the range's far edge, off screen) aren't moved: where they were is unknown.
8. **React re-renders** keep the inline `transform`; the slide is on `translate`, so a same-node render doesn't touch it.
9. **The clip on the whole row** (its selection and hover shapes included) for the slide's length; it ends with the slide. Accepted.
10. **Motion turned off mid-slide** (≤ 300 ms): not handled, as plan 195 decided.
11. **An Undo in the same answer as new mail**: the old path (reflow window, both rows arrive): see the code review's #3.
12. **The e2e** records `slide-in` by its own id, samples every frame until the slide is over, and checks the new row moves down, is clipped on the way and ends unclipped and opaque.

## Revisions after the Codex code review

1. **A second arrival overlapped the first by the first's residual** (20 px in the reviewer's case). The new rows now start with the row under them (its painted offset), edge to edge. `flash.test.ts` drives it through `slideIn`; it fails with the old `-shift`.
2. **Archiving during the slide pulled the rows past their place** (the reflow's `transform` transition against the slide's `translate`). `armReflow` now settles a running slide from where it's painted (translate, clip, opacity) over the reflow's own duration and curve. Unit test.
3. **An Undo and new mail in one answer** lost the Undo's reflow (the slide refused the uneven shifts). With moves owed, the store takes plan 195's path: arm, then both arrive. `list.test.ts`.
4. **Scrolling during the slide** could open a gap where rows mount at their places. A scroll ends the slide (finishes it); the listener goes when the slide does. Unit test.
5. **Motion turned off mid-slide**: skipped (≤ 300 ms, as plan 195).
6. **Tests**: the DOM stubs are restored after each test (the far-edge case passed only after the one before it); the reflow-window case now fails without its guard.
7. **The scrolled e2e's anchor** (plan 195's test, not this change): left as it is.

## Verification

- Unit: `flash.test.ts`, `list.test.ts`, `list-moves.test.ts` (35).
- e2e: `motion.spec.ts` plan 195, plan 271, the 100 ms cap in all four designs (10).
- Seen: frames at 8 % speed in light and dark, the new row coming down out of its slot's top while the rows under it glide a row down.
