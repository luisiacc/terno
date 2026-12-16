# 477 · The phone's motion that earns its place

## The request (owner, 2026-12-15, verbatim)

> search on our phone app, opportunities for cool and nice animations, they must delight people when they see it while not being overdone

then, on the six opportunities found:

> ok proceed to do al 6 of those

> and show me the before/after of the animations, you have to visually verify them

## What exists

Plan 399 gave the phone its motion vocabulary: rows that leave glide the rest into place (`ui/list-motion.ts`'s native
layout animation for FlashList, `ui/leaving.tsx`'s `ROW_MOVE`/`ROW_OUT`/`ROW_IN` for What matters), the swipe, the More
sheet, the snack, one haptic vocabulary, and Reduce Motion read live (`useReduceMotion`, `reducedNow`). Motions there run
140–300 ms, the owner's exception to the 100 ms cap for the phone (plan 399 §4). Plans 196 and 199 withdrew a seal and a
date arriving on the desktop's send ("it flashed"): nothing here goes near sending.

Six places still change in one frame:

1. **New mail at the top of a list** (`ui/thread-list.tsx`). A refresh that brings a conversation in at the top
   (new mail, a reply that moves its conversation up, an account's first download) redraws the list with every row a
   row lower. The desktop bridges it (plan 195); the phone doesn't.
2. **What matters going clear** (`app/(tabs)/(matters)/index.tsx`, `ui/clear-sky.tsx`). Finishing the last item swaps
   the lead's sentence for the sky in one frame.
3. **The summary card as its words come** (`ui/reader-ai.tsx`). A summary written while the reader is open goes from
   one line ("Summarizing…") to several, and everything under it drops by that much at once.
4. **The reply answers as they come** (`ui/reader-answers.tsx`). Chips written while you read pop in at the thread's foot.
5. **Pro confirmed** (`app/settings/pro.tsx`, `ui/pro-step.tsx`). A haptic and a snack, and the page is gone in the same
   frame: the one purchase most people ever make here has no moment.
6. **The unread dot on a swipe** (`ui/thread-row.tsx`). Read or Unread from a swipe makes the dot vanish or appear while
   the row springs back.

## Design

Every motion here: transform and opacity only, or the native layout animation plan 399 already uses; on the UI thread;
nothing per frame in JS; nothing when Reduce Motion is on, or a quieter fade where the change itself needs a bridge.
Nothing while a screen is out of sight. One curve family: plan 460's strong ease-out `bezier(0.23, 1, 0.32, 1)` for
things arriving, plan 399's springs and `ROW_MOVE` where rows move.

### 1. Mail arriving at the top glides in (withdrawn, see "What the simulator showed")

Designed as a native layout animation armed for the refresh that brings rows in above the first one. Not built: on the
simulator, new mail arriving while the list is at its top lands **above** the screen, so there is nothing to glide.

### 2. The sky clears: the sun comes up

Only when What matters goes from not clear to clear **while it's on screen**: never on opening the tab, coming back to
it, switching space, or the first answer. The screen keeps whether the last answer it drew in sight was clear
(`useClearing(clear, shown, space)`, `lib/clearing.ts` pure + hook) and hands `ClearSky` `rises`.

`ClearSky` with `rises`:
- the sun (both circles) starts 22 units lower, under the horizon's clip, and rises to its place over 700 ms on a spring with no
  bounce (`withSpring`, `dampingRatio: 1`), its glow fading in with it;
- the words fade in over 220 ms after 160 ms (`FadeIn.delay(160).duration(220)`, the strong ease-out).
- Before 6:00 and after 18:00 the sun rests at the horizon's foot (plan 222): a sun rising at night reads wrong, so it only
  fades in (300 ms).

The lead's sentence leaves with the 140 ms fade (`ROW_OUT`). No haptic: the act that cleared it was felt. Reduce Motion:
the sun and the words fade in over 150 ms, with no rise.

The sun's circles become Reanimated animated SVG components (`Animated.createAnimatedComponent(Circle)` with
`useAnimatedProps` on `cy` and `opacity`). That's two circles on a still scene, once.

### 3. The summary card grows into its words

When the summary goes from `writing` to `ready` while the reader shows it, the card's growth and everything under it
move together: the native layout animation, armed for that commit (`animateNextLayout(GROW)`, beside
`animateNextListChange` in `ui/list-motion.ts`). Its settings: 240 ms, `update` eased in and out, no `create`/`delete`
(the words already fade in: `FadeWords`). It's armed in the card's subscription before the screen hears the change
(`useCard`'s `before`), where the previous state is still known.

Not armed when:
- the summary was already there (`ready` straight from the store, as most are);
- it failed;
- the reader's anchor is still holding a message it was opened at (`anchor.holds()`, new). There, the anchor scrolls
  the message back with an unanimated scroll as the content grows, and a glide would fight it;
- Reduce Motion is on.

### 4. The reply answers come in, one after another

When the reply goes from `writing` to `ready` in the reader's sight (the same `before` hook), the reader notes that
row as arrived. `ReaderAnswers` takes `arrives`, and with it each chip fades in and rises 4 pt over 180 ms on the strong
ease-out, 40 ms after the one before. Chips the reader opened with, and chips coming back as the composer closes, appear
as they do today. Reduce Motion: no rise, no stagger, a 120 ms fade.

### 5. Pro confirmed: a check, then the page goes

`ProOfferPage` takes `welcomed`. When it's set, the dock's buttons fade out (150 ms) and a check takes their place,
centred over the dock (which keeps its height, so nothing on the page moves). The check is the accent disc with
`Icon check` in `onAccent`, rising from 0.8 to 1 on a spring with a small bounce (`dampingRatio: 0.72`, about 450 ms) as
it fades in, with "Pro is on." under it (the existing `mobile.pro.apple.bought`). The haptic's success lands as the
check shows (it moves from before the snack to that moment). The page then waits 900 ms from the check and goes as it
does today. The snack still says it on the screen it lands on, unchanged, for VoiceOver too.

`useProWelcome()` (`ui/pro-welcome.tsx`) holds this: `welcome(then)` sets `welcomed`, feels the success, and runs
`then` once after the hold. A Back or a swipe meanwhile runs `then` at once, and the timer never runs it twice. Both
places use it: Settings' Pro page (its purchase, and Pro arriving while the page is open), and setup's step (a purchase
made, not a restore that found none). Reduce Motion: the check fades in over 150 ms with no scale, and the hold is the
same, so it can be read.

### 6. The unread dot answers the swipe

The dot is always drawn as an `UnreadDot` (`ui/unread-dot.tsx`): an `Animated.View` whose scale and opacity follow
`thread.unread`.

- When the same conversation's flag changes on a live row, it animates. Read shrinks it to 0.4 as it fades, over 150 ms
  on the strong ease-out. Unread grows it from 0.6 as it fades in, over 160 ms.
- When the row is recycled for another conversation (a different id), the dot is set at once.
- The still rows (onboarding, Settings' previews) never animate.

So scrolling never animates a dot. Reduce Motion: set at once.

## Tests

- `lib/clearing.test.ts`: rises only on a not-clear to clear change in sight. Not on the first answer, not on coming
  back clear, not on a space switch, not when it was already clear, and again after it clouded over in sight.
- `lib/reader-anchor.test.ts`: `holds()`. True once placed; false released, and false before anything was placed.
- `ui/reader-ai` (existing `ask-answer`-style render tests, or a new `reader-ai.test.tsx`): writing to ready arms the
  grow once. Ready from the store, failed, a held anchor and Reduce Motion don't. The reply's writing to ready marks it
  arrived, and a ready one from the start doesn't.
- `ui/reader-answers.test.tsx`: `arrives` gives each chip its entering animation with the stagger. Without it, and with
  Reduce Motion, the chips are as before.
- `ui/pro-welcome.test.tsx`: `welcome` runs `then` once after the hold, and at once on leave. The success is felt once.
  A second `welcome` does nothing.
- `ui/unread-dot.test.tsx`: same id with a flag change animates; a new id doesn't; the still row doesn't.
- Visual: Release simulator builds before and after, each moment recorded on the simulator. Frames from the recordings
  are looked at before and after, light and dark where the colours matter.

## Performance

No new work on a hot path, and no scroll listener anywhere. The dot is one
`Animated.View` per row in place of a conditional `View`, with no work until its flag changes. The sun is two animated
circles, once. Nothing runs at rest: no timers except the Pro page's one 900 ms hold.

## Out of scope

- Anything on sending (plans 196 and 199 were withdrawn).
- Tab switches, the pill tabs and search results: used hundreds of times a day, or read as you type.
- Ask's question bubble: plan 438's anchoring already moves it.
- What matters' rows on opening.
- Android's look of each, beyond running the same code. Android's layout animation is the same API; seen on iOS only.

## Revisions after the Codex review

Codex read the plan against the code (`codex exec -s read-only`). Each of its twelve points changed the design; where
this section and the design above disagree, this section is what's built.

1. **Answer chips come as a direct `ready`.** The backend sends `ready` straight away when the model offers choices,
   with no `writing` before it. So "writing to ready" never catches them. `ReplyShown`'s ready case carries `arrived`,
   set only on the `aiReply` event path (a reply finished while the reader is open), never on an ask answered from the
   store or a reply given back as the composer closes. `ReaderAnswers` staggers only when `arrived` is set.
2. **Setup never celebrates a purchase still to be confirmed.** The check shows only for `next.confirmed`. A received
   purchase keeps its own line and goes on at once, as before. The snack's words stay the step's own (`next.line`).
3. **No second navigation during the hold.** The hold's timer is cleared when the page unmounts, so `then` never runs
   once the page has gone. While welcomed, the swipe back, the header's Back and setup's Close are off. Removal isn't
   prevented (`usePreventRemove`), because the page's own `replace` at the end would be refused.
4. **The dock keeps its height and goes quiet.** `WelcomeDock` keeps the buttons as they last were before the welcome
   (the purchase's end changes them) and fades them where they are. They take no touch and are hidden from VoiceOver.
   The check sits over them, absolutely positioned.
5. **The summary's glide is scoped.** Native `LayoutAnimation` is one pending configuration per commit, so it could be
   consumed or overwritten by another update. The reader's moving parts take a Reanimated `LinearTransition` (`GROW`,
   240 ms, plan 399's in-out) only while `growing`: the card, the follow-ups, each message and the tail. `growing` is
   set a frame before the summary lands (`useSummaryShown`) and dropped after the glide.
6. **The card clips its words.** `AiCard` is an `Animated.View` with `overflow: hidden`, so the new text never paints
   outside the card while it grows.
7. *(Withdrawn with §1.)* **Only the receiving list is prepared.** `animateNextChangeOf(list)` prepares that list alone for the next layout,
   not every mounted FlashList (frozen pills keep their offset correction).
8. *(Withdrawn with §1.)* **An arrival is a refresh's.** `Paged` says what each push came from (`top`, `page` or `act`). Only a `top` refresh
   in sight, outside search, can glide. Acts and their rollbacks, such as Undo, never glide. Rows compare by id. When
   more arrived than the old first row's place (it fell out of the loaded rows), it's not an arrival and the list
   changes as before.
9. *(Changed by the code review, 4.)* **No sunrise on coming back.** Out of sight, `clearing` forgets where it stood. The answer kept from before and the
   catch-up asked on return only set a new baseline. The hook runs before the screen's early return. "None yet" is
   unknown, never "not clear".
10. **The sun starts under the horizon at every hour.** It starts one disc radius under the horizon line
    (`y + 8.5`), wherever the clock puts it. The glow fades in on its own value. The entrance is fixed at mount (rise by
    day, a fade at night, still otherwise), so the clock moving never replays it.
11. **The dot answers only a swipe or menu act.** `thread-menu`'s `actOn` notes the read or unread act for that thread
    (`read-acts.ts`), and the dot takes it once, within 4 s. Opening a conversation, another device, a refresh or
    recycling sets the dot at once. The dot is keyed by thread id. Rows in pictures (`inert`) draw a plain view.
12. **Within the phone's 140–300 ms, instant under Reduce Motion.** The check is a 280 ms keyframe (0.8 to 1 and 0 to
    1 on a back-out curve), not a spring. The chips run 180 ms each (the last starts 80 ms in). The summary's glide is
    240 ms and the dot's 150/160 ms. Under Reduce Motion nothing moves or fades: the chips, the card, the dot,
    the check and the sky are all set at once. The one exception is the sunrise: **600 ms**, on the strong ease-out,
    proposed with that length in the six the owner approved. It runs once per clearing and never on a hot path. It
    is flagged for the owner to shorten if it reads slow.

The text under the check ("Pro is on.") is dropped: the next screen's snack says it, for VoiceOver too, and two
messages for one event read as noise. The success haptic moves to the moment the check shows.

## What the simulator showed

Each moment was filmed before and after on Release simulator builds (sample mailbox, light), and the recordings were
read frame by frame. Three things changed because of it.

1. **§1 is withdrawn.** FlashList 2 keeps the visible content in place (`maintainVisibleContentPosition`, on by
   default, `minIndexForVisible: 0` on the native scroll view). When a refresh brings rows in above the first visible
   row, the view stays anchored to the old first row and the new mail lands above the screen. That happens in today's
   build too: you only see new mail by pulling down or scrolling up. A layout animation there has nothing visible to
   move. React Native's `autoscrollToTopThreshold` would scroll to the new row, but it animates to a raw offset of 0,
   and this list rests at a negative offset under the large header (`contentInsetAdjustmentBehavior="automatic"`), so
   it would tuck the first row under the header. Fixing that means deciding whether new mail should show itself at
   all, so it is left for the owner as its own change. The glide could then ride on it.
2. **The dot waits for the row to come home.** A swipe's act lands as the finger lets go, while the row is still out
   to the side. The 150 ms answer played off screen and was all but invisible. The dot now waits 120 ms
   (`DOT_WAIT_MS`, about four frames, measured on the recording), so 120 + 160 stays within 300 ms.
3. **The Pro haptic is felt as the check settles.** Fired with the check's first frame, the success feedback (and its
   sound) stalled those frames: the buttons and the check switched in one frame. Moved to `CHECK_IN_MS`, the cross-fade
   and the scale show. A frame or two at the start can still drop on the simulator.

The sky was filmed with the hour forced to the morning, because the real clock was past midnight (where the sun only
fades in, plan 222).

## Codex code review

Codex reviewed the change (`codex exec -s read-only`, the plan and the diff of this change's files) and made eleven
points. Ten changed the code, each with a test that fails without the fix:

1. **A purchase's answer after the page has gone** (the purchase outlives its page) felt the success and ran the way on.
   `welcome` now does nothing once its page has unmounted.
2. **Pro arriving while the page is open** (Ask to Buy approved) took its buttons away a render before the welcome
   froze them, so the check sat over a shorter dock. Settings' page counts Pro itself as welcoming from that first render.
3. **The answers came in again** after Reply hid them and an empty composer gave them back. `replyArrival`
   (`lib/ai-replies.ts`) lets an arrived reply's answers come in only the first time they show.
4. **A quiet return lost the next sunrise.** Coming back forgot where What matters stood, and a return with nothing
   missed asks nothing, so the person's own Done after it only set the baseline. Now an answer out of sight sets where it
   stands without rising, and coming back the answer drawn is the baseline: whatever next changes it in sight rises,
   including the catch-up a return asks when something happened meanwhile. That empties rows the person is looking at,
   so the sun coming up there is honest. This replaces revision 9.
5. **The reader's own Read or Unread** was noted for the list's dot, which then played as you came back. Only a list
   row's act is noted now; the reader's list comes back to it set.
6. **A retry's writing, or a failure, during the glide** left `growing` on. Any state other than an arrival now turns
   it off at once. The glide's own end still waits 160 ms past its 240 ms, a margin for its frame's delay.
7. **The summary or the answers arriving while the app was away** could play as it came back. Both now come in only
   while the reader is in front (`useShown`).
8. **The dock lost its 6 pt gaps**: the welcome's wrapper sat between the dock and its buttons. `ProOfferPage` takes
   `welcomed` and lays the buttons out inside the welcome's dock itself (as the design first said). Seen on the simulator:
   the dock is spaced as before.
10. **Every recycled row set up an animated dot.** A dot at rest is a plain view again. Only a dot answering an act
    mounts the animated one (`MovingDot`), switched before paint so it never blinks. Reduce Motion is read at the act
    (`reducedNow`), so rows hold no subscription. Seen frame by frame on the simulator: the dot shrinks away and grows
    back once the row is home, with no blink.
11. **Acts no dot took stayed in the map.** Each new act now drops any older than the 4 s window.

Not changed:

9. **VoiceOver hears nothing when Pro arrives on its own.** That path closed the page silently before this change too:
   My Account then shows Pro. Left as it was.
