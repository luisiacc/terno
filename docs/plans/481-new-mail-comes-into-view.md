# 481 · New mail comes into view on the phone

## The request (owner, 2026-12-16, verbatim)

> yes lets do all those.

Answering plan 477's report, whose first open decision was: "New mail at the top (withdrawn). When new mail arrives
while you're at the top of the list, it lands just above the screen, and you only see it by pulling down or scrolling
up. [...] So the real question is whether new mail should bring itself into view. If you want that, it's a separate
change, and the glide can go on top of it."

## What exists

- `ui/thread-list.tsx`: every mailbox and search list on the phone, one FlashList 2 (`@shopify/flash-list` 2.3.3) fed
  by `usePaged`. Plan 477 §1 found (frame by frame on the simulator) that a refresh bringing rows in above the first one
  leaves them above the screen.
- FlashList 2 holds your place by default (`maintainVisibleContentPosition`, on unless `disabled`). In JavaScript it
  remembers the first visible row and, after each layout, moves its `ScrollAnchor` by however far that row moved; the
  native scroll view (`minIndexForVisible: 0`) then shifts the offset to keep the anchor still. So rows that come in
  above you never move what you're reading. At the top, that's what hides new mail.
- React Native's `maintainVisibleContentPosition.autoscrollToTopThreshold` (documented in React Native's ScrollView and
  in FlashList's props, which pass it through): after that shift, if the offset before it was within the threshold of
  the top, the scroll view animates to offset 0 (`setContentOffset:animated:`, UIKit's own scroll animation).
- Plan 477 assumed the Inbox list rests at a negative offset under the header, so a scroll to 0 would tuck the first row
  under it. Wrong for the Inbox: it sits under an opaque bar (`barTitled`: `headerTransparent: false`), with the pills
  above the list, not over it, and rests at 0 (checked on the simulator). Pushed mailboxes and Search keep the stack's
  defaults (a large title over a transparent bar on iOS), so they rest at a negative offset, and React Native's scroll
  to the top is to 0, not to that rest.

## Design

On the Inbox (`showsNew`, set by Mail's pill list only), on iOS, with Reduce Motion off, `ThreadList` passes
`maintainVisibleContentPosition={{ autoscrollToTopThreshold: 40 }}`:

- **At the top** (the offset within 40 pt of 0: the first row all but fully on screen), rows that come in above the first
  one are kept off screen for that frame, then the list scrolls up to show them: UIKit's scroll animation (about 300 ms,
  its own curve, on the UI thread, nothing in JavaScript). The rows on screen glide down and the new mail comes in from
  the top. That's the glide plan 477 §1 wanted, without a second animation.
- **Further down** (reading row 20), FlashList holds your place as today. Nothing moves.
- **What counts as "above"**: anything above the first visible row: new mail, or a conversation a reply moves to the top.
  Undo is unchanged: its glide (plan 399) goes through FlashList's layout-animation path, which skips the place-keeping
  correction, so the threshold never fires for it.
- The pull to check for mail: the list is pulled past the top (negative offset), so new rows that come with it also
  scroll into view as the spinner goes.
- **Not elsewhere**: pushed mailboxes and Search rest below 0 under their large titles, so a scroll to 0 would tuck the
  first row under the bar. They keep today's behaviour (FlashList holds the place).
- **Reduce Motion**: no threshold, so the list holds its place as before. An instant jump to the top instead would race
  FlashList's own correction; new mail is a pull away, as today.
- **Android**: no threshold (React Native's support there differs); unchanged.

No change to `usePaged`, `paged.ts` or the acts: plan 477 §1's arrival detection (which push a change came from, the
first visible index) isn't needed. The list itself knows where you are, at the moment it lays the rows out.

## Tests

- `thread-list.test.tsx` (FlashList mocked): with `showsNew` on iOS the list passes `{ autoscrollToTopThreshold: 40 }`
  (never `disabled`); without `showsNew`, under Reduce Motion, or on Android it passes nothing (FlashList's default).
- Visual: a Release simulator build with a film-only patch (never committed) holding back the Inbox's two newest rows
  and letting one in 5 s and 10 s after it shows. Filmed before (plan 477's build: lands above the screen) and after,
  read frame by frame. Also filmed: rows arriving while scrolled down (nothing moves) and a pull at the top.

## Performance

Nothing new runs: the threshold is one prop object, a module constant so its identity never changes, and one number on the native scroll view, read only when FlashList's anchor moves. No
JavaScript per frame, no listener, no timer.

## Out of scope

- Android, pushed mailboxes and Search (above).
- The desktop: new mail already slides in at the top (plan 352).
- A count or "new mail" pill when you're further down.
- A refresh whose result has the same length but a large prepend (old rows dropped at the end): FlashList's own anchor
  handling, as before this plan.

## Revisions after the Codex review

The critique (12 points) changed:

1. **Inbox only** (#1, #8): pushed mailboxes and Search sit under a transparent large title and rest below 0, where the
   scroll to 0 would hide the first row. The threshold is gated on a `showsNew` prop, which only Mail's pill list sets.
2. **Reduce Motion** (#2): no threshold, rather than claiming the system's scroll is exempt. An instant reveal was
   considered and dropped: it would race FlashList's correction.
3. **iOS only** (#11).
4. **Undo** (#6): the plan claimed Undo's row now comes into view; it doesn't (layout-animation path skips the
   correction). Claim removed.
5. **Same-length prepend** (#4): FlashList's existing behaviour; recorded as out of scope.
6. **Device checks** (#9): scrolled down and a pull, filmed (below).

## What the simulator showed

Release build on an iPhone simulator, film patch holding back two rows:

- **At the top**: each arrival (about 5 s and 10 s in) scrolls into view; frame by frame the rows below glide down over
  about 270 ms and the new row comes in from the top. Before (plan 477's build) the same arrivals landed above the
  screen with nothing moving.
- **Scrolled down**: every frame across both arrivals is identical; the place holds.
- **A pull at the top**: the spinner shows and the list settles back without a jump.

## What the Codex code review changed

No production bugs. The test passed `showsNew` in every case, so a default flipped to `true` would have stayed green; it
now also renders a list that doesn't pass it (every caller but Mail's pills) and expects FlashList's default. Mail's
pill list setting it is checked on the simulator, not in a unit test (the screen has no render test).
