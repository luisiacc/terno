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
9. **Five of each, kept as choices.** The owner asked for five proposals of each. All ten ship, and Settings lets you choose; a choice plays the sound. Opening: Bubble, Marimba, Glass, Felt, Air (they rise or brighten). Going back: Bubble, Marimba, Wood, Felt, Air (they fall or settle, 2 dB quieter). Defaults: Felt opening and Wood going back (the owner's picks, 2026-12-12, after hearing the five each). The openings became five wooden keys in §14, Hollow the default. Synthesized by `scripts/ui-sounds.sh` (the recipe is the source, as plan 398's), 44.1 kHz mono WAV (no AAC encoder delay), level-matched.
10. **Settings → Sounds & Haptics.** A row in Settings' App section opens a page: Haptics and Sounds switches, and while Sounds is on, an Opening an email section and a Going back section, five check rows each. A note says a phone on silent stays silent. The reel's sounds follow the Sounds switch too.
11. **As native as it goes** (the owner, 2026-12-12: "lets make sure these haptic and sounds happen as natively as possible"). A local Expo module, `modules/terno-feedback` (iOS; Android at its step, as the other local modules), with no rules of its own:
   - **Sounds through AVAudioPlayer in the ambient session**, Apple's player for short sounds an app plays itself. The ambient category mixes with what's playing and is silenced by the Ring/Silent switch (as the reel's expo-audio mode already asks); the sound goes where the phone's audio goes (AirPods too), at the volume it had (0.6). A player per chosen sound, loaded and readied (`prepareToPlay`) ahead and again after each play, so a play only starts it; only the chosen pair is kept (`keep`); it keeps no timer, so nothing runs between sounds. The chosen pair is readied as the first screen mounts, as Sounds comes back on and as a choice changes; Sounds off lets them go, the app going behind stops what's sounding. Every player is touched on one queue of the module's own: never the main thread (a push animating there never holds a sound back), never JS's (`play` returns at once). The ambient category is set before anything readies the hardware, and only over the default (solo ambient, which would stop the person's music). The ten files move beside the module (`modules/terno-feedback/sounds/`, a resource bundle in its pod, found by an explicit `podspecPath`); Android's expo-audio path imports the same files from `ui-sound-files.ts`, and iOS's `ui-sound-files.ios.ts` imports none, so Metro doesn't ship them twice. (System Sound Services, the keyboard's API, was the first idea: it plays only from the phone's own speaker, one sound at a time, and can't be stopped: Codex's review, 1 and 4.)
   - **Haptics through held generators.** One `UIImpactFeedbackGenerator` per style, one selection and one notification generator, made once and kept on the main thread (expo-haptics makes a new one per moment and fires it in the same breath). `prepare()` where Apple advises, as an interaction begins, with real lead time: a finger landing on an Inbox pill readies the pop its release gives; a finger landing on a list row (`RowSurface`) readies the opening; the stack starting to take away the screen in front (`transitionStart` closing while it's still focused: the native back button's tap, a swipe's start, perhaps a tab switch) readies the back. Readying never feels anything and lapses by itself after a few seconds, so a wrong guess costs nothing. Every moment of the vocabulary goes through the module on iOS (one path), expo-haptics where the module isn't built. Android's haptics are already its own (`View.performHapticFeedback`, which follows the system's touch-feedback setting).
   - **On the moment, or not at all.** The pill's bounce starts on the press that chooses it, with its pop (a quick tap's press-out comes up to 130 ms later). Back in the reader's bottom bar (iOS 18+, Android) is heard as the router removes the screen, a frame or two after the tap. The native back button and the swipe were heard when the page had gone (the router only learns of a native pop then, `onDismissed`); §12 moves them to the pop's start. An opening is felt and heard on the reader's first focus once its conversation has loaded; one that took longer than 450 ms after the screen came in (`OPEN_LATE`, about the push's length) opens quietly, since its feedback would no longer be with the tap.
   - **Back by hand, per screen.** `backByHand(key)` marks the screen the person asked to leave (`useBackByHand()` in a screen; the Back key's handler knows its own), so another screen's `GO_BACK` just after isn't theirs; a `POP` counts only from the screen it took. A tab tapped again pops its stack to the top with the same `POP`: the person's own going back, felt.
12. **Back as it starts** (the owner, 2026-12-13: "the go-back sound is good, but happens when the action to go back ends, which makes it feel late because there is an animation there, so lets sound it at the beginning"). The router hears of a native pop only once it's over, but UIKit knows from its first frame: the navigation controller's transition coordinator. So the stack starting to take the focused screen away (`transitionStart` closing, §11) asks the module (`back(sound, volume, haptic)`, iOS), which looks for a navigation controller popping (its leaving page gone from its pages, the page coming in among them; a tab switch's coordinator is the tab controller's, whose pages aren't the stack's) and:
    - a pop under way, not interactive (the back button, its long-press menu, a tab tapped again): feels and plays now, a frame or two after the tap;
    - an edge swipe: readies the haptic, and feels and plays when it's let go and goes on (`notifyWhenInteractionChanges`, UIKit's moment of commitment); one let go and sprung back is silent, as before;
    - nothing popping (a tab switch, a sheet, a build without the module, Android): `none`, and JS does it when the screen has gone, as before.
    JS still decides whether it may sound or be felt (Sounds and Haptics on, the app in front, a conversation for the sound), and remembers the module took it (`startedBack`), so the router's `removed` afterwards doesn't feel it twice; a swipe sprung back (`gestureCancel`) forgets that, so the screen's next going (the bottom bar's Back) is its own. The router's `removed` still decides `isBack` for the rest: a JS `router.back()` moves the focus before the stack starts, so it never asks the module.
13. **The tab bar, and Ask's field** (the owner, 2026-12-13: "we need haptic feedback (not sound) when they click on the buttons at the bottom for what matters, mail, or the ask ai. also on the ask ai box, it needs to autofocus the input right away").
    - A new moment, `tab` (iOS Light impact, as a pill's pop; Android `Virtual_Key`, the system navigation keys' own), felt as the tabs' router hears a press (`tabPress`, `screenListeners` on `NativeTabs`: `lib/tab-feedback.ts`). No sound. The tab in front tapped again with pages over its top pops them, which is felt as going back (§7, §12): not twice. At its top it's felt as a press. A disabled tab the system refused isn't.
    - Ask's field is focused as the person arrives by the Ask button: from another tab onto Ask's own page (the tab bar's press remembers it, `arrivedOnAsk`, and the page takes it on its focus within 600 ms, mounted by the press or not), or the Ask button tapped again with the chat in front (which closes it, plan 438, and leaves the field ready). The page asks; the field focuses once it can be typed in. Never with a source read open over Ask's page, nor on Back to it (the place in the answer stays), nor on a switch to Ask by the app (Search's "Ask your mail"). This reverses plan 431 §2's "no `autoFocus` on arrival", on the owner's word.

14. **Wooden keys for opening** (the owner, 2026-12-13: "we need another sound for the 'tapping on email', the current one is annoying, give me proposals of wooden key ones similar, 70ms or less"; they picked Hollow). Five keys in the going-back Wood's family, plan 444's key (`apps/web/scripts/ui-sounds.mjs`) with its shape as parameters, replace the first five openings: Tap (G5, 55 ms), Rise (D5 then G5, 65 ms), Warm (C5, 70 ms), Hollow (an A5 woodblock, 50 ms; the default) and Pad (E5 through felt, 65 ms). At the Wood's level, about −22 dB RMS over the whole file (Hollow −23.4, a little softer, kept as the owner heard it), so opening is no longer 2 dB louder than going back. Made by `scripts/open-sounds.mjs` (seeded: the same bytes each run, the files the owner heard); `scripts/ui-sounds.sh` keeps the going-back five. A phone that chose one of the first five (or kept Felt) reads as Hollow, by `feedbackOf`'s rule for a sound a build dropped: no migration. The going-back choices and every key stay; Glass's label goes.

## Tests

- `feedback.test.ts`: defaults; a partial or unknown record reads as defaults where it's wrong; §14: each of the first five openings reads as Hollow, the going-back choice kept.
- `feedback-record.test.ts`: read once, write on change, a later launch reads it, a broken disk still counts for the launch.
- `haptics.test.ts`: the four new moments on both platforms; haptics off fires nothing; a back within the beat of another moment isn't felt.
- `ui-sounds.test.ts`: sounds off or the app in the background makes no player; a sound plays the chosen file in the reel's session and the player is freed (paused, unregistered, released) when it finishes or after the fallback, even if a step throws; one waiting for the session never starts after a background or a mute; what's sounding stops on either.
- `pill-tabs.test.tsx`: press-in on another pill gives `press`, its press `pop` and the choice; the chosen pill gives nothing.
- `tab-feedback.test.ts` (§13): another tab felt, the one in front at its top felt, one popping its pages not felt twice, a refused one not; Ask's field focused on arriving by the button (once), at once when tapped again in front, never on Back or after a press whose page didn't come in front.
- `nav-feedback.test.ts` (§12): a pop the module took is never felt again at `removed`; a swipe sprung back leaves the next going to JS; `none` or a failing module is felt and heard at `removed`; nothing asked for a screen coming in, one out of focus, with Haptics and Sounds off or without the module; a page that isn't a conversation asks with no sound.
- `nav-feedback.test.ts`: the screen in front left by hand is felt, a conversation heard; the app leaving on its own is neither; a by-hand `GO_BACK` counts once and only just after; several gone at once count once; each screen listens through its own navigation, hears Android's Back key while in front, and keeps listening to the end of the task; the opening fires on the first focus for real, not on mount, never while not shown.
- `sounds-settings.test.tsx`: the page shows the switches, the choices only with Sounds on, and a choice saves and plays.
- `reel-cues.test.ts`: Sounds off, the reel prepares no players; off while its session opens, none are made; off mid-run, its players are freed and a seek under way never plays.
- Feel and timing are checked on the simulator (the sounds by ear on a device).

## Perf and resources

No work until a sound plays; no timer, listener or player kept while idle. A haptic reads a held object. The pills' squish runs on the UI thread (Reanimated). Ten WAVs, about 160 KB since §14 (the wooden openings are 4–6 KB each; the first five were about 165 KB), once in the app (the module's bundle on iOS, Metro's on Android). §11: two readied players held on iOS (the chosen pair, about 40 KB of samples each), no timer; a held generator idles by itself.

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

## Revisions after the Codex review of §11 (gpt-6.3-astra, 12 points)

1. System Sound Services plays "locally on the device speakers; it does not use audio routing" (Apple): AirPods in, the sound would come from the phone. Replaced by AVAudioPlayer in the ambient session.
2. Its silent-switch and mixing claims weren't Apple's for that API: the ambient category documents both.
3. The volume: kept at 0.6 on the player (System Sound Services had none).
4. One system sound at a time, never stoppable: players per sound now; a sound sounding again starts over (the newest wins), another plays over it, and they stop.
5. Readying on JS's thread: `warm`, `play`, `stop` and `forget` go to the module's own queue; a player is kept only if it loaded.
6. Readying needs lead time: the opening is readied as a finger lands on a row, the pop as it lands on a pill.
7. `transitionStart` closing while focused isn't proof of a native Back (a tab switch, a presented screen): it only readies, never feels.
8. A `POP` counts only from the screen it took; a tab tapped again (its stack popped to the top) is the person's own Back, felt.
9. `backByHand` was global for 600 ms: now per screen (`useBackByHand`).
10. A slow load put the opening after the push: one later than `OPEN_LATE` opens quietly.
11. A quick tap's press-out comes up to 130 ms after its press, when the pill is already the chosen one: the release checked `on` and left it squished at 0.94. It now bounces what squished, once, on the choosing press with its pop, or on press-out.
12. Packaging: explicit `podspecPath` kept; the iOS bundle no longer ships the files through Metro too (`ui-sound-files.ios.ts`); warming follows Sounds coming back on. Android's expo-audio path unchanged (per-play players, the watchdog).

## Revisions after the Codex code review of §11 (gpt-6.3-astra, 8 points)

1. The ambient category was marked set before trying, and a failure went on to ready players in solo ambient (which stops the person's music): now no player is made until the category is one that mixes, tried again next time.
2. Finishing or stopping undoes `prepareToPlay` (Apple): each kept player is readied again as it finishes or is stopped, through a delegate of its own (conforming the sounds' class would tie it to the main actor).
3. A play waiting on the module's queue could start after a stop or Sounds off: the module bumps a generation at once on `stop` and `forget`, and a play asked for before it never starts.
4. Every sound tried in Settings stayed loaded: `keep([open, back])` names the chosen pair (in place of `warm`); any other goes once it's quiet.
5. An iOS build without the module plays nothing (its JS maps no files): kept so. Such a build is a dev client from before this module, which needs rebuilding for it anyway; shipping the ten files twice in every iOS build to cover it isn't worth it.
6. Launched with Sounds off, turning it on didn't ready the pair (the listener came only with a sound): `warm` listens whenever the module is there. Test: a cold launch with Sounds off.
7. Wood as the default hid a Back choice not surviving a launch: the record test keeps Air across a launch.
8. Settings' test replays the choice already ticked.

## Revisions after the Codex code review of §12 (gpt-6.3-astra, 7 points)

1. A late ask could reach a pop that wasn't its own (a swipe sprung back, then Back tapped, both asks arriving during the second pop): each pop is taken once (`taken`, its coordinator held weakly), whatever asks reach it. A stale ask from a tab switch reaching another stack's pop would still be taken by it: a pop the person made in any case, felt once.
2. An interruptible transition may tell of its interaction more than once, each way: the swipe feels and plays on the first release that goes on (not interactive, not cancelled), once.
3. A pop is now told by UIKit's own `isMovingFromParent` on the page leaving (or its absence from the stack's pages), which must be the stack's own child. JS's delay between the native start and the ask stays: a frame or two, more with JS busy; anything not identified is `none` and keeps the old timing.
4. A swipe's release after the app went behind feels and plays nothing, and a sound asked for as the swipe began never plays after a stop between (the module's sound generation, carried from the ask).
5. The module may take the haptic alone (the conversation still loading as the swipe began): JS remembers which channels it took and does the others when the page has gone, if they may be then.
6. Tests: the module's answer coming after the page has gone (taken: nothing more; none or failed: felt once).
7. Tests: a tab switch (closing, blur, focus, no removal) is silent, and a later real Back is felt. Swift's own classification (pop, push, a tab's coordinator, a swipe committed or sprung back) has no automated test (no native test target): on a phone.

## Revisions after the Codex code review of §12's fixes and §13 (gpt-6.3-astra, 5 points)

1. Ask's first arrival could be lost: the page may mount with the press, or have its navigation replaced as it first shows (Expo clears its preloaded state), and a listener of the page's own lost the press. The tab bar's listener remembers it instead, and the page's focus effect takes it once.
2. The Ask button pressed with a source read open over Ask's page, then Back within the moment, put the keyboard over the answer: only an arrival onto Ask's own page counts (its stack at its top), and a press with Ask in front never.
3. Ask tapped again at the turn limit closes the chat, but its field was still not editable when focused: the page asks for focus and the field takes it once it can be typed in.
4. Two asks reaching one pop with different channels (a haptic-only ask from while the conversation loaded, then the reader's own with its sound) dropped the sound: each pop's claim gathers what every ask brings, and what comes after it fired fires then.
5. The late-answer test now rejects for real and checks the sound as well as the haptic.
Ask's field focusing on its own (point 3) and the module's merging (4) have no automated test (no Ask screen or native test): on a phone. Review rounds stop here.

## Revisions after the Codex code review of §14 (gpt-6.3-astra, 4 points)

1. The new WAVs were untracked while the old ones' deletion was staged: committed together.
2. The level claim measured the openings over their sounding part and the Wood over its whole file. Measured alike (whole file), four sit within 0.3 dB of the Wood and Hollow 1.4 dB under. Kept as the owner heard and chose it; the script's header and §14 say so.
3. The module's `keep` comments (TypeScript and Swift) still named `open-felt`: `open-hollow`.
4. Android's file maps could leave a choice out, Hollow too, and be silent: each now `satisfies` a full record (the type check fails without one), and a test plays every choice and the default through expo-audio.

## §12 on a phone: every swipe was still late (the owner, 2026-12-13)

> the sound and feel for the 'going back' still happens too late after the effect ends, lets do it at the beggining.

On TestFlight 202612140249 (§12 in it) the owner still heard Back at the end. Measured on a simulator (Release build, the module logging each answer, each play and, per frame, whether a navigation controller was transitioning):

- The reader's bottom-bar Back (iOS 18+, where the reader has no header): the sound 0.12 s *before* the pop starts. Already at the beginning; nothing changed.
- An edge swipe: the module answered `none`, so the sound waited for `removed`, 0.03 s after the pop had ended. The cause: react-native-screens detaches the leaving page as a swipe starts (no parent, no navigation controller, `isMovingFromParent` false), and the search asked for one of those ties. It now asks only what a pop is: the leaving page no longer among the stack's pages (or moving from it) and the page coming in one of them. A tab switch's inherited coordinator still fails the second (its page coming in is never one of the stack's).

After the fix, on the simulator: a quick swipe sounds 0.16 s after it starts, 0.4 s before the page has gone; a slow drag let go and sprung back is silent, and the bottom-bar Back after it sounds; a tab switch with a conversation open is silent. The swipe still sounds as it's let go and goes on, not as the finger starts (a swipe that springs back must stay silent). No native test target, so this stays a device check; the JS side is unchanged.

Codex's review of the fix (gpt-6.3-astra): no findings. A push keeps its leaving page; a replace can match natively but JS asks only for the focused screen, which a replace has already moved; a tab switch's or a parent stack's inherited coordinator brings in a page outside the stack; sheets are presented, not pushed; a tab re-tap's pop to the top is one coordinator, claimed once.

## Still to do

- Feel and hear it on a phone (the only simulator was another session's, and a simulator has neither haptics nor AirPods): opening and Back with music playing and with AirPods, the silent switch, a quick Open then Back, a swipe let go, a tab switch, a long press's preview, quick pill taps; the Settings page in light and dark. Needs a native build (the new module): the next TestFlight.
- §12 on a phone (the swipe fixed after the owner's report, above): Back from the reader heard on the tap, a swipe heard as it's let go and not when it springs back, a tab tapped again, a tab switched (quiet), the long-press back menu.
- §13 on a phone: a tab tapped feels like a pill's pop; Ask's keyboard comes up on arriving by its button, also the very first time in a launch (Ask's page has to be mounted when the press comes: NativeTabs renders every tab, unchecked on a device).
- ~~The owner's new opening sound~~: Hollow, of five wooden keys (2026-12-13), §14. Hear it on a phone with the rest.
- Android: the module's step (SoundPool on the sonification stream), in place of expo-audio.
- ~~Plan 436's reader Back in the bottom bar should call `backByHand()`~~: done in plan 436's series (`readerExit`'s `felt`).
- ~~The owner picks a default sound each way~~: Felt opening, Wood going back (2026-12-12).

## Out of scope

Sounds for other moments (sending, archiving); the desktop; a volume setting (the phone's own volume decides).
