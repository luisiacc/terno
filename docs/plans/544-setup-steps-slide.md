# Plan 544: setup's steps slide on Continue and Back

## The request (owner, 2026-12-23, verbatim)

> lets modify a bit the onboarding , so when you click 'continue' and 'back' for going to the next step, we have a nice sliding animation instead
> of just changing in place

## What exists

- Plan 541: from or to the first step, what both steps have (the mark, Continue, the app's picture) travels to its place (`step` in
  `lib/setup-motion.ts`).
- Between the other steps (What matters, the look, Pro, the account, the confirmation) the column and the pane look the same, so nothing
  travelled: the new step's words came in with one `--motion-base` (75 ms) fade and a 6 px shift, the pane's picture with a fade, and the old
  step was simply gone. That reads as a change in place.

## Design

A new pair of `setupMove` kinds, `next` and `back`, on the whole of setup:

- Each side of setup (the column's words, the pane's picture) is marked `data-setup-slide`; its parent is the side it slides within.
- The old step on each side becomes a copy laid where it was (inert, unsaid, no ids, names or test ids, scrolled as it was), which slides
  112 px out: to the left on Continue, to the right on Back. The new step slides in by the same 112 px from the other side. Both sides move
  together, by the same distance, so the step goes as one.
- They fade through (the old gone at 45 %, the new from 25 %): two steps' words over each other read as neither.
- Each side clips while they cross, so nothing slides over the other side or the title bar. The clip is an animation of the side itself and
  is only there during the move, because plan 541's travel crosses those edges.
- What both steps have stays put: the mark, the hairline and the row of Skip, Back and Continue.
- Length: 400 ms, the first step's travel's length (the owner asked for slower and longer than the first 240 ms and 64 px), with the drawer
  easing. With motion off, reduced or paused,
  the step changes at once.
- Pressed again halfway: the step that was coming goes on from where it is (its current opacity and translate).
- The account connecting goes on to the confirmation with the same slide.
- A step that slid gets no fade of its own on top (`slid`). One that didn't slide (resumed in another window, or after the first step's
  travel) keeps the fade it had.

From or to the first step, plan 541's travel still plays: those two steps have different columns.

## Tests

- Unit (`setup-motion.test.ts`): for `next` and `back`, each side's old step is an inert copy in that side with no ids, names or test ids.
  It slides out the move's way while the new one slides in from the other side. Both sides clip, the move says it played to its end, and
  nothing is left behind.
- e2e (`first-run.spec.ts`, motion on): held 60 ms in, Continue from "What matters" has the new title right of its place and the old copy
  left of it, each side clipping; Back the other way. Once finished, the title is in its place and focused, and nothing is left.

## Perf

Two copies and a handful of compositor animations (translate, opacity, clip) for 400 ms, only on a press. Nothing at rest.

## Out of scope

- The first step's travel (plan 541) and the gather (plan 543), unchanged.
- The phone's setup.

## Revisions after the Codex code review

Codex found six issues. Each is fixed, with a regression test that fails without the fix:

1. **Back twice in quick succession threw an error and stayed on "What matters".** The first step's travel copied the column with the slide's
   copy still in it, so the copy's parts and the originals no longer lined up. `stillCopy` now matches only the originals that are not inside
   a copy (`parts(el, "*")`). Unit test, plus e2e (Back twice reaches the first step with no page error).
2. **A second press halfway through doubled the offset.** The copy was laid where it was drawn and then also moved from its offset. It is now
   laid where it was before the slide and moved from the offset. e2e: the look's words leave from exactly where they were (14 px off
   without the fix).
3. **Turning motion off or resizing only ended the latest move.** A move that is taken over now hands its fading copies, and its copies'
   elements, to the move that took over, so `finishMoves` ends them all. Unit test.
4. and 5. **Continue during the gather (plan 543) or the first step's travel (plan 541).** A still copy can't carry those on, so the slide
   ends them first (`finish`) and copies what is then drawn. Unit test.
6. **A step another window moved to got no fade.** Plain "slid" is now "the step a slide brought" (`slidTo`), so another window's step fades
   in as before. e2e.

The unit test mock now has `finish`, which also clears the three unhandled errors the resize test had been logging before this change.
