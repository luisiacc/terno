# Plan 381: the phone's lifecycle (plan 370, Stage 5)

- **Status:** built on `t3/phone-lifecycle-refresh` (iOS; Android waits for its step). See "Built" at the end.
- **Builds on:** `t3/phone-lifecycle-refresh` at `f768ddb63` (plan 380 step 4). Plans 20 (connectivity), 41 (badge and notifications), 87 (reminders), 94 (send later), 207 (the badge follows the first screen), 238 (a notice opens its account), 273 (notices follow What matters), 326 (every space notifies), 335 (codes), 348 (device-only settings), 356 (hidden accounts), 370 §4, 376 step 3 (no pause, no close), 379 (yours and the sample mail).

## The request

Plan 370's Stage 5: "**Lifecycle:** background refresh, notifications, badge, offline." Plan 370 §4: "Behind: `syncOnce(25 s)` from `BGAppRefreshTask` / WorkManager; new mail found there raises local notifications (with the What matters sentence when one exists). … Badge, verification-code notifications with Copy, the morning brief and reminders as local notifications."

The owner (2026-12-10, plan 370 §8): "phone checks in the background". **New mail by background checks only, no push relay**: push stays out until the owner decides.

## What exists

- **Who is told, and when, is the backend's** (`packages/backend/src/attention.ts`, `packages/core/src/attention.ts`), and the desktop and the web only show what it says:
  - mail a sync pass inserted as live mail, judged once the pass is over: still news (`stillNew`: the last day, someone else's, unread, in the Inbox, not Spam or Trash, not archived by a filter), then **What matters' verdict** while it is the first screen and shown (plan 273: mail its reader hasn't read waits for it, up to 5 minutes), else plan 41's importance (someone you wrote to, a reply in your conversation, Gmail's Important);
  - gathered for a second after a pass and said at most every 15 s, in one notice (`summarize`: one sender's message names it, several say how many and from whom);
  - a verification code at once in a notice of its own (plan 335), reminders (plan 87), promises that came due (plan 142) and the morning brief (plan 145) through `remind`;
  - **Spam triggers nothing** (`stillNew`); **every space notifies** (plan 326); an account hidden from the all-accounts Inbox **still notifies** (plan 356);
  - "Show sender and subject" off: `redact` leaves only how many, before anything leaves the backend;
  - the badge is the sidebar's one number (`badgeCount`: What matters' when it is first and shown, else the Inbox's unread), off with `dockBadge`;
  - `notifications`, `notificationPreview` and `dockBadge` are this device's own (plan 348 `DEVICE_ONLY`).
- A host gives an `AttentionHost` (`badge`, `notify`) through `BackendCoreOptions.attention`; the desktop's main shows them (`apps/desktop/src/attention.ts`: a click opens the conversation, or the account's Inbox, plan 238). Without one, notices go to the page as the `notify` event (the web).
- **Only accounts that finished a pass in this backend's life bring news** (`Attention.prime`): a launch's catch-up is never news on the desktop. A phone's engine starts afresh on every cold launch, a background one included, so as it stands a background check would never notify (plan 370, Codex 10).
- **The phone's engine** (`apps/mobile/src/host/engine.ts`, plan 376 step 3) stays open across a suspension: the database is in the app's own container, so iOS never ends it for a lock, and its timers freeze with the app (iOS suspends it; Android's React Native stops JS timers while the activity is paused). Back on the screen it calls `windowFocus(phone, true)` and `networkChanged(true, "wake")`. It has no network state of its own yet ("a look while offline fails as any offline look does").
- **Mailboxes** (`host/mailbox.ts`, plan 379 §1): yours (`mail`) or the sample mail (`demo`), one open at a time, opened by the root layout's `mailbox.boot()`.
- **The connection pill's words** (plan 20: "Work is offline", "Retrying in 25 sec", Retry Now) are worked out inside the web's `components/connection-pill.tsx`.
- **Queued work is durable:** every action is an op in SQLite (`store.ops`) before it is answered; an op that couldn't reach the server waits for the network (`resumeNetwork`) and survives a restart.
- `expo-background-task` (SDK 58) schedules a `BGProcessingTask`, which iOS runs rarely, usually while charging and idle: not a mail check. `expo-notifications` answers a notification's action at once (`completionHandler()` in `NotificationCenterManager`), so iOS may suspend the app before an Archive pressed from the lock screen is stored, and its config plugin adds the push entitlement (`aps-environment`), which plan 373's unsigned TestFlight archive can't carry.

## Design

### 1. `terno-lifecycle`: one small local Expo module

`apps/mobile/modules/terno-lifecycle`, Swift, autolinked like any module under `modules/`. It does only what JS can't, and keeps no logic of its own:

- **Background refresh** (`BGAppRefreshTask`, identifier `dev.terno.mobile.refresh`):
  - registered in an `ExpoAppDelegateSubscriber`'s `didFinishLaunching`, as iOS requires, before the JS runs;
  - `schedule(earliestSeconds)` submits a `BGAppRefreshTaskRequest`; `cancel()` takes it away;
  - when iOS runs it, the module keeps the task and tells JS (`refresh` event with an id), holding it for JS if JS isn't listening yet (a cold background launch: JS asks `pendingRefresh()` once it has started);
  - JS ends it with `refreshDone(id, success)`; iOS's expiration handler ends it at once itself (`setTaskCompleted(false)`) and tells JS (`refreshExpired`), so an expiry never waits on JS. A task is completed once, whichever comes first.
  - Info.plist: `UIBackgroundModes: ["fetch"]` and `BGTaskSchedulerPermittedIdentifiers`, in `app.json`'s `ios.infoPlist`. No push entitlement: local notifications don't need one, and `entitlementsProblem()` keeps passing.
- **Local notifications** (`UNUserNotificationCenter`; the module is its delegate):
  - `permission()` (`notDetermined`, `denied`, `granted`, `provisional`), `requestPermission()` (alert, sound, badge);
  - `post({ id, title, subtitle, body, thread, category, data })`; `remove(ids)`; `removeThread(thread)`; `delivered()` (ids and data, for the sweeps below);
  - `setBadge(n)` (`setBadgeCount`, iOS 16+);
  - categories, registered once: `mail` (Archive, Mark as Read), `code` (Copy);
  - **a tap or an action** comes to JS as a `response` event (`{ id, action, data }`), held until JS listens, like a refresh (a tap that launched the app). For an action that doesn't open the app (Archive, Mark as Read), the module keeps iOS's completion handler until JS says `responseDone(id)` (or 25 s pass), so iOS doesn't suspend the app before the op is stored;
  - **Copy** is done natively (the digits to `UIPasteboard`, from the notification's own data) and then told to JS, which reads the conversation as the desktop does (`codeCopied`);
  - `willPresent`: nothing is shown while the app is on the screen (Apple Mail's way; JS doesn't post then either, §4).
- **Android:** the module's Kotlin side (WorkManager's periodic work with a network constraint, `NotificationManagerCompat` channels and actions through a `BroadcastReceiver`) waits for the Android step, as the SQLite module's Android linking and the secure-store patch do (plan 376). Until then the JS adapter reports `unsupported` on Android and every controller does nothing there.

### 2. The backend: a background check, and catch-up as news

`BackendCore` gains:

- **`backgroundCheck({ until })`**: one bounded pass for a background wake, `until` on the monotonic clock. It:
  1. does what a wake does that can't wait for the screen: reminders that came due, scheduled sends (plan 94: a send that came due while the phone slept goes now, plan 370 §8 4), the ops worker for queued actions;
  2. starts a pass of every account that may sync (not one waiting for a sign-in, not one in a backoff or offline probe: they keep their own schedule) and waits for them, up to `until − SETTLE_MS` (4 s);
  3. sends the counts at once (the coalesced publisher would wait), so the badge is current;
  4. **settles attention** (`Attention.settle`): waits for the passes' screens, then says what is queued now, without the gather or the 15 s gap; mail still waiting for What matters' reader is judged by plan 41's importance instead (§3), so a background check never ends quietly with important mail unsaid;
  5. returns `{ finished }`: false when `until` came first (the passes go on until iOS suspends the app, and finish on the next wake or in front, as a pass cut by leaving the app does today).
  It never pulls the Pro account's records (`devices.wake`) or answers joins (plan 370 §3): that is for the screen.
- **`catchUpIsNews`** (an option, the phone's only): at start, every account that already finished a pass in an earlier life (`syncState.lastSyncAt` set) is primed, so what a cold launch's first pass brings is news. A first sync stays quiet (no `lastSyncAt` yet). What is said stays bounded as on the desktop: the last day only (`ARRIVAL_WINDOW_MS`), at most `MAX_PENDING` screened, one notice for the lot. Mail inserted is said once, in whichever life inserted it, so nothing is said twice across a suspension or a relaunch.
- **`away(true|false)`** (the screen's state, from the host): while away, the AI limiter holds every background task's model request until the phone is back on the screen (plan 370 §3 and Codex 7: a phone behind makes no model calls and takes no leases; its work stays queued for the front). A held request keeps its place and its abort signal. A person's own request (writing, a filter they run) isn't held.

### 3. What a background check says

The desktop's rules, unchanged, with two phone-specific points:

- **Mail waiting for What matters' reader** while the phone is away is said by plan 41's importance when the check settles, because the reader (a model call) is held until the front. Once said, it isn't said again when the reader reads it.
- **Nothing is posted while the app is on the screen** (the list is in front of the person, as Apple Mail does): the badge still moves. A code's notice isn't posted then either, as the desktop's isn't while a window has focus.

### 4. The phone's attention host (`src/host/attention.ts`, a plain module tested under Node)

`phoneAttention(port, deps)` is the `AttentionHost` the phone's engine gets for **yours** only (the sample mail notifies nothing and leaves the badge at 0):

- `badge(n)`: `setBadge(n)` when it changed.
- `notify(notice, code?)`: checked as the desktop's main checks it (`parseNotice`, moved from `apps/desktop/src/attention.ts` to `@terno/core`'s attention so both share it), worded by `noticeText` in the phone's language, posted with:
  - **grouping per conversation:** `thread: "thread-<id>"` for a notice of one conversation, `"inbox-<account>"` or `"inbox"` for a burst, `"codes"` for codes;
  - **actions** only where they're exact: a single conversation's new-mail notice gets `mail` (Archive, Mark as Read); a code with its digits gets `code` (Copy); a burst, a reminder or a redacted notice gets none;
  - `data`: kind, thread, account, message, and a code's expiry (the digits only in a code's data, which never leaves the phone);
  - nothing while the app is active.
- **Taps** route through `noticeTarget(notice)` (moved beside `parseNotice`, from the desktop's click handling): a conversation opens in the Mail tab's stack (`readerHref("mail", id)`), a burst opens its account's Inbox or the Inbox (plan 238), the morning brief and promises that came due open What matters. A tap on a notice of yours while the sample mail is open switches to yours first (`mailbox.switchTo("mail")`).
- **Actions** run on yours: `threads.act` with `archive` or `markRead`, answered once the op is stored (it then waits for the network if there's none), and only then `responseDone`. The notification goes. An action for a conversation that's gone does nothing and says nothing.
- **Sweeps:** opening a conversation takes its notifications away (`removeThread`), as reading it in Apple Mail does; a code's notice past its expiry is taken away on the next return to the screen (the desktop removes it on a timer, which a suspended phone can't keep).

### 5. Asking permission, calmly

Never at launch. The first time yours has an account whose first sync is done and the Mail tab or What matters is on the screen, one card (the snack's surface, with two buttons) says "Get a notification when new mail needs you." with **Turn On** (iOS's own prompt follows) and **Not Now**. Either answer is kept on this phone (`Documents/notify.json`), so it's asked once. Settings → General → Notifications says what's true afterwards:

- **Notifications** (the `notifications` setting), **Show sender and subject** (`notificationPreview`), **Show unread count on the app icon** (`dockBadge`, "Show the “What matters” number on the app icon" when What matters leads), with phone hints ("…when Terno checks in the background; iOS decides how often.").
- With iOS's permission denied: one line saying notifications are off for Terno in iOS Settings, and **Open Settings** (`Linking.openSettings()`), in place of the switch's effect.
- Turning **Notifications** on when iOS hasn't been asked asks then.

### 6. Background refresh, scheduled

`src/host/background.ts` (`backgroundChecks(port, deps)`, plain and tested):

- **Scheduled** when the app leaves the screen, and again after each check, for no sooner than 15 minutes (iOS decides when, from how the phone is used); **cancelled** when yours has no account or the sample mail is open (idle means idle: nothing wakes for nothing).
- **On a refresh:** opens yours if nothing is open (a cold background launch boots the mailbox itself; the root layout's later `boot()` is the same open), waits for it, then `backgroundCheck({ until: start + 25 s })`, then `refreshDone`. Expiry ends the wait at once. A refresh while the sample mail is open, or while yours failed to open, ends at once with `success: false`.
- A check that is already running isn't started twice; a refresh that arrives while the app is on the screen ends at once (the engine is already looking).

### 7. Offline

- **The device's network** comes from `expo-network` (`NWPathMonitor` on iOS, `ConnectivityManager` on Android): `networkChanged(online, "other")` on each change, with the state at start. Offline, plan 20's rules apply as on the desktop: accounts say offline at once, nothing polls, a probe looks when the network returns.
- **What the screen says:** the web pill's words move to `@terno/client/connection` (`connectionLine(accounts, now)`: title, when, reconnecting), and the web pill uses them. The phone shows one quiet line at the top of the Mail tab's lists and What matters while some account can't reach its server: "Offline" (or "Work is offline", "Reconnecting…") and "Retrying in 25 sec" beside a Retry Now button (`sync.now`). Nothing otherwise.
- **Queued work survives:** actions taken offline are ops in SQLite, answered when stored; they go when the network returns (`resumeNetwork`), after a relaunch too. Tested on the phone's host with an engine stopped and opened again while offline.

### 8. The engine and the app's state

Plan 376 step 3 stands: no pause, no close. Leaving the screen: `windowFocus(phone, false)`, `away(true)`, and the next refresh is scheduled. Coming back: `away(false)`, `windowFocus(phone, true)`, `networkChanged(online, "wake")` (with the real state), the code sweep. iOS suspends the app within seconds and its timers freeze; Android's React Native stops JS timers while the activity is paused. So the app does nothing behind except the checks iOS grants.

## Privacy

Notifications are local: their words are made on the phone and go to iOS's Notification Center, never to Terno's server or Apple's push service. With "Show sender and subject" off, the backend has already taken out everything but how many (`redact`). iOS's own "Show Previews" (always, when unlocked, never) still applies on top. Archive and Mark as Read from a notification need the phone unlocked (`authenticationRequired`), so nobody acts on your mail from a locked screen. A background check reaches only your mail servers (and Terno's server for nothing: no records, no AI).

## Tests

- **Backend** (`packages/backend`):
  - `attention.test.ts`: `settle` says what's queued at once, without the gather or the gap; what waits for the reader is said by importance; an empty queue settles at once; a stopped attention settles with nothing; `catchUpIsNews` priming makes a first pass after start news, and a first sync stays quiet.
  - a core test (`background-check.test.ts`, on the fake provider): a check syncs every account, notifies new important mail on a **cold** engine (a fresh `BackendCore` over a mailbox synced in an earlier life), sends the counts, returns `finished: false` when `until` comes first, skips an account that needs a sign-in, and pokes scheduled sends.
  - `ai-limiter.test.ts`: while away a background task's request waits, a person's doesn't; back in front it goes; an abort while held rejects it.
- **Core:** `parseNotice` and `noticeTarget` keep the desktop's tests where they move.
- **Client:** `connection.test.ts`: the pill's words (one account of several, every account, reconnecting, retry time).
- **Phone** (`apps/mobile`, under Node, with fakes of the module):
  - `attention.test.ts`: posting (thread, category, actions, nothing in front, nothing for a redacted code's Copy), the badge only on change, taps routed to each target, an action stored before `responseDone`, a tap of yours while the sample mail is open.
  - `background.test.ts`: scheduled on leaving the screen and after a check, cancelled with no account or the sample mail; a cold refresh opens yours and checks; expiry ends the wait; a second refresh while one runs; a refresh in front ends at once.
  - `notify-ask.test.ts`: the ask's moment (yours, synced, a list in front, never asked), and Turn On / Not Now kept.
  - `network.test.ts`: the engine told each change and the state at start.
  - `connect.test.ts`: yours gets the attention host and `catchUpIsNews`; the sample mail gets neither.
  - an op stored offline survives the engine's stop and opens queued.
- **Native:** `expo prebuild` and a Release simulator build compile the module; the plist has the background mode and the identifier; `entitlementsProblem()` still passes. On the simulator: the ask, a post, a tap opening the conversation, Archive from a notification. A background refresh can be forced in the debugger (`_simulateLaunchForTaskWithIdentifier`); the real cadence needs a physical iPhone.

## Perf and resources

- A background check is bounded by 25 s and settles 4 s before that; every pass it starts is the same pass the poll runs, sliced as always.
- Nothing runs between checks: no timers (iOS suspends the app, Android pauses its JS timers), no polling of the network state (an event), no model calls while away.
- The module holds at most one refresh task and the responses not yet answered (each released after 25 s at most).
- Notification Center holds what iOS keeps; Terno keeps no list of its own beyond what `delivered()` reads at a sweep.

## Out of scope

- Push (content-free or not): the owner's decision (plan 370 §8).
- The Android side of the module, until the Android build (§1).
- Removing a notification when its mail is read on another device (a sweep needs a read of every delivered conversation; later if it's missed).
- The What matters sentence in a background notice when What matters' reader hasn't read the mail (it waits for the front); a lookup of another device's published answer in the background (plan 320's share request runs the model on a miss, so it waits too).
- Morning brief scheduling as a timed local notification (the brief notices when the engine runs, as now).

## Revisions after Neon's review

Neon (Gemini, thought level high) read the plan against the code and raised twelve points. All are taken, two in part.

1. **A cold background launch runs no JS.** Expo SDK 58 starts React Native from the scene delegate, and a background launch connects no scene, so a refresh would never reach JS. The module starts the React host headless (`HeadlessStart.swift`: the app delegate's `ExpoReactNativeFactoryProvider`, `rootViewFactory.initializeReactHost`, idempotent, so a scene that connects later reuses it) when a refresh or a notification's response arrives. JS installs its listeners from the entry (`index.ts` → `install-lifecycle.ts`), not from a screen, because nothing renders headless; `ready()` hands over what came first.
2. **The front gate sat after the call cache and the deadline.** A held background task would lease a shared answer (plan 320) and run out its 100 s while waiting. `AiOptions.ready` now waits before both (`createAi`'s `run`, and `checkCandidates`); the limiter's gate stays as the backstop.
3. **A background launch reached Terno's server and answered joins.** The engine now starts away (`BackendCoreOptions.away`, from the screen's state): Pro reads its stored entitlement but asks the server nothing (`pro.start({ wake: false })`, `pro.front()` at the front), Devices' start waits for the front, and the three join knocks return at once while away. A pass already running (the launch's own) is awaited by a check, never followed by a second.
4. **Sends and queued actions in a check were fire-and-forget.** The check now awaits due scheduled sends and reminders (bounded), and ends with `quiesce`, so no send is left talking to its server when iOS suspends the app (it would come back "unknown"); the ops go again at the next check or at the front (`resume` in `away(false)`).
5. **The settle's shared flag leaked into ordinary flushes.** `settle` is now a flush option (`flush({ reading: true })`), so a gathered flush that runs meanwhile keeps the desktop's rule. Reminders, promises and the brief are posted in front too (only new mail and codes wait, as §3 says), and `willPresent` shows them.
6. **Notification details.** The delegate is set at launch, before any response can come. Categories are named from JS in the phone's language. Copy checks the code's expiry natively and needs the phone unlocked, like Archive (`authenticationRequired`). The `code` category is used only when the digits came. `codeCopied` is the engine's method, called directly.
7. **The mailbox and the background.** The mailbox exposes its open engine (`opened()`). A refresh while the sample mail is open (or about to open, by `mailbox.json`) ends at once and cancels the schedule. An action boots yours if needed and always answers `responseDone`. A background wake never switches mailboxes. Opening the sample mail removes yours' delivered notices and zeroes the badge.
8. **A tap before any screen.** The tap's destination waits in a relay (`noticeOpen`) that the root layout consumes once yours is ready: it dismisses Settings' sheet and navigates. A tap that comes while the sample mail is open switches to yours first. An account's Inbox takes its title from the account.
9. Autolinking and the native locks: as designed.
10. **The network's first state.** It is read before the backend is built (`BackendCoreOptions.online`); changes say `online` or `offline` (never `other`, which reconnects). Online means connected and not known unreachable. Coming back to the screen, `away(false)` comes before `windowFocus` and the wake, which carries the real state.
11. **Sweeps.** A conversation's notifications go when it's opened in the reader or acted on from a notification. Codes past their end go at each return to the screen. All of yours go when the sample mail opens. `removeThread` became `delivered()` plus `remove(ids)`. *In part:* acting on a conversation from a list (a swipe) doesn't sweep yet.
12. **Where the words live, and the ask.** `connectionLine` stays in `@terno/client/connection`, next to `noticeTarget`, rather than in `account-status`. The countdown ticks only while the app is active. *In part:* the ask is a snack with Turn On, not a two-button card. It's offered at most three times, on separate launches, and never after Turn On or once iOS has an answer. The record is `Documents/notify.json`. The badge's label and hint follow the first screen, as on the desktop.

Also changed from the plan: `parseNotice` stays in the desktop's main, because the phone's notices come from the backend in the same process, not over a port. Copy is offered on a redacted code's notice too, as the desktop offers it: the digits are only in the notification's own data, never in its text.

## Built

On `t3/phone-lifecycle-refresh`, iOS only (Android's module waits for its step; every controller does nothing without the module):

- `688847b0b`, `4aec06f49`: **the backend.** `backgroundCheck({ until })` starts by resuming the ops a check left quiet. It then sends scheduled sends that came due (bounded) and starts a pass of every account that may sync, awaiting one already running rather than starting another, up to `until − 4 s`. After the passes it reads reminders, quiesces the ops, sends the counts and settles attention (`Attention.settle`, a flush option). `catchUpIsNews` primes accounts synced in an earlier life. `away` covers two things. First, a `FrontGate` in front of the AI: `AiOptions.ready` waits before the call cache and the deadline, and the limiter keeps a backstop. Second, starting away (`BackendCoreOptions.away`) defers Pro's server wake (`pro.front()`) and Devices' start to the front and skips the join knocks.
- `06e513f4d`: **`@terno/client`.** `connectionLine` (plan 20's words; the web pill now reads them) and `noticeTarget`.
- `483f1c84d`, `37463bff5`: **the phone's JS.**
  - `host/lifecycle-native.ts` is the module's port.
  - `host/notices.ts` is the attention host, the answers to taps and actions, and the tap relay.
  - `host/background.ts` is the checks.
  - `host/lifecycle.ts` installs it all from the entry.
  - The engine gets the attention host (yours only), `catchUpIsNews`, the network (expo-network), and `away` only when launched in the background.
  - `mailbox.opened()` hands out the open engine.
  - The tap opens through `lib/notice-open.ts` in the root layout. The reader sweeps a conversation's notifications.
  - Notifications are offered once yours has synced, as a snack with Turn On (`lib/notify-ask.ts`, `Documents/notify.json`).
  - Settings → General → Notifications has the switch, sender and subject, the denied line with Open Settings, and the icon's number.
  - `ui/connection-line.tsx` is the offline line on the Mail lists and What matters.
  - Strings are in en and es, and the workers were regenerated.
- `a2de54d05`: **the module.** `apps/mobile/modules/terno-lifecycle` (Swift): `LifecycleCenter`, `TernoLifecycleModule`, the app delegate subscriber and `HeadlessStart`. In app.json: `UIBackgroundModes: fetch`, the task identifier and no push entitlement.

**Checked.**
- 262 unit tests pass in the 21 files touched, including `testflight.test.ts` (`entitlementsProblem`) and `app-config.test.ts`.
- tsc passes for backend, ai, i18n, web and mobile (both configs). oxlint is clean.
- `expo prebuild --clean` and the Release simulator `xcodebuild` both succeed, with no warnings from the module. The built Info.plist has `fetch` and `dev.terno.mobile.refresh`, and `Terno.entitlements` has no `aps-environment`.
- Two failures exist outside this series and come from plan 361's site and cloud copy: `scan.test.ts` and the network allowlist in `architecture.test.ts`.

**Open.**
- The Android side of the module.
- The headless start and the background cadence are verified only by the build. iOS's real refresh cadence needs a physical iPhone.
- A swipe's archive doesn't sweep that conversation's notifications.
- The ask is a snack: the UI rating is owed for the Notifications section, the offline line and the ask.
- Copy's pasteboard write from a background launch is untested on a device.

## Astra's review

Astra reviewed the built series and raised fifteen points. All are fixed, each with a regression test that fails without the fix, except the native ones (9, 10), which are proven by the Release simulator build.

1. **An old notification could act on another conversation.** SQLite gives a deleted row's id to the next row. A notification now names its message by account and Message-ID (`ref`: a conversation's newest one, or a code's own message), and the tap or action resolves it again when it comes (`drafts.findMessage`). A message that's gone does nothing; a tap then opens its account's Inbox. Archive and Mark as Read are offered only on a notice with a name.
2. **Background refresh could stop after one check.** The next refresh is asked for as soon as a refresh of yours begins. It is cancelled only when the mailbox turns out to be the sample mail or has no account; an open that failed keeps it.
3. **Opening the app during a check could leave sends paused.** The ops go quiet only for background work (`quietForBackground`), and only while away. If the phone came back to the front during the drain, they run again afterwards. `away(false)` resumes only a quiet the background left (`resumeBehind`).
4. **A check could report success with a send in flight.** The ops go quiet once the passes are in or `BACKGROUND_DRAIN_MS` (5 s) before the settle, whichever is first, so a send started in the check has that long. A drain that ends with a send still under way makes the check unfinished. The send's op stays running, so a relaunch's recovery reads it as unknown and never resends it.
5. **A paired phone could reach Terno's server in a background check.** Devices gets `away()` from the backend. While away, Pro's change, a wake, a knock and the pull before new mail are noted, not done, and the engine's and the joins' transports are none. `devices.front()` at the front does what was asked and pushes what changed.
6. **An expiry during the mailbox's open still started a check.** The refresh event carries when iOS granted it, and the check's 25 s count from there. An expiry aborts the check: one not started yet never starts. `backgroundCheck` takes the expiry as a signal that ends its waits at once.
7. **A queued model request could leave after the phone went behind.** The limiter looks at the front again at the last moment before a background request leaves. If the phone is behind by then, its reservation and local slot go back and it waits for the front (`AiLimiterHost.front`).
8. **A screen change during the engine's start was lost.** The engine listens to the screen and the network from its first moment. A change heard while the mailbox opened is caught up once the engine is up, in either direction.
9. **A lock-screen action could be acknowledged before it was stored.** The module writes each action (its key, notification, action and data) to the app's own defaults before holding iOS's completion. The 25 s timeout lets iOS go but keeps the record. JS's `responseDone` drops it, and a record left by an earlier launch comes to JS again at the next one, with the same key.
10. **Copy could reach other devices.** The code goes to the pasteboard on this phone only (`localOnly`) and expires with the code. An expired Copy copies nothing and isn't told to JS, so the conversation isn't read.
11. **A check could end before iOS took its notification.** Posts go one at a time, in order, and with the badge writes are tracked. A check is over only once they're through (`posted`, within the check's time, at least 1 s). A post iOS refused is kept and tried again, at most 20 of them.
12. **The first background wake could announce an answered no-reply reminder.** A background launch doesn't read reminders at start. Its check reads them after the passes, so a reply they bring ends the reminder first, and the front reads them too.
13. **A burst from one sender opened under the wrong conversation.** `summarize` names a conversation only when the whole burst is in one. One sender's mail in several opens the Inbox (desktop and web too), and the words still name the sender.
14. **Granting permission could leave the badge empty.** The host keeps the number wanted apart from the one iOS took. It writes it again after a failed write, when Turn On is granted, and when the app comes back with the permission newly given.
15. **VoiceOver didn't hear the offline line on iOS.** The line's state ("Offline", "Reconnecting…") is announced once per change while a screen showing it is in front and the app is active (`connectionAnnouncer`). The countdown stays silent, and the Android-only live region is gone.

**Checked.**
- Unit tests pass in every file touched, and `vitest --project unit apps/mobile packages/client` passes: 111 files, 685 tests.
- tsc passes for backend, mobile (both configs), client and web, and oxlint is clean.
- `expo prebuild --clean` and the Release simulator `xcodebuild` succeed, with no warnings from the module.
- Failures outside this series: `dated.test.ts` (7 tests) fails the same way without these changes, and core's typecheck fails in `src/rpc/memory.test.ts` (`process`).
