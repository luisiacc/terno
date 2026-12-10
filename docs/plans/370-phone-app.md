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
5. `packages/backend`: **lifecycle** (`pause()`/`resume()` that stop timers and close the store and in-flight requests before a reload, per the W05 drafts' rule) and **`syncOnce(deadline)`**, one bounded pass for iOS background refresh and Android WorkManager.

### 3. Shared AI work on the phone (the owner's "work done once")

- The phone runs the same job code as the desktop, so a shared job's first request is the same bytes and the same `callKey`, and the account's Durable Object answers it from another device's accepted answer (plan 320 §1–§2). A phone in the background never waits on a lease; it looks up and runs.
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

## Stages

0. **Scaffold:** `apps/mobile` (Expo dev build, iOS and Android), tokens from the final design, tabs and stacks with placeholder screens, typecheck/lint in the monorepo, the architecture test (no lazy loading) extended to it.
1. **The engine on the phone:** the SQLite JSI module and driver, Hermes polyfills (`crypto.subtle` and `getRandomValues`, `structuredClone`, `TextDecoder` with `fatal`, streaming fetch bodies), the mobile `Platform` and cipher (Keychain/Keystore), the demo mailbox. Conformance suite and the AI vectors on a device. First-sync jank measured.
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
