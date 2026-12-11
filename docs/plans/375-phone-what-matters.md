# Plan 375: "What matters" on the phone, on the demo account's data

- **Status:** in progress: the fixes, the move to `@terno/client`, the demo server and snapshot, and the screens are built; screenshots and Astra's review are next.
- **Builds on:** plan 370 (the phone app; this is part of its Stage 2, brought forward on demo data) and plan 373 (TestFlight). The desktop's "What matters" is plans 204–210, 222, 244, 277 and 324.
- **Branch:** `t3/react-native-mobile-app`.

## The request

> fix all of that, and yes also build the what mattes view, it should be able to show everything, and what do you mean you haven't buld the mail angine? what else is left to make this app fully functioning with all desktop features

"All of that" is the subagent's list from the screen grid (2026-12-10):

1. Marta's row says "3 messages" but the reader shows one.
2. A conversation stays unread after you open it.
3. On the deleted-conversation screen, Back is a bare chevron; elsewhere it says "Inbox" or "Search".
4. Search before typing is a blank page: no title, no hint, no recent searches. In results, the first row sits right under the status bar.
5. The "What matters" tab icon stays an outline when selected, while Mail and People fill in. In light mode its selected label is dark navy, close to plain text.
6. The unread dot is level with the avatar's top, not its middle.

Earlier: "you can use data from the demo account".

## What exists

- **The phone app** (`apps/mobile`, plan 370 Stage 0) has an Inbox, a reader and Search over seven hand-written rows (`src/demo.ts`): one snippet each, read state fixed. "What matters" and People are empty states.
- **The desktop's "What matters"** reads `today.list` (sections, the digest row, counts, the history), `today.history` and `today.digest`. It acts through `dated.act`, `followups.act` and `today.waitingAct` (Done, Later, Remove, each with an Undo), plus `today.schedule` and `today.handoff`. Types are in `packages/core/src/today.ts` and `dated.ts`.
- **The wording is DOM-free but lives in the web app:** `lib/today-sentence.ts` (sentences and when-text), `lib/when.ts` (day and time words), `taskOf`/`alsoLine`/`laterChoices` in `lib/dated.ts`, and the ordering in `state/today.ts` (`feedGroups`, the rows) with `drawn()` in `feed.tsx`. `lib/dated.ts` and `state/today.ts` mix that pure logic with the RPC client, zustand and snacks.
- **The demo account** (plan 292) is mail only: no AI output is stored. `today.list` exists once the engine has run its jobs. The no-key `fake` provider recognises few items in the written corpus, so e2e seeds items straight into the store (`apps/web/e2e/helpers/today.ts`, `what-matters-feed.spec.ts`).
- **The engine isn't on the phone yet** (plan 370 Stage 1: native SQLite, polyfills, the mobile Platform).

## Design

### 1. The phone talks RPC from now on

The phone's screens call `RpcClient` from `@terno/core`, the client the desktop and web use, with the same typed methods (`threads.list`, `threads.get`, `threads.search`, `threads.act`, `today.list`, `today.history`, `today.digest`, `dated.act`, `followups.act`, `today.waitingAct` and their undos). Until Stage 1, the transport's other end is a **demo server** (`apps/mobile/src/demo/server.ts`). It is an `RpcServer` whose handlers answer from a snapshot and keep the user's changes in memory: read state, Done, Later, Remove, Undo. Stage 1 replaces the demo server with `BackendCore` over `createMemoryTransportPair()`; the screens don't change. A method the demo doesn't serve fails as an unknown method would, never silently.

### 2. The snapshot comes from the real engine

`apps/mobile/scripts/demo-snapshot.ts` runs on Node (`pnpm --filter @terno/mobile demo:snapshot`). It builds an in-process `Backend` (the shape of `packages/backend/src/test/stage0.fixture.ts`), seeds the demo corpus (`seedDemo`/`readDemoCorpus`), and fills "What matters" the way e2e does: straight into the store, through the store's own `dated.finish`, `followups.finish` and waiting fields, never through a model. It covers every kind: pay, renew, expire, respond, alert, event, delivery, ask, a promise of yours, a waiting conversation, a missed one, Coming up, the newsletters digest (ready), and Earlier with done, dismissed and over outcomes. Each item sits on a real conversation of the corpus that fits it. The script then calls the RPC methods above and writes `apps/mobile/src/demo/snapshot.json`: the `today.*` answers plus `threads.list` for the Inbox and `threads.get` for every conversation either list names. The clock is fixed, and the phone's demo server moves the snapshot's times to the moment it starts, so relative words ("Today", "Was due Wed") stay right.

The snapshot is checked in (privacy: the demo corpus is fictional, all on `.example`). It's regenerated when the corpus or the shapes change; a test checks it parses against the contract's result types.

### 3. Shared wording moves to `@terno/client`

Moved, never copied (plan 370, decision 4). The web imports them from there, and their tests move with them:

- `lib/when.ts` becomes `@terno/client/when`;
- `lib/today-sentence.ts` becomes `@terno/client/today-sentence`, with `FeedGroupKind` and its helpers from `state/today.ts`;
- the pure half of `lib/dated.ts` (`taskOf`, `TodayTask`, `alsoLine`, `datedText`, `laterChoices`, and what they need) becomes `@terno/client/dated`. The half that calls RPC and shows snacks stays in the web.
- `feedGroups` and the row building in `state/today.ts`, and `drawn()` in `feed.tsx`, become `@terno/client/feed`: rows in order, given the list, whether Coming up is open, and the held ids. The web's zustand store calls it.

### 4. The phone's "What matters"

- **Layout** follows the final design (`docs/design/mobile/screens/01-what-matters.html`) and the desktop's rules:
  - a large title "What matters";
  - the lead sentence (`todayLead`'s words: "1 missed and 3 to do today. 5 waiting on you.");
  - one list with no headings, in the desktop's order;
  - each row has the face (the same tinted avatar), the sentence (name in semibold, two lines) and the when-text on the right in the desktop's tone (missed red, today medium, later quiet);
  - the newsletters row;
  - the "Earlier" and "N coming up" pills, each opening its rows below them.
- **Rows open their conversation** in the What matters tab's own stack.
- **Done and Later** sit on swipe actions: a leading swipe is Done, a trailing swipe is Later, and a full trailing swipe takes Later's first preset. A long press opens the native context menu: Done, Later ▸ presets, Remove, Open. Every action shows an Undo toast, the phone's snack, and Undo restores the row exactly.
- **The newsletters page** pushes: one row per newsletter with its line, Archive all, Not a newsletter.
- **Earlier rows** are faded; done ones are checked and struck through, as on the desktop (plan 244).
- **Empty:** "Nothing needs you today." before any answer; the clear day as the desktop words it.
- **Skipped on the phone:** keyboard shortcuts, hover controls, Hand to…, Change…, and the gear's settings (they come with Settings in Stage 6).

### 5. The six fixes

1. The reader shows every message of the conversation from `threads.get`, oldest first, each with its sender, time and plain-text body. Bodies are text until the WebView reader of Stage 2 lands.
2. Opening a conversation marks it read through `threads.act` (`markRead`), as the desktop does. The Inbox and Search rows follow from the list's answer.
3. Every tab stack names its root as `initialRouteName` (`unstable_settings`), so a conversation opened by a deep link still has its list underneath and Back says "Inbox" or "Search".
4. Search before typing shows a title ("Search") and a quiet hint ("Find mail by who sent it, its subject or any word in it."). Recent searches wait for Stage 2's search history. The search bar no longer hides the navigation bar, so the title stays and the first result sits below the bar.
5. The What matters tab uses `sparkles` for both states, since SF Symbols has no outline sparkles: the selected tab shows by its capsule and tint. The tab tint gets its own palette color, `tab`: in light a brighter blue (#245da5, over 6:1 on the bar) than the navy accent, which read as ink; in dark the accent.
6. The unread dot is centered on the avatar's middle, computed from the row's top padding and the avatar's size.

## Tests

- `@terno/client`'s moved modules keep their tests. New tests cover the feed ordering (missed, today, waiting, days, ahead, then Coming up and Earlier under the pills, and held rows staying put) and the demo server: read state, Done/Later/Remove with Undo, and an unknown method failing.
- The snapshot test parses `snapshot.json`'s answers with the contract and checks that every kind in §2 is there.
- Web: the What matters e2e specs (`what-matters-feed.spec.ts` and its neighbours) and the moved modules' unit tests run unchanged, proving the move changed nothing.
- Phone: typecheck, lint, the units, and screenshots on the simulator in light and dark: What matters, each pill open, the newsletters page, swipe Done with Undo, a long-press menu, the reader with three messages, and an unread row going read.

## Perf and resources

The snapshot is plain JSON bundled with the app; it's small (the Inbox's first page and the named conversations, about 100 KB). Lists use `FlatList` until FlashList comes with the 50k gate in Stage 2. No timers. The demo server answers in-process.

## Out of scope

The engine on the phone (Stage 1), live AI, People's content, Settings, compose, and the HTML reader.

## Revisions after Neon's review

Neon (Gemini 4 Neon, high) read the plan against the code and made 12 points. Taken:

1. **Hermes.** `@terno/core/rpc` imports no Node built-ins; the memory transport's `structuredClone` comes from Expo's WinterCG runtime; zod 4 probes `new Function` and falls back when Hermes refuses it. The phone now depends on `@terno/core` directly (pnpm's strict resolution).
2. **A partial handler map.** `RpcServer` threw a `TypeError` (reported as a bug) for a contract method with no handler. It now fails as `UNKNOWN_METHOD` and takes `Partial<Handlers>`; the backend's `createHandlers` still returns the whole map, so it can't miss one. Tested.
3. **The newsletters page's methods** (`today.digestArchive`, `threads.undo`, `today.notNewsletter`, `today.newsletterAgain`) are served. The contract has no runtime result schemas, so the snapshot test checks shapes and coverage itself.
4. **The store calls and their traps** (no workers started; `today.finished` on for the history; `queueScan`'s skips; Coming up past the seven shown days; Missed within seven; `followups.finish`; the digest's `begin`/`write`; Earlier's three outcomes) went to the snapshot script's author before it was written.
5. **The cut** is as Neon drew it: the pure half of `dated.ts` (with `waitingSaid`) moved, the acts stayed; `todayAnswer`'s row building became `feedRows(list, { comingUpOpen, prior, held, reading, now })`, its `Date.now()`s passed in.
6. **More pure helpers moved:** `todayLead`, `faceOf`/`itemWho`, `digestLabel`, and the Later presets' names (`presetLabel`, `presetWhen`). The clear day's words (`momentsOfList`) stay on the desktop for now: the phone's lead says "Nothing needs you today." on a clear day.
7. **Time shift by whole local days**, every moment and day moved, a section's bucket worked out again with `displayBucket` (a week's Monday shifted by days stops being a Monday). The snapshot is taken in London's zone (the corpus's people live there).
8. **Desktop rules over the mock:** no semibold names in the sentence (plan 324's one weight), no "owes you" rows (plan 280), the digest row says `digestLabel` (no senders), `todayWhen`'s words, "Earlier" and "N coming up", and the also-line.
9. **Guards:** rows without a task (Earlier, reminders, the digest) get no swipe and no menu; an empty Later window means no trailing swipe and no Later submenu. Earlier starts closed. Done moves the row into Earlier at once, and Undo takes it out again.
10. **Lists follow the reader:** the demo server emits `changed` and `todayChanged`, and every list asks again on them, so reading a conversation unbolds it under the reader.
11. **What matters' stack** has its own reader (`/(matters)/[id]`) and newsletters page; the routes test covers both. A cold deep link's Back title still needs a look on the simulator.
12. **Search** keeps one `FlatList` always, its empty state being the hint or "No results", so the inset never changes under the bar. The plan's hint copy now matches the catalog's, and §5 item 5 now describes `p.tab`.
