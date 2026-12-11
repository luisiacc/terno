# 396 · What matters, shown: the onboarding's page 2 as a five-second reel

## The request (verbatim)

> i'm not seeing the section with the 'what matters' section, for that section i think lets do a nice animation there, where multiple items from the inbox(about 40) get highlighted  and summarized and translated into 3 items in the 'what matters' , and this with a really nice animation and like 5 seconds, use whatever is better for this(maybe hyperframes), you can also add sound there and effects, this needs to have an impact.

## What exists

- Plan 386's intro pager (`apps/mobile/src/ui/onboarding.tsx`, `IntroPager`): page 1 is Terno (three still Inbox rows), page 2 is What matters (`MattersPreview`: three still What matters rows, `FeedItemStill`, and Maya's AI card, `AiCardView still`), each over its title and words.
- The sample (`packages/client/src/onboarding-sample.ts`, `onboardingSample`): page 2's three rows are the desktop's Pro cast (`proSampleCast`): Lumio's missed bill, Maya's dinner, Daniel's question. Built once as the pages open, dated relative to now, en and es.
- Reanimated 4.7 and react-native-worklets are in the app; `expo-haptics` (plan 386, `lib/haptics.ts`); `useReduceMotion` (`ui/reduce-motion.tsx`). No audio module yet.

## Native, not a video

HyperFrames renders video. A video here would be fixed to one language and one theme. en and es in light and dark is four files of a few MB each. Its text would also be soft at the phone's scale, and it couldn't use the app's own rows. The reel is drawn by the app instead:

- it uses the real rows, so what it promises is what What matters looks like
- it follows the palette, the language and Dynamic Type's row count, as page 1 does
- it costs a few KB of code and two short sounds

## Design

### The story (≈5 s, one clock)

One shared value runs from 0 to 5000 ms with `withTiming` (linear); every element reads its style from it through `interpolate`. The timeline (`lib/matters-reel.ts`) is a pure table of phases and marks, tested without React.

| Time | What happens |
|---|---|
| 0.0–1.6 s | **The pile.** Forty compact Inbox rows (sender in semibold, the subject after it, one line each, the stream's own small size) rush up through the picture's window, fast then easing: a crowded morning. The edges fade under masks so rows enter and leave softly. |
| 1.3–2.5 s | **The ones that matter.** As the stream settles, seven rows light up one after another (≈150 ms apart): an accent wash and a 3 pt accent bar slide in under each, which lifts a little. Each light gives a soft rising tick and a light haptic (the first three only). The other 33 dim to a quarter. |
| 2.5–3.4 s | **Summarized.** The dimmed rows fall away (down, fading, slightly smaller). The seven lit rows fly together into three stacks: Lumio's three into one, Maya's two into one, Daniel's two into one. The stacks are cards, slightly offset, like a deck being squared. A soft whoosh. |
| 3.4–4.4 s | **What matters.** Each stack turns into its What matters row: the real `FeedItemStill`, with its time to act (Was due yesterday, Today, since Dec 9). Springs are staggered 120 ms, with a three-note chime and the success haptic as the last one lands. |
| 4.4–5.0 s | **Kept.** Maya's card (summary and two answers) rises in under the rows. The picture now rests exactly as page 2's still does today. |

### Playing, replaying, stopping

- It plays when page 2 becomes the page shown, swiped or by Continue. Leaving page 2 stops it (clock, sounds and haptics cancelled), and coming back plays it again from the start.
- A tap on the picture replays it (with `hitSlop`, no visual button: the page's words and Continue stay the page's actions).
- Reduce Motion: the end state, no sound and no haptics, as page 1's still. VoiceOver: the picture stays hidden, as today. The page's words say what it shows.
- Small phone or large text (`rows === 2`): the stream keeps its 40 rows (the window is shorter), and the end shows two What matters rows and the card. The Lumio stack still forms, then leaves upward with its row, so the count stays honest (3 → 2 shown).

### Sound

- `expo-audio`, two short files in `apps/mobile/assets/sounds/`: `tick.m4a` (a soft, short sine pluck, ≈60 ms) and `chime.m4a` (three rising notes, ≈700 ms), plus `whoosh.m4a` (filtered noise, ≈350 ms). They are made here with ffmpeg's synthesis (`scripts/reel-sounds.sh`, committed), so nothing to license and the recipe is in the repo. Under 40 KB together.
- The audio session mixes with whatever is playing and respects the silent switch (`playsInSilentMode: false`, `interruptionMode: "mixWithOthers"`): a person listening to music isn't interrupted, and a silenced phone stays silent. The haptics still play.
- The players are made when the pager opens (plain imports of the assets, no lazy loading) and released when it closes.

### Words

The forty rows' senders are names (people, fictional companies) and are the same in every language. Their subjects go through the catalog, en and es: `mobile.onboarding.reel.N` for N = 1…40. The seven that matter are written to tie to the three rows. Lumio: "Your December bill", "Payment reminder: €184.20", "Final notice before late fee". Maya: "Dinner on Friday?", "Re: Dinner on Friday?". Daniel: "Q3 roadmap, final draft", "Launch date: the 14th or the 21st?". The other 33 are the noise of a real inbox: newsletters, receipts, sign-in alerts, promotions, shipping, social, calendar.

### Where things go

- `packages/client/src/onboarding-sample.ts`: `reel` joins the sample: the forty rows (`{ id, from, subject, matters: "lumio" | "maya" | "daniel" | null }`) in order, built with `t()` like the rest. It stays portable (no React Native).
- `apps/mobile/src/lib/matters-reel.ts`: the timeline. The phase windows, each lit row's moment, the stack each row joins and its target slot, the sound and haptic marks. Pure and tested.
- `apps/mobile/src/ui/matters-reel.tsx`: the picture (`MattersReel`), the clock and the animated rows. It ends on `MattersPreview`'s rows and card, the same components.
- `apps/mobile/src/lib/reel-sound.ts`: the three players and the session, `play(mark)`, `release()`. Behind a small interface, so tests stand in.
- `IntroPager` swaps `MattersPreview` for `MattersReel`, passing `playing={page === 1}`.

## Tests

- **Timeline:** phases in order, the whole run ≤ 5.2 s; seven lit rows exactly, each in the stack of the What matters row it belongs to; three stacks; at `rows === 2` the Lumio stack leaves and two rows remain; the marks (ticks, whoosh, chime, haptics) fall inside their phases.
- **Sample:** forty rows, unique ids, and the seven that matter are the three feed rows' threads; en and es both full (the catalog's type check already fails on a missing key).
- **Component:**
  - with Reduce Motion, the end state shows (the three feed rows and the card) and no sound or haptic is asked for
  - not playing, nothing is scheduled
  - leaving mid-run cancels the remaining marks
  - a tap replays from the start
- **Sound:** the session is set to mix with others and respect the silent switch; release frees the players.

## Performance and resources

- Forty-seven animated views on the UI thread, from one shared value. Nothing runs on the JS thread per frame; the marks are scheduled once per run (≤ 12 timeouts) and cleared when the run ends or the page leaves.
- Idle after the run: no clock, no timers; the players are released when the pager closes.
- No network.

## Out of scope

- The desktop's onboarding (its own first-run with the real Pro cast).
- A setting for the sound: it plays only on this page, mixes with others and follows the silent switch.
- Android's haptics beyond what `expo-haptics` gives.

## The motion cap

AGENTS.md caps UI motion at 100 ms. That cap is for the app's controls and transitions, and the reel is an illustration the owner asked to run about five seconds. Reduce Motion (and the app's motion off) gets the still end state.
