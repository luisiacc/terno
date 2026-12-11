# 399 · The phone's motion and haptics

## The request (owner, 2026-12-11, verbatim)

> we need better transitions and animations, and haptic feedback in the app, it needs to be world class. lets do a pass here, also tell gpt astra 6.3 to make a pass for ui/ux and possible haptic feedback. when sliding emails or items in the what matters, first we need better ui for hte optiosn that show on the right with better colors, but when it goes agay, the current list doesn't animate the removal and the bottom of the list going up, it just happend, we need animations there.

## What existed

- `SwipeRow` (plan 397 §1): full-height rectangles in borrowed palette colours (Archive in Later's purple, Read in the unread dot's blue, both under 3:1 with white words in dark). On release the row sprang back to 0, even for an act that removed it. Release used `x + velocity × 0.08`, so a short flick could archive, ignored a cancelled gesture, and gave the trailing side the leading side's line. No haptic, no visual detent. Several rows could stay open at once.
- Lists: the thread list hides a row at once (`list.hide`), and FlashList redraws the rest in their new places with no motion. What matters awaited the act's RPC and the `todayChanged` refresh, so a swiped row sprang back and then vanished, and the rows below jumped.
- Haptics: only a success on a connected account or bought Pro, and the onboarding reel's own.
- Reduce Motion was honoured by onboarding and the reel, not by the stacks, sheets, the snack or the swipe (which read Reanimated's launch-time value).

## Astra's UI/UX and haptics review (gpt-6.3-astra, read-only)

A 23-point review; this plan takes the swipe, list and haptic points (its P0 1–8 and P1 9–10, 11's sheet motion, 15's send haptics) and leaves the rest as follow-ups (below).

## Design

1. **Lists glide** (`ui/list-motion.ts`). `animateNextListChange()` arms RN's native layout animation for the next commit (260 ms, moves eased in and out, comings and goings faded) after each mounted FlashList stops recycling for that render (`prepareForLayoutAnimationRender`, `useFlashListMotion`). The thread list's acts call it just before `list.hide` (`thread-menu.actOn` when `actLeaves`, category and Move choices), Ask History's delete, and the snack's Undo. `actLeaves(place, action)` in `@terno/client/thread-actions` is the one rule, also `actOnThreads`'.
2. **The swipe** (`ui/swipe-row.tsx`, `ui/swipe-math.ts`, `ui/swipe-open.ts`). Rounded, inset faces (14 pt continuous corners, 6 pt apart and from the edges) in dedicated fills (`theme.SWIPE`: Read blue, Archive purple, Delete red, Done/Restore green, Later indigo, More grey, each ≥ 5:1 under white). The act's line is the finger's own displacement, `max(half the row, that side's buttons + 40)`, with 14 pt hysteresis; a flick only opens or shuts. Armed, the act's face takes the side (More gives its room back), its glyph swells to 1.12 and `haptic.armed` ticks once each way. A cancelled gesture returns where it began. Grabbing a settling row takes it where it is. An act that leaves slides the row off (180 ms strong ease-out), then runs; the list closes the gap. One row open at a time; a list's scroll closes it. The leading 24 pt belongs to Back.
3. **What matters and a person's page leave at once** (`ui/leaving.tsx`). The screen keeps the keys of rows acted on, `running` then `done`: out while the act runs, back if it fails, out until the list's next answer once done (an answer that came meanwhile already has it, so the row comes back to be placed by it: Later's Coming up). What matters is an `Animated.FlatList` with `itemLayoutAnimation` (220 ms, eased in and out) and a 140 ms fade for a row leaving from its menu; the person page moves its items and what's below them the same way.
4. **Motion caps.** The owner asked for these motions; they run 140–300 ms, above the `--motion` 100 ms cap, as the reel's did (plan 398). Under Reduce Motion each is instant.
5. **One haptic vocabulary** (`lib/haptics.ts`): `armed`, `act`, `destructive`, `selection`, `success`, `warning`, `error`; iOS generators on iPhone, `performAndroidHapticsAsync` constants on Android; none in the background; the same moment within 60 ms is felt once. Wired: a swipe arming; a swipe button tapped (Delete firmer); the reader's Archive and Delete; Undo; a send held for Undo (`act`), sent at once (`success`), refused for its recipients (`warning`) or failed (`error`). None on a full swipe's release (the arming was felt), menus, scrolling or snacks.
6. **Reduce Motion everywhere**: the tab stacks and Settings push and pop without motion, Mail's first Inbox too; the composer and full-message sheets present without sliding; the swipe, Write and Undo Send read the live setting (`useReduceMotion`).
7. **The More sheet and the snack.** The sheet no longer slides its dim with it: the dim fades while the panel rises by its own height on iOS's sheet curve (300 ms in, 220 ms out), the last menu drawn until it's gone; rows show iOS's pressed fill. The snack rises 14 pt as it fades in (220 ms) and sinks as it goes (160 ms); a replacing snack crosses over the last.
8. **Write over the composer** (Astra 8): while Write's sheet is open the composer can't be swiped away under it (iOS ended the outer sheet before the host heard); Back and Cancel close Write first.

## Tests

`swipe-math.test.ts` (lines, hysteresis, flick, cancel, open/shut), `swipe-open.test.ts`, `leaving.test.ts` (running, done, answered, failed), `list-motion.test.ts` (prepare then arm; Reduce Motion), `haptics.test.ts` (platform mapping, de-dup, background), `thread-actions.test.ts` (`actLeaves`). Gestures, timing and haptic feel are checked on the simulator by recording and on a device.

## Out of scope (Astra's other points, follow-ups)

Pull-to-refresh that waits for its sync and offers Retry (12), the reader's anchor as HTML grows (13) and message expansion (14), composer errors at their field and the keyboard bar (15–16), one measured stack for Undo Send above a snack (17), Drafts keeping its list through a refresh (18), the reel's haptics trimmed to two (19), disclosure chevrons and settings ticks (20), Newsletters' and Ask History's loading and failure states (21), scrolling to a new Ask follow-up (22), success on reconnect and purchase in Settings (23), a drag-down to dismiss the More sheet.

## Revisions after Astra's code review (gpt-6.3-astra, 8 findings, all taken)

1. An accepted swipe ran its act only if the slide-off animation finished; a scroll, another row or recycling could cancel it after the person had felt it. The act now runs on a timer the length of the slide, which outlives the row, and the row takes no gesture once leaving.
2. A row slid off where nothing would take it out (a person's conversations, `list: null`): a failed Delete left it off screen. It slides off only where its list hides it and puts it back on failure (`thread-row.test.tsx`).
3. `useLeaving` let a done row back on any answer that came while its act ran, which could predate the act (another row's refresh). A done row now waits for the first answer after it's done (`leaving.test.ts`).
4. The snack's Undo armed the list animation for every Undo, including Ask History's, whose row comes back only after two round trips. Only the thread acts' Undo arms it now, just as their hold ends.
5. The closing More sheet still took taps and dropped back to its parent menu. Closing, it keeps what it shows, takes no taps, and is hidden from the screen reader.
6. The swipe faces' swell and More's room still animated with Reduce Motion turned on mid-session; they take the live setting.
7. Undo Send's border went on draining when Reduce Motion was turned on; the deadline and announcement are now separate from the drain, which fills or resumes from what's left.
8. Settings' own sheet still slid in under Reduce Motion.

## Found on the simulator: a mailbox from before the rebase

The first launch of this build on the simulator's mailbox (left by the last TestFlight build) failed: "Migration v96 … duplicate column name: sync_acct". The builds before the rebase numbered plan 371's two steps 94 and 95; main's plan 391 took 94, so those became 95 and 96. A phone at the old 94 or 95 has 371's steps and not 391's. `migrate` now recognises that shape (`shared_sends` without `threads.sent_date`), runs 391's step in that place, and goes on (`migrations.test.ts`). It's shape only, and only those phones ever reach it.
