# 463 · Onboarding: "Only three" (the reel explains itself)

## The request (verbatim)

> Okay I really like our current onboarding for the phone app. I like it but I think it needs a bit more. I really like the step on the animation we have for "What Matters." I think we can explain it a bit better so they know what's going on.
>
> We can have something that says "43 unread messages" and then we have the cool animation: only 3 of them show. We say "Okay only 3" then the "only 3" disappears, something like that. Maybe have more steps in it because I want them to know immediately when they go through the onboarding: how it helps them and how much having that section helps. It's pretty cool.
>
> I want you to get Fable, Neon, and Astra to talk to each other and to yourself and come up with how to improve the onboarding. […] show me proposals

From the twelve proposals (`docs/design/mobile/explore/onboarding/`, gallery https://claude.ai/artifact/XnK3PBiaQcixT9n6KvJ1i6) the owner picked Fable's revised one:

> lets do fable only three version, start now, show me the video of how it looks

## What exists

Plan 386's intro (`ui/onboarding.tsx`, `IntroPager`): page 1 Terno, page 2 What matters with plan 398's reel (`ui/matters-reel.tsx`, timeline in `lib/matters-reel.ts`, sounds in `host/reel-cues.ts`), then Terno Pro (plan 421) where the App Store offers it, then Add your mail. The reel's forty rows come from `packages/client/src/onboarding-sample.ts`. Under the picture the page says "What matters", the lede and "What matters comes with Terno Pro." from the first frame: nothing says what the picture is doing while it plays. Maya's card ends the reel with two answer pills that do nothing (the whole picture is `pointerEvents="none"` and hidden from screen readers).

## Design

Fable's "Only three" (`fable/R2-only-three.html`) in two steps. **Step 1 (this series)** is the intro; **step 2** (the person's own count in the first sync, and with Pro their own What matters on first open) is a separate plan: the phone's first sync today is the Inbox's "arriving" state, and a counting screen is its own build.

### 1. The sample is 43 unread

The reel gets three more rows of noise (`mobile.onboarding.reel.41`–`43`, en and es) and every row is unread, so "43 unread" is true of the picture. The seven that matter stay in the last thirteen rows (all in view where the strip settles).

### 2. Lumio's three light first

`reelPlan` lights the seven by stack, then by place: Lumio's three reminders (one bill), a pause long enough to read the line that names them, then Maya's two and Daniel's two. Ticks stay one per light, rising.

### 3. The words move with the picture (the title's own place)

The words under the picture become a caption track on the reel's clock, each beat crossfading in place (no box, no badge):

| Clock | Title | Line |
|---|---|---|
| 0 – Lumio lit | **43 unread** | Which ones need you? |
| Lumio lit – gather | **43 unread** | Three emails, one bill. |
| gather – card | **Only 3 need you** (43 rolls up and away, "Only 3" rolls in) | A bill to pay, and two people waiting for an answer. |
| card – end, then still | **What matters** | Out of 43 unread, these 3 stay here until you've taken care of them. |

"What matters comes with Terno Pro." stays under the track from the first frame (honest about paid AI; it never moves, so the track never jumps). The track's height is its tallest beat's: the beats are stacked in one place, so nothing under them moves.

Timeline (`REEL`, ≈ 6 s): rush 0–1.4 s; Lumio's three light 1.4–1.7 s; Maya's and Daniel's four 2.2–2.6 s; the breath and the fall 2.9–3.4 s; gather 3.0–3.75 s; the stacks resolve from 3.75 s, 110 ms apart; "Only 3" holds; Maya's card rises and "What matters" comes at 5.0 s; end 6.0 s. Sounds and haptics keep their roles (ticks, whoosh, chime, two haptics).

Reduce Motion or VoiceOver: the end, still (the last beat's words). The earlier beats are hidden from screen readers; the last beat's title is the page's header, as today.

### 4. One answer, tried on the sample

Once the reel has ended (or at once, still), Maya's pills work: a tap writes a short sample reply into her card, word by word (the app's own fade), with "Sample draft to Maya", "Nothing is sent." and "Change answer" (back to the pills). "I can't make it" writes a polite no. Nothing is sent, nothing is ticked, the count stays 3. A light selection haptic on the tap. The card's pills, draft and Change answer are reachable by VoiceOver (the rest of the picture stays hidden); a tap announces "Sample draft to Maya. Nothing is sent." Leaving page 2 and coming back replays the reel and puts the pills back.

Under the card a quiet line: "Sample mail · try an answer, nothing is sent" (after a tap: "Sample mail · in your own mail you read it, then send").

### Untouched

Page 1, Skip, the dots, Continue (never waits), the Pro step and its place, Add your mail.

## Tests

- `lib/matters-reel.test.ts`: Lumio's three light first, then the pairs, with the reading pause; the captions' beats in order and inside the clock; the seven still in view; the cue order and end.
- `packages/client/src/onboarding-sample.test.ts`: 43 rows, all unread; seven that matter; es written.
- `ui/onboarding.test.tsx` / a new `ui/matters-reel` test: the still shows the last beat; a pill tap shows the sample draft and "Nothing is sent", Change answer brings the pills back; nothing is sent (no outbox call).
- Typecheck and lint; i18n en/es parity.

## Perf and resources

Same single clock on the UI thread; the captions are four stacked texts whose opacity and offset read the clock (no JS per frame). The draft's words fade with the existing component. No timers when idle; nothing built until page 2 is neared (as today).

## Out of scope

Step 2 (own count during the first sync; with Pro, What matters opens on "Only N need you, out of M unread"). The Pro page's words.

## Revisions after the Codex review

Codex read the plan against the code (12 points). What changed:

1. **The end holds.** The runner gained an `ended` callback and an `over` state: once the reel ends, a layout change (Maya's card growing when an answer is tried) no longer restarts it. Leaving the page and coming back still plays it again. Tests: ended once, a stale run's end ignored, layout after the end, leave and return.
2. **Small phones** (`rows = 2`) still draw two of the three while the words say "Only 3" (the third is not on the page; the line under it names the three: a bill and two people). Screen readers hear all three (see the code review, 4). Open: what an SE should draw.
3. **The unlit rows dim with the stream**, so the lit three stand out as they light, not after.
4. **The draft holds its layout from the first word**: the words still to come are written in clear ink, so nothing under the card moves while it writes (a 45 ms tick per word, stopped when done; all at once under Reduce Motion or VoiceOver).
5. **The card is live only after the end** (no taps or focus on pills that are still arriving), and the reel's overlay takes no touches and is hidden from VoiceOver.
6. **One spoken label for the picture**: the sample line, the count, the bill, "Only 3" and the three rows, read once, instead of 43 strip rows.
7. **VoiceOver follows the answer**: focus moves to the draft's title, and back to the answer after Change answer (see the code review, 5 and 6).
8. **The words slots are measured** to their tallest beat, so a long Spanish line never pushes the page.
9. **Sample from the first frame**: "Sample mail" shows under the picture from the start, and the Pro line names summaries and replies too (honest about paid AI).
10. **Chip size** (the answers are 32 pt high, under the 44 pt target) is the shared `ReaderAnswers` component's, unchanged here.
11. **Tests** follow the data: the lit order by slot, the beats inside the clock, the end before 6.5 s. The pill → draft → Change answer flow is checked on the device (the reel is Reanimated; `onboarding.test.tsx` renders by hand and stands it in), not in a unit test.

The old page words (title, lede, `mobile.onboarding.matters.pro`) are gone from `onboarding.tsx`; the reel draws its own words on its clock.

## What the Codex code review changed

Codex reviewed `a1530e6da` (8 findings, all fixed):

1. **Leaving the page puts the answers back** under Reduce Motion and VoiceOver too, where no run starts again to do it; the draft's word timer goes with it.
2. **A screen reader found off resets the scene**: `useScreenReader` assumes one until asked, so the clock sat at the end and page 2 slid in on the finished scene, then snapped back. Now the clock goes to 0 and the end is cleared before the runner starts.
3. **The answers aren't pressable until the end** by keyboard either: `ReaderAnswers` takes `disabled` (Pressable disabled, not focusable), and `tryAnswer` checks `ended`. Test: `ui/reader-answers.test.tsx`.
4. **Screen readers hear all three** on a small phone (the spoken label reads `sample.feed`, not the rows drawn).
5. **One label for the draft**, focused on both platforms: "Sample draft to Maya. Nothing is sent." (the iOS-only announcement, which the focus cut off, is gone).
6. **Change answer returns focus** to the answer it took back (`ReaderAnswers`' `focus`). Test: `ui/reader-answers.test.tsx`.
7. **The sample line holds its height**: its three wordings are stacked and measured, so the words under it don't move when it changes.
8. **The draft's footer wraps** at large text sizes, so Change answer stays on screen.

1, 2, 4, 5, 7 and 8 live in the Reanimated component, which the unit tests render by hand only around; they were checked on the simulator.

## What the simulator showed

Release build on an iPhone 17 Pro simulator, light and dark, recorded from page 1 through the reel to a tried answer and Change answer.

- **A crash at launch**: the words' `span` worklet was defined above the curves it calls. A worklet takes what it calls when it's defined, and in a release bundle a curve defined later is still `undefined` then. `span` now sits below them (the unit tests run the source, not the worklet build, so only a release build shows this).
- **The captions crossed**: the old line fading out and the new one fading in overlapped halfway ("Which ones need you?" over "Three emails, one bill."). Now the old one goes in the first half of the beat and the new one comes in the second.
- The Pro line left "Pro." alone on its last line: it breaks with `push-out` now, as the other lines do.
- The spoken label read "one bill.." twice over: each part loses its own end mark before they're joined.

Open: on the draft, the words under the card rise a few points (the draft is a little shorter than the summary and its answers). What an SE draws (two of the three) is also still open.
