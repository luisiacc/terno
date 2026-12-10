# Plan 370: Terno on the phone (iPhone first, Android from the same code)

- **Status:** proposed, draft 1. Nothing is built. Design iterations with Gemini 4 Neon are under way (`docs/design/mobile/`, §5); the Codex critique of this plan follows them.
- **Builds on:** main at `262e8c681` (1.1.2). Plans 04 (storage and the web worker), 15 (designs), 99/259 (Google and Microsoft clients), 112 (background slices), 297/298 (Pro), 320/321/348 (shared AI work, categories and settings sync), 324 (What matters calm list), 339 (reply answers), 369 (Ask).
- **Branch:** `t3/react-native-mobile-app`.

## The request

> ok lets start building the iphone app, we'll use react native so it works for android as well, on iphone we want very native components and transitions, on phone we won't have the 22 themes/styles, just one style in light/dark.
>
> and we need to build all our current features tehre, whenbuilding have into account the word done to no repeat ai calls on multiple devices linkedto the same pro account.
>
> the goal here is to be very intuitive and easy to use, with nice transitions, the pro features need to be there as well.

Then: "do design iterations with neon to reach good place with design".

## What exists

- **The engine is already host-agnostic.** `@terno/backend/portable` (`packages/backend/src/portable.ts`) is the backend without Node; the web build hosts it in a Web Worker (`apps/web/src/web/worker/backend.worker.ts`) with `HostCapabilities` `{imap:false, agents:false, backgroundSync:false}`. The UI talks to it over one RPC contract (~300 methods, `packages/core/src/rpc/contract.ts`) through a `Transport` (`packages/core/src/rpc/envelope.ts:45`); `createMemoryTransportPair()` (`packages/core/src/rpc/memory.ts:8`) is an in-process one. Hosts inject `Platform` (`packages/store/src/platform.ts`), providers (`ProviderRegistry`, `packages/mail/src/types.ts:552`), a cipher, an incoming processor and a signer through `BackendCoreOptions` (`packages/backend/src/core.ts:117-205`).
- **Storage takes a driver.** `SqliteDriver`/`SqliteConnection` (`packages/db/src/connection.ts`) is synchronous and needs FTS5 and JS scalar functions (`terno_body_match`, `terno_matches`, `terno_opening`, `terno_subject_key`, `terno_address_key`, `terno_part_match`, `packages/db/src/rules.ts:144`, `body-parts.ts:171`). Two drivers exist: node:sqlite and SQLite-WASM. One conformance suite covers every adapter (`docs/STORAGE.md`).
- **Node-only corners** a phone build must not import: `compose.ts` (nodemailer, node:stream) reached from the refresh-token Gmail provider's send path (`packages/mail/src/gmail.ts:92`); `microsoft.ts` imports `oauth-loopback.ts` (node:http) at the top and `graph-api.ts:18` imports it; imapflow/nodemailer for IMAP/SMTP; agents, unsubscribe-node, icons' node transport, the cloud stand-in.
- **OAuth** is loopback with PKCE on desktop (`packages/mail/src/oauth-loopback.ts`), Google's in-page token flow on the web (access tokens only). Clients are baked into builds (`scripts/release-env.mjs`).
- **Background:** the 40 s poll (`core.ts` `SYNC_INTERVAL_MS`), the idle categorizer, retries and focus checks all assume a long-lived process. `sync.focus`/`sync.network`/`sync.now` exist; there's no one-shot, time-bounded sync and nothing pauses the engine.
- **Client logic lives in the web app.** `apps/web/src/lib` and `state` hold 227 modules (~36k lines: drafts, ask, summaries, What matters, actions and undo, selection, search, signatures, snippets…); 121 of them touch no DOM. React Native can't import the other 106, and copying the rest would fork the product's behaviour.
- **Shared AI work is built for phones** (plan 320 §4.7 item 10): every route is HTTPS with the install credential; a phone implements Pro sign-in and step-up, the share routes, `@terno/sync`'s primitives, the mailbox handover for providers it holds, and must pass the canonical-request vectors (`packages/backend/src/shared-requests.test.ts`) and the join vectors (`packages/sync/src/__vectors__/join-v1.json`). Stage 0 found the formatter (`inWords`, `packages/backend/src/dated.ts:82`) byte-identical on Node, Chromium and Electron; **Hermes wasn't measured.**
- **Pro is bought through Creem's checkout in the browser** (plans 298, 307).

## Decisions proposed

1. **Expo (SDK 58, React Native 0.89, New Architecture), one app in `apps/mobile`**, with a development build (no Expo Go), expo-router on `react-native-screens`' native stack and native tabs (UINavigationController and iOS 26's tab bar with Liquid Glass), native sheets with detents, `UIContextMenu` through zeego, Reanimated 4 and Gesture Handler 3 for swipe actions, `@shopify/flash-list` for every list, SF Symbols through `expo-symbols` on iOS (Material Symbols on Android).
2. **The engine runs on the phone, in-process, unchanged.** `BackendCore` from `@terno/backend/portable` in Hermes, joined to the UI by `createMemoryTransportPair()`. Mail stays on the device (the privacy non-negotiable), and the shared AI jobs build the **same bytes** as the desktop's, which is what makes plan 320's call keys match across devices. The RPC boundary stays, so the engine can later move to a second JS runtime (a worklet runtime) without touching the UI if first sync shows jank.
3. **A native SQLite driver of our own**, a small JSI module (`apps/mobile/modules/terno-sqlite`, C++ over the SQLite amalgamation with FTS5): synchronous `exec`/`prepare`/`all`/`get`/`run`, and `sqlite3_create_function` calling back into JS on the JS thread, which neither op-sqlite nor expo-sqlite offers. It implements `SqliteDriver` exactly; the store conformance suite runs on it on a device.
4. **A shared client package**, `packages/client`: the DOM-free client logic moves out of `apps/web/src/{lib,state}` **as each mobile feature needs it** (moved, never copied; the web imports it from there), with platform seams (storage, timers, haptics, announcements) injected. This is the refactor the feature needs (§2); without it every behaviour exists twice.
5. **One style, light and dark,** from Atelier's palettes, mapped onto iOS's system materials and Dynamic Type. No style or palette pickers on the phone.
6. **Accounts in the first version:** Gmail and Outlook (both REST). IMAP needs raw TCP and TLS on the phone (a native socket module under imapflow) and comes later (owner's decision, §8).
7. **Pro on the phone** signs in to the same Terno account and joins the account's devices as plan 320 designed; AI runs on the device through Terno's relay. How a phone *buys* Pro is the owner's decision (§8): App Store rules require in-app purchase for digital features bought in the app.
8. **Never lazy-load** (AGENTS.md): plain imports, one bundle, no `React.lazy`, no dynamic `import()`.

## Design

### 1. The app (`apps/mobile`)

- **Navigation** (draft; settled by §5): tabs **What matters · Inbox · People**, and iOS 26's separate **Search** tab (search and Ask). Settings opens from the account button. The Inbox tab is a stack over **Mailboxes** (as Apple Mail), opening on the unified Inbox. A conversation is a push (a zoom transition from its row on iOS 26); compose and reply are sheets with detents that can be pulled down to keep the draft (the phone's form of "never lose work"; on the desktop, composing stays inline).
- **Lists:** FlashList, recycled rows, render counts asserted as on the web. Swipe actions: leading = read/unread, trailing = Archive (full swipe), Later and More; long press = native context menu with a preview.
- **The reader:** message bodies through the existing preparation (`l/mail-prepare.ts`, `l/mail-css.ts`, `mail-dark.ts`, moved to `packages/client`) into one `WKWebView` per message sized to its content (no inner scroll, the desktop rule), JS off, remote content by consent, links to the system browser or the app's link menu.
- **Composer:** a native text view for plain mail; rich text through the shared ProseMirror model (`@terno/richtext`) in a WebView editor, decided in Stage 3 after measuring keyboard latency.
- **Haptics and motion:** native transitions only; nothing custom past `--motion`'s cap; Reduce Motion respected.
- **i18n:** `t()` from `@terno/i18n`, en and es together; phone-only strings in the same catalog.
- **Accessibility:** every control labelled, Dynamic Type to AX5 in lists and the reader, VoiceOver rotor actions for swipe actions.

### 2. The refactors this needs (stop-and-ask items)

1. `packages/client` (decision 4), extracted per feature with its tests moving alongside.
2. `packages/mail`: the Gmail send path builds MIME with `buildRawPortable` (no nodemailer); the Microsoft token session moves out of `microsoft.ts`, so `graph-api.ts` no longer reaches `oauth-loopback.ts`; a `mobileRegistry()` like the web's.
3. `packages/mail`: an **OAuth code receiver** port replacing `openLoopback` where the host gives one (ASWebAuthenticationSession / Custom Tabs with a custom-scheme redirect); new Google iOS and Android clients; the Entra app gains `msauth.<bundle>://auth`.
4. `packages/core`: `HostInfo.kind` gains `"mobile"`; `HostCapabilities` gains what the phone lacks (`print`, `agents`, `imap` false).
5. `packages/backend`: **lifecycle** (`pause()`/`resume()` that stop timers and close the store and in-flight requests before a reload, per the W05 drafts' rule) and **`syncOnce(deadline)`**, one bounded pass for iOS background refresh and Android WorkManager. Today `stop()` is final and `autoSync` is read only after startup has already woken scheduled sends and devices (`core.ts:1233`, `:1308`, `:1750`), so this is a **headless start** option chosen at construction, one owner of the mailbox across foreground and background launches, and cancellation that reaches provider requests and cursor commits (Codex 3).
6. `apps/web/src/lib/drafts.ts`: the **draft controller** (revisions, debounce, retries, conflicts) split from its DOM input and RPC singleton, behind an injected RPC and an editor snapshot, before phone compose (Codex 11).
7. **The reader boundary:** where HTML is sanitized and prepared (`mail-prepare.ts` takes a DOM element today), and how the WebView reports height, is prototyped before `mail-prepare` moves (Codex 12).

### 3. Shared AI work on the phone (the owner's "work done once")

- The phone runs the same job code as the desktop, so a shared job's first request is the same bytes and the same `callKey`, and the account's Durable Object answers it from another device's accepted answer (plan 320 §1–§2). A phone in the background never waits on a lease and starts no model work: it looks up answers other devices published and leaves the rest queued for the foreground (Codex 7).
- **Must pass, in Hermes on a device, in CI:** `shared-requests.test.ts`'s vectors, plan 320's formatter check (`inWords` for its 480 instants in four zones, en-GB and es) and `join-v1.json`. If Hermes's `Intl` differs (it formats through the platform on iOS), the formatter moves to a deterministic one shared by every host, and the desktop's vectors are re-run so nothing changes there.
- **Joining:** a phone signs in to Pro by code; if it holds the Pro account's mailbox it joins through the mailbox handover by itself (§4.7), else a member in front shows the 8-digit device code. Copy for code mode: "Open Terno on one of your other devices."
- **Crypto:** `@noble/*` as on the desktop (pure JS, same vectors). ML-DSA-65 signing in Hermes is timed in Stage 1; past 150 ms a push, CryptoKit (iOS 26) and a pinned BoringSSL (Android) behind `SignerPort`, checked against ACVP's vectors.
- **Settings sync (348) and categories/filters (321):** the same engine code; the phone's look and layout stay its own.
- **Phone-specific:** a phone in the background answers no joins; a phone asleep catches up by pulling records on wake.

### 4. Sync, notifications, battery

- In front: the engine's normal loop (Gmail's 40 s poll; Graph's delta), paused the moment the app leaves the screen.
- Behind: `syncOnce(25 s)` from `BGAppRefreshTask` / WorkManager; new mail found there raises local notifications (with the What matters sentence when one exists). This is as good as iOS allows without a push.
- **Push** needs a server that hears of new mail (Gmail watch through Pub/Sub, Graph subscriptions) and wakes the phone with a content-free push: the owner's decision (§8), because Terno's server would learn *when* an account gets mail.
- Badge, verification-code notifications with Copy, the morning brief and reminders as local notifications.

### 5. Visual design

`docs/design/mobile/`: the kit (`kit.css`, `kit.js`), screens (`screens/*.html`), renders (`render.mjs`, `shots/<round>/`), and reviews (`reviews/`). Iterated with Gemini 4 Neon until the screens hold up; the final kit becomes the app's tokens (`apps/mobile/src/theme.ts`). Rounds are recorded below as they finish.

- **Round 1** (9 screens: What matters, Inbox, Mailboxes, the reader, compose, Search, Ask, People, Settings): Neon's scores averaged about 6 (dark mode and Settings lowest). Taken: the tab is **Mail** (it holds Mailboxes, so "Inbox" contradicted its own back button); Compose and the account button on every root screen; Spaces as a global lens ("Everything ⌄"); the reader's answer pills in one horizontal rail, so the message and its attachment sit above the fold; a stronger Whisper tint (`oklch(0.958 0.004 91)`) with pills raised on it; calmer avatar fills in dark (white initials ≥ 4.5:1) kept apart from the bright marks; one 20 pt content line with the unread dot in the gutter; the thread count as a small pill; monochrome Settings icons with no sparkle, grouped Mail / Sorting and AI / Writing / App; the Ask answer inside a Whisper card with its sources as ordinary mail rows; Search's separate dismiss button; People with name and time on one line and quieter rows for "You're waiting" and "Nothing open"; the iOS 26 soft scroll edge under floating bars. **Declined:** denser Inbox rows (the owner prefers airy rows) and a "Later" swipe on mail (mail has no snooze; Later belongs to What matters, People and Follow-ups). Added in round 2: undo send (the draining-border pill), a person, sign-in, My Account and Devices, the Write sheet, the Move sheet.
- **Round 2** (15 screens): about 7–8. Taken: Neon's Mailboxes (Space lens left, Compose and the account button right, no Space pill row) and its Write sheet anchored above the keyboard; the reader's toolbar as a pair, Reply and Move; Settings as a sheet with My Account inside it; five new screens (To sort, the context menu, the Pro offer, first sync, the Later sheet); "Overdue" rather than a red date; elapsed time on People in words. **Owner, 2026-12-10:** solid avatars with white initials looked cheap; avatars are now the desktop's tint (the person's color as ink on a faint wash of it).
- **Round 3** (20 screens): about 8.3 (undo send and sign-in 9, finished). Taken: glass text buttons keep the bar's 44 pt height (a kit cascade bug); a brighter dark Whisper (`oklch(0.265 0 0)`, `0.285` on sheets); What matters rows on one rule (40 pt face, first line centered on it, 17 pt); the drafts bar and every list on the 72 pt line; hairlines kept around a swiped row; Compose always rightmost; the reader's Trash apart from Archive; "Email" (not "Write") for a new message to a person, so Write always means AI; Neon's To sort (whole subject, the category a menu you can change, then ✕/✓) and Pro offer (one 20 pt spine, reply pills and an Ask example, a visible dark card); sheets with real screens under them; one close-button and grabber rule; "Star", "Mark as read" for an unread row. **Declined:** headings on People (owner, plan 281: one list, longest wait first; the gaps were removed instead).
- **Round 4** (20 screens): about 8.4; the scores have levelled off, so the rounds stop here. Taken: Neon's Write sheet (taller, filled tone pills with a chosen one shown) and To sort (the category guess, then "Not Bills" and "Add", the desktop's words, with "Add all"; the teaching line moved under the list); three answer pills wrap to a second row instead of clipping; Reply centered in the reader's toolbar; one picker-sheet row (52 pt, 24 pt icon, 56 pt hairline) for Move and Later; dark sheets dim what's under them and have an edge; quieter "You're waiting" rows in dark; small alignment fixes (the drafts bar on the 72 pt line, My Account's card on 32 pt, the welcome buttons on 20 pt). **Kept as is:** where a Whisper card says "Written with AI" (in its header when it has a title, at its foot when it doesn't) and "Sync settings, categories and rules" (it says what syncs). What's left is polish the native build settles (real SF Symbols, UIKit sheets and menus). Final renders: `docs/design/mobile/shots/final/` (contact sheets; `node docs/design/mobile/render.mjs <round>` renders every screen).

## Stages

0. **Scaffold:** `apps/mobile` (Expo dev build, iOS and Android), tokens from the final design, tabs and stacks with placeholder screens, typecheck/lint in the monorepo, the architecture test (no lazy loading) extended to it.
1. **The engine on the phone:** the SQLite JSI module and driver, Hermes polyfills (`crypto.subtle` and `getRandomValues`, `structuredClone`, `TextDecoder` with `fatal`, streaming fetch bodies), the mobile `Platform` and cipher (Keychain/Keystore), the demo mailbox. Conformance suite and the AI vectors on a device. First-sync jank measured. **Gates before Stage 2** (Codex 1, 2, 4, 6): a release-signed sign-in to Gmail and Outlook on both systems that syncs after a cold restart; Gmail JSON and Graph MIME capture through the incoming processor off the UI thread; release Metro bundles on both systems that import the real `mobileRegistry`; the crypto primitives installed before the engine's imports run, checked on both systems.
2. **Core screens on the demo mailbox:** Inbox, Mailboxes, the reader, compose and reply, search, What matters, People, settings shell. `packages/client` grows here.
3. **Accounts:** Gmail and Outlook sign-in, the provider splits, sending, drafts, attachments.
4. **AI and Pro:** summaries, reply answers and drafting, Ask, follow-ups, To sort, What matters live; Pro sign-in, devices, shared AI work, purchase (per §8).
5. **Lifecycle:** background refresh, notifications, badge, offline.
6. **Parity:** rules, categories, signatures, snippets, send later and undo send, Spaces, storage, every settings section that applies; Android's Material pass.
7. **IMAP**, if chosen.

## Tests

- Unit: `packages/client` modules keep their tests as they move; the SQLite driver's own tests; mobile host pieces (lifecycle, `syncOnce`, OAuth receiver) with fakes.
- On device (CI on the iOS simulator and an Android emulator): the store conformance suite on the JSI driver; `shared-requests` and the formatter and join vectors in Hermes.
- Flows: Maestro specs for the main flows (open a conversation, archive with undo, reply, search and Ask, What matters Done/Later).
- Perf: a 50k-thread mailbox on the device: list scroll at 120 Hz without dropped frames on an iPhone 15, conversation open ≤ 150 ms, search keystroke ≤ 50 ms, first-sync slices ≤ 16 ms on the JS thread.

## Out of scope (first version)

iPad and Mac Catalyst layouts; agents (MCP); printing; .mbox export; contact photos from the Mac helper; custom themes, styles and palettes; the command palette (its parts live in search, Ask and context menus); IMAP until Stage 7; push until the owner decides.

## For the owner (§8)

1. **Buying Pro on a phone:** in-app purchase (Apple and Google take 15% under their small-business programmes; the server learns to accept their receipts) or sign-in only (buy on terno.app; the app shows no price or link outside the storefronts where Apple allows one).
2. **IMAP accounts on the phone:** later (proposed) or in the first version.
3. **Push for new mail:** background refresh only (proposed for the first version) or a content-free push relay.
4. **Compose as a sheet on the phone** (proposed), where the desktop composes inline.
5. **SF Symbols on iOS** (proposed) instead of Hugeicons, so the phone looks native; Hugeicons stay on the desktop and web.
6. **Send later from a phone that sleeps** (Codex 10): the send goes out on the phone's next wake (proposed), or another of your running devices sends it on time (it would need the draft and the right to send).

### The owner's answers (2026-12-10)

1. **`packages/client`: yes.** The app logic moves out of `apps/web` into `packages/client`, feature by feature, with the draft controller and the reader's preparation split from the DOM (§2 items 1, 6, 7).
2. **Pro through Apple and Google**, in their own purchase flows, priced with their 15% on top of the $15 (Apple's nearest price point at or above $17.25, the same on Google Play). The Pro server learns to verify their purchases and renewals: plan 372.
3. **New mail by background checks only**, no push relay.
4. **Send later is kept by every device:** a scheduled send goes out on time from whichever of the person's devices gets there first, coordinated so it goes once and only once: plan 371. Without Pro (no linked devices) the phone sends on its next wake.
5. Taken as proposed: IMAP after Gmail and Outlook, compose as a pull-down sheet, SF Symbols on iOS.

**How the work runs (owner):** each plan and build decision is put to Gemini 4 Neon before it's settled; each feature, once landed, gets a bug-hunting code review from Codex's GPT-6.2 Astra, and every finding is fixed with a test.

### Astra's review of the mail split (242277ca3)

Six findings, all taken. Fixed in code, each with a test: a sign-in cancelled while its sheet is still opening ends at once and the late sheet is closed (`openWithin`); the phone proves a stored Gmail grant (`beginGmailRenewal`) and withdraws a removed account's (`revokeGoogle`, never for a synthetic Google); the portability check is esbuild's own graph under browser and react-native conditions, through every workspace package, catching any spelling of a Node builtin, imapflow or nodemailer. **Changed in the plan:** Gmail on Android can't use the browser redirect (Google refuses custom schemes for Android clients, and its Android offline access issues a code for a server client, whose secret can't ship in an app or pass through Terno's server). Android's Gmail signs in with Google's `AuthorizationClient` and gets its access tokens from Play services, which renews them; Terno holds no refresh token there, and the Gmail REST provider runs on those tokens through the token-broker path the web already uses (`GmailTokenBroker`). iOS keeps the code flow with Google's iOS client (reversed client id redirect).

### Neon on the build decisions

Neon's review is in `docs/design/mobile/reviews/neon-build-decisions.md`. Taken:

- Expo SDK 58 with generated native projects (`expo prebuild`, never committed), a dev client, and local Expo modules for the native pieces: SQLite, the worker runtime, purchases and background checks.
- expo-router with its routes in `apps/mobile/src/app`, so the architecture test's `apps/*/src` scan covers it, and `asyncRoutes: false`: one eager bundle, no lazy loading.
- Our own small SQLite JSI module rather than op-sqlite or expo-sqlite, because `packages/db` needs synchronous calls and JS scalar functions.
- Neon's build order: the refactors, then the scaffold, then Stage 1's gates before any real screen.

The rest (purchases, send later, background checks) is settled in plans 371 and 372 and in Stage 5.

### Stage 0: the scaffold

`apps/mobile` (`@terno/mobile`) runs on the iOS simulator. It has:

- four native tabs: What matters, Mail, People, and iOS 26's own Search tab;
- a native stack in each tab, with iOS's large title over glass;
- the design's light and dark palette (`src/theme.ts`, kit.css's oklch converted to hex) and tinted avatars;
- an Inbox, a reader and search over a stand-in mailbox (`src/demo.ts`), which goes when the engine runs on the phone in Stage 1.

Strings come from `@terno/i18n` in the system's language. The one new string is the Mail tab's label.

Expo 58 pins React Native 0.88.2 and React 19.3.0 exactly, so the app pins them rather than using the catalog's React.

The bundle id is `dev.terno.mobile`, confirmed by the owner on 2026-12-10 (plan 373).

Expo 58 is built against Xcode 26.4. This Mac has Xcode 26.1.1, whose Swift 6.2.1 refuses one line of `expo-modules-jsi`: a pointer sent into an actor-isolated closure. `patches/expo-modules-jsi@58.0.24.patch` passes it as an `Int` address. The patch goes when Xcode is updated, which is also the moment to check that the app still launches: Expo's build script warns that a JSI framework built without 26.4's symbol exports can crash beside a precompiled expo-modules-core.

**Update (2026-12-10):** the owner installed Xcode 27.2 (Swift 6.4.2). Expo's original line compiles there, so the patch is gone. The app builds and runs on the simulator without it, and it compiles for a device.

### Astra's review of the scaffold (19dc42290)

Astra found eight issues; all are fixed.

**Fixed and tested in Node:**

- **A search result opened in the Mail tab**, so Back couldn't return to the results. Each list tab now has its own reader route (`src/routes.ts`), and a test checks that every route's file exists.
- **iOS's own controls stayed in English on a Spanish phone.** `CFBundleLocalizations` now lists every shipped language, and a test checks it against `LOCALE_IDS`.
- **VoiceOver heard neither the unread state nor what the count meant.** A row is now one control named by `threadLabel` in `@terno/client`: the sender, "unread", "3 messages", the subject, the date and the preview, as the web row says it (plan 188). The decorative avatar is hidden from VoiceOver.
- **Dates were English words in the stand-in mailbox.** They're now formatted by the desktop's own `listDate` and `messageDate`.

That date formatter is what started `packages/client`. `apps/web/src/lib/format.ts` (DOM-free, and needing only core and i18n) moved there with its tests; the web keeps a one-line re-export. The client's shipped code is type-checked with neither DOM nor Node types; its tests have their own config.

**Fixed, checked on the simulator rather than by a test.** There's no component test harness for the phone yet; a Maestro or jest-expo harness is owed before Stage 2's screens.

- **Every row lost its layout.** `Link asChild` dropped the `Pressable`'s style callback. The row now navigates from its own `onPress`.
- **The native bars stayed light in dark mode.** The navigation theme now follows the system together with the palette.
- **The count clipped at large text sizes.** Its pill now grows with the text.
- **A stale link showed a blank reader.** It now says the conversation isn't here and offers Go to Inbox.

### The first run on the simulator (2026-12-10)

The native side launched as built, so plan 370's Xcode 26.1 patch holds on the simulator.

**The JavaScript crashed on its first plural.** Hermes has no `Intl.PluralRules`, and the row's spoken "3 messages" asked for one. `src/polyfills.ts` is now the app's first import. It loads FormatJS's plural rules and list format, with data for every shipped language. `polyfills.test.ts` removes both constructors, as Hermes lacks them, and checks that every language still gets plurals and lists. This is the start of Stage 1's polyfills; `crypto.subtle` and the rest join them with the engine.

**Seen working:**

- the four tabs with iOS 26's glass bar and the separate Search circle;
- rows as the design draws them, in light and dark;
- iOS's own push to the reader, with a glass Back button;
- Search's own field at the bottom, a result opening in Search's stack, and Back keeping the query;
- every row read by VoiceOver as one control ("Marta Ruiz, unread, 3 messages, …");
- the count pill growing at accessibility text sizes.

**Fixed after this run:**

- the empty sentence sat low, because the content box is the full frame pushed down by the header; it's now centered between the header and the tab bar;
- the count became a rounded square at large sizes; it's now a full pill.

**Owed to Stage 2's reader:** its navigation bar has no title, so VoiceOver calls it "RNSScreen". Spanish on the device is unchecked, because the device tool can't change the system language; the unit tests cover the catalogs and `CFBundleLocalizations`.

### Astra's review of the client move, the first run and TestFlight (685c8f4d0, 17dc173c1, 2d2d311a4)

Seven findings, all fixed. Astra confirmed the format move into `@terno/client`, the import order, and that a dirty tree refusing the upload is intended. The four TestFlight findings are in plan 373's notes.

1. **Spanish rows could crash.** FormatJS's plural and list polyfills resolve every tag through `Intl.Locale`, which Hermes also lacks: `new Intl.PluralRules("es-MX")` threw. The `Intl.getCanonicalLocales` and `Intl.Locale` polyfills now load first. The test removes all four constructors (it had left Node's `Locale` in place, which hid the crash) and formats in `es-MX`.
2. **Android's empty state was off center.** Its header and tab bar sit outside the content, so the iOS bottom padding counted them twice. The padding is now iOS only. This isn't unit-testable yet; it's owed to the component harness Stage 2 needs.
3. **The icon test accepted any `.icon` folder.** It now requires the desktop's `apps/desktop/resources/icon.icon`.


## Revisions after the Codex review

Codex (read-only, against the code) gave twelve points; all are taken.

1. **OAuth is a Stage 1 gate.** Google refuses custom-scheme redirects for Android clients, and `msauth.<bundle>://auth` is the iOS form of the Entra redirect. Per system and provider the plan names the supported flow and registration (iOS: Google's iOS client with its reversed client id; Android: the flow Google supports for an installed app, with the package name and signing certificate; Entra's Android redirect with the signature hash), keeps PKCE, state and the Pro nonce where the flow allows, and proves a release-signed build gets the mail scopes, refreshes after a cold start and signs in again after a revoke. The refresh token stays bound to the client that issued it (`oauth-clients.ts:39`).
2. **Incoming mail has a real path.** Gmail and Graph capture throw `worker-unavailable` without an `incomingProcessor` (`gmail-api.ts:518`, `graph-api.ts:409`). The phone hosts the existing processor off the UI thread (a worklet runtime, as the web hosts it in a Worker) with Fetch, Request and Response that stream and cancel. Gated on large attachments, cancellation and redirect refusal; the demo mailbox doesn't exercise this.
3. **Headless start and one owner** (§2 item 5). 25 s is our cap, inside whatever the OS allows; tested on a physical iPhone for expiry mid-page, the app opening during a background pass, and a background launch.
4. **The provider split is a bundle gate.** The portable entry points import no Node built-ins today; the edges come in through the registry: Gmail's refresh-token factory shares `gmail.ts` with loopback sign-in and nodemailer compose, and `graph-api.ts` reaches loopback through `microsoft.ts`. The REST factories and token sessions get their own modules and exports, phone code never imports the root mail barrel, and Stage 1 builds release bundles on both systems.
5. **SQLite acceptance** covers the whole driver contract (`connection.ts`): statement finalizing, BLOB and bigint binding, read-only open, pragmas, a true autocommit state (the thread read cache relies on it), errors, WAL and checkpoints. The conformance cases run on a device file through a runner without `node:sqlite` or Node fixtures, with binary round trips, nested rollback, reopen, migration from an older schema, and a 50k-thread gate for migration and first-sync frame stalls.
6. **Crypto by algorithm and order:** HMAC (call keys), AES-GCM (handovers) and Ed25519 (entitlements) through `crypto.subtle`, installed before any engine module runs (`keys.ts` makes a `TextEncoder` at load). The hybrid signature runs on its real path, including how a missing ML-DSA reports so the fallback signer is used. Signing runs off the JS thread from the start; signing already has tails past 60 ms on the desktop, so the 150 ms trigger is dropped.
7. **Background AI on a miss** (§3): a background phone looks answers up but makes no model calls and takes no leases; its work stays queued for the foreground. A desktop–phone race test counts upstream calls and covers expiry while the phone holds a lease.
8. **A portable vector runner.** `shared-requests.test.ts` and `join.test.ts` use Node fixtures; their cases and assertions move to a runner that drives the phone store and compares canonical bytes and the route-bound HMAC with the desktop's. `inWords` and the reader zone use the host's zone, so the formatter matrix sets the zone explicitly and covers DST, and the plan lists which requests may legitimately differ between a phone and a desktop in different zones.
9. **Pro wiring:** the phone's release config carries the cloud origin and the trusted entitlement keys, and share routes use the install-bound session. `DevicesService.knock()` can reach the mailbox responder without `inFront`, so answering a join gets an explicit foreground gate. Tested against a desktop member: step-up, Gmail Trash and Graph hidden-folder handovers, the code fallback, and suspension mid-join.
10. **Notifications and send later on a cold launch.** `Attention.beginPass()` stays quiet until a pass completes in that engine, so a one-pass background engine would never notify; a stored per-account notification checkpoint tells first import from new mail. Send later can't promise its minute on a suspended phone: a send that comes due while the phone sleeps goes out on the next wake, or from another of the person's devices if one is running (decided with the owner). Tested over repeated cold wakes, a missed refresh, and expiry while notifying.
11. **Drafts** (§2 item 6): the phone keeps every edit durably before its acknowledgement; tests cover pulling the sheet down, IME composition, and the process dying between an edit and its save.
12. **The reader** (§2 item 7): a prototype proves height reporting in WKWebView and Android WebView with mail scripts off, remote content blocked until consent, inline attachments, late images and long threads, before one WebView per message becomes the default.

