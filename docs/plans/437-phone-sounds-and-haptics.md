# 437 · The phone's sounds and haptics

## The request

> i want to improve haptic feedback, when pressing the pills for inbox,newsletters and stuff like that, the touch needs to feel more bubbly, don't know how else to describe it.
>
> we also need some haptic feedbac kwhen going back, and when clicking an email wether is in the inbox, in the what matters or 'people' section.
>
> clicking in the inboxes from the mailboxes menu should also have haptic feedback.
>
> and also, i want to introduce sound for entering an email(from whenever) and have a sound for that, also a sound when going back, they need to be different sounds and they need to be calm and short and make me feel good, i want 5 proposals of each sound.
>
> this all must be toggleable on settings

(owner, 2026-12-12, about the phone app.)

## What exists

- `lib/haptics.ts` (plan 399 §5): one vocabulary (`armed`, `act`, `destructive`, `landed`, `held`, `selection`, `success`, `warning`, `error`), iOS generators and Android's own constants, nothing in the background, the same moment within 60 ms felt once.
- The Inbox's pills (`ui/pill-tabs.tsx`, plan 419 §2) tick `selection` when a press changes the choice; a pressed pill dims to 0.7. iOS's selection tick is the faintest feedback there is, which is why it doesn't read as "bubbly".
- The Mail menu (`ui/mailbox-menu.tsx`, plans 419 §3 and 429) ticks `selection` on a row and closes: the owner doesn't feel it.
- Opening a conversation (`screens/reader.tsx`) and going back give nothing. A reader is opened from a dozen places (Inbox, lists, What matters' feed, People's person page, Search, Ask, To sort, notifications), all by pushing `readerHref`.
- Sound: only the What matters reel (plan 398, `host/reel-cues.ts`), synthesized by `scripts/reel-sounds.sh`, played with `expo-audio` in a session that mixes with other audio and keeps a silenced phone silent.
- The phone's own settings that the desktop also has live in the mailbox's general settings (plan 423's `phonePreviewLines`, device-only). Things that belong to the phone itself, across both its mailboxes, live in its Documents (plan 386's `onboarding.json`).

## Design

1. **A record of the phone's own: `feedback.json`.** Haptics and sounds belong to this phone, not to a mailbox: the sample mail and your own mail feel the same, and the desktop has neither. So they're a small JSON record in the app's Documents (`host/feedback-record.ts`, as `onboarding.json`), read once a launch, synchronously (a haptic asks on its frame), and held, so a file that can't be written still counts for the launch. `lib/feedback.ts` holds the logic: `{ haptics: boolean; sounds: boolean; open: OpenSound; back: BackSound }`, all on by default, a value it doesn't know read as the default (plan 267's rule, in a file). No backend, contract, sync or export change.
2. **Haptics off means none.** `haptic.*` checks the record before anything else, so the switch silences every haptic Terno makes (swipes, the reel, sends), not only the new ones.
3. **New moments in the vocabulary.**
   - `press`: a finger lands on an Inbox pill (iOS Soft impact; Android `Virtual_Key`).
   - `pop`: it lets go and does its thing, or a Mail menu row is taken (iOS Light impact; Android `Keyboard_Tap`).
   - `open`: a conversation opened (iOS Light impact; Android `Context_Click`).
   - `back`: the screen in front left by Back (iOS Soft impact; Android `Clock_Tick`).
4. **The bubbly pills.** Soft down, crisp up, and a squish you can see: on press-in an unchosen pill gives `press` and shrinks to 0.94 (90 ms ease-out), dimmed as before. On release it bounces back, 2% past full size and home in 100 ms (two timed steps, 55 + 45 ms), and if the press chose it, `pop` (VoiceOver's activation, which never presses in, pops too). The pill already chosen does nothing, as now. Reduce Motion: the dim without the squish, the haptics stay.
5. **The Mail menu's rows** pop as a row is taken (in place of the faint `selection`). Nothing as the finger lands: in a list that scrolls, that may be a scroll.
6. **Opening a conversation.** The reader gives `open` and its sound once, the first time it's in front for real (focused and loaded; not a long press's preview, a link to a conversation that isn't there, or one outside the space), and not again when you come back to it from a page pushed over it. One place covers every way in.
7. **Going back, by hand only.** Every tab's stack and Settings' stack wrap each screen (`screenLayout`) in `ScreenFeedback`, which listens through the screen's own navigation for `removed` (this router's event, after the screen has gone, with the action that took it; the listener stays to the end of the task) and tracks whether the screen was in front. Only the person going back counts: the native stack's back button and edge swipe dispatch `POP` naming the screen they came from (`source`); Android's Back key and an in-app Back control (People's "Back" on a missing person) dispatch `GO_BACK` and say so first (`backByHand()`; the screen in front hears the Back key before the router does). The app leaving on its own (`router.back()` after Archive, a chosen setting, a purchase; `router.dismiss()`; a notification clearing the stack; a replace) gives nothing: that moment already had its feedback. The screen in front, left by hand, gives `back`; a conversation, its back sound too (the sounds pair opening and leaving an email; other pages leave quietly).
8. **The sounds** (`host/ui-sounds.ts`). A player per sound, made when it plays and freed when it says it finished, or 1.2 s after it starts if it never does (expo-audio's Android player wakes on its status timer for as long as it exists, so none stays open while idle), with a long status interval since nothing reads its status. The reel's session (mix with what's playing; silent mode stays silent), set once before the first sound. Nothing plays while the app isn't active or with Sounds off, and what's sounding stops and is freed when the app goes behind or Sounds goes off.
9. **Five of each, kept as choices.** The owner asked for five proposals of each. All ten ship, and Settings lets you choose; a choice plays the sound. Opening: Bubble, Marimba, Glass, Felt, Air (they rise or brighten). Going back: Bubble, Marimba, Wood, Felt, Air (they fall or settle, 2 dB quieter). Defaults: Felt opening and Wood going back (the owner's picks, 2026-12-12, after hearing the five each). Synthesized by `scripts/ui-sounds.sh` (the recipe is the source, as plan 398's), 44.1 kHz mono WAV (no AAC encoder delay), level-matched.
10. **Settings → Sounds & Haptics.** A row in Settings' App section opens a page: Haptics and Sounds switches, and while Sounds is on, an Opening an email section and a Going back section, five check rows each. A note says a phone on silent stays silent. The reel's sounds follow the Sounds switch too.

## Tests

- `feedback.test.ts`: defaults; a partial or unknown record reads as defaults where it's wrong.
- `feedback-record.test.ts`: read once, write on change, a later launch reads it, a broken disk still counts for the launch.
- `haptics.test.ts`: the four new moments on both platforms; haptics off fires nothing; a back within the beat of another moment isn't felt.
- `ui-sounds.test.ts`: sounds off or the app in the background makes no player; a sound plays the chosen file in the reel's session and the player is freed (paused, unregistered, released) when it finishes or after the fallback, even if a step throws; one waiting for the session never starts after a background or a mute; what's sounding stops on either.
- `pill-tabs.test.tsx`: press-in on another pill gives `press`, its press `pop` and the choice; the chosen pill gives nothing.
- `nav-feedback.test.ts`: the screen in front left by hand is felt, a conversation heard; the app leaving on its own is neither; a by-hand `GO_BACK` counts once and only just after; several gone at once count once; each screen listens through its own navigation, hears Android's Back key while in front, and keeps listening to the end of the task; the opening fires on the first focus for real, not on mount, never while not shown.
- `sounds-settings.test.tsx`: the page shows the switches, the choices only with Sounds on, and a choice saves and plays.
- `reel-cues.test.ts`: Sounds off, the reel prepares no players; off while its session opens, none are made; off mid-run, its players are freed and a seek under way never plays.
- Feel and timing are checked on the simulator (the sounds by ear on a device).

## Perf and resources

No work until a sound plays; no timer, listener or player kept while idle. A haptic reads a held object. The pills' squish runs on the UI thread (Reanimated). Ten WAVs, about 300 KB in the bundle.

## Revisions after the Codex review (gpt-6.3-astra, 12 points)

1. `beforeRemove` doesn't exist in the router this app ships (Expo Router's own React Navigation): it emits `removed` after the screen has gone, `POP` for the swipe and the back button. Used, with the listener kept to the end of the task.
2. A navigator's `screenListeners` never hear `removed` (the route is out of its state by then): each screen listens through its own navigation, in a `screenLayout` wrapper.
3. `File.write` is a promise, so the synchronous `try` caught nothing: the record writes with `writeSync` (a few bytes; writes can't overlap). The onboarding record has the same pattern; left to its own change.
4. Several screens removed at once (a reader over a person over a reader, popped to the root) could sound several times: only the screen that was in front counts.
5. A notification clears the stack (`POP_TO_TOP`) before opening its conversation, which would have sounded Back then Open: a jump to the root isn't a back.
6. Opening is counted on the first focus, not on mount (a preloaded or unfocused reader), and not outside the space.
7. The 200 ms "no back right after another moment" rule is gone: a reader leaving on its own marks itself quiet instead.
8. `Virtual_Key_Release` (API 27) and `Gesture_End` (API 30) fail silently below their versions and the phone runs from 24: `Keyboard_Tap` and `Clock_Tick`, which every version has.
9. A cold player plays once loaded on both platforms (iOS `playImmediately`, Android forwards the play), so nothing waits for `isLoaded`. How late it starts is checked on devices.
10. Players are freed on `didJustFinish` with a fallback, and each dispose step runs on its own so a throw never skips `release`.
11. What's sounding stops on background or Sounds off (both platforms would resume an interrupted player on return); the reel opens no players with Sounds off.
12. The release spring is held under the 100 ms cap, the pressed dim stays (alone under Reduce Motion, which is read live), and VoiceOver's activation pops.

## Revisions after the Codex code review (gpt-6.3-astra, 8 points)

1. A reader still loading (or for a missing or out-of-space conversation) opened with sound: it now waits until it's loaded and valid.
2. Every `GO_BACK` was a back, so screens that leave on their own after a choice (Settings' storage age, a purchase, a connected account) gave a second haptic. The rule is now by hand only (§7): the native `POP` names its source, and `GO_BACK` counts only after `backByHand()`. The reader's "leave quietly" marks, and their leak across a mailbox switch (6), went with it.
3. The reel could still sound after Sounds went off during its session or a seek: while it holds players it listens to the switch and stops.
4. The release spring still moved at 483 ms: two timed steps ending at 100 ms, and the test reads the steps' total. (Also found while fixing it: the bounce ran on the chosen pill and under Reduce Motion; it now runs only after a squish.)
5. A sound waiting for the session could start after a background or mute: a generation drops it.
7. The navigation tests now run focus effects only on focus, cover unmount then `removed`, and the by-hand rule.
8. The audio tests check the event name, the session's settings and each dispose step, with `remove` throwing too.

## Still to do

- Feel and hear it on a device (the simulator was in use by another session's reader work during this series): how late a cold player starts, the pills' bounce, the Settings page in light and dark.
- ~~Plan 436's reader Back in the bottom bar should call `backByHand()`~~: done in plan 436's series (`readerExit`'s `felt`).
- ~~The owner picks a default sound each way~~: Felt opening, Wood going back (2026-12-12).

## Out of scope

Sounds for other moments (sending, archiving); the desktop; a volume setting (the phone's own volume decides).
