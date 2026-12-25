# Plan 425: the phone, instant all the time

## The request

> i found a performance issue when i added 2 accounts, and i was on the inbox, , changing between inbox, promotions,newsletters, was very slow and took like 2 seconds to change, lets investigate this, lets have a subagent do a full pass on performance on the phone for multiple scenarios that could slow the app down, it needs to be instant all the time.
>
> during adding these 2 accounts the app itself was sluggish on multiple actions, lets fix that, and look for other potential performance issues

## What exists (the audit, 2026-12-12)

- **One thread.** The phone's engine (`BackendCore`, SQLite through synchronous JSI) runs on the UI's JS thread in 8 ms slices (`host/engine.ts`, plan 376: "on the UI's thread for now"). An RPC is delivered by microtask (`packages/core/src/rpc/memory.ts`) with a `structuredClone` copy (Expo's pure-JS polyfill on the phone). So an engine event and every screen's re-ask after it run as one chain, and React renders after that.
- **The queries are fast:** the Inbox parts' first pages are 0.5–3.4 ms p95 at 29.5k threads (`store.perf.test.ts`). Measured on the simulator (sample mailbox, nothing syncing): the pill's tap to its rows rendered in ~20 ms of JS, the list's query 7–26 ms.
- **The pill switch's cost is the UI's:**
  - The Inbox keeps each pill shown once mounted, hidden by `display: "none"` (`app/(tabs)/mail/index.tsx`), and `PillList` isn't memoized, so every Inbox render renders every kept list.
  - FlashList 2.3's layout effects run on every render and measure a hidden list's cells as 0; its estimate falls to 0 and it renders every row it holds (simulated with FlashList's own layout code). Back on screen, it re-measures all of them.
  - Every Inbox render also rebuilds the native header: `barTitled()`'s options are a new object (`setOptions` in a layout effect), and `Stack.Toolbar`'s children are new (the stack's composition options removed and added again, re-rendering the navigator).
- **During a first download** each ingestion slice emits `changed` (coalesced only to the next task: one per 8 ms slice) and schedules `counts` (throttled to 200 ms). On each `changed` the Inbox re-asks every mounted pill list from the top, `counts.inboxParts` (twice: on `changed` and on `counts`), `followups.threads`; boot publishes a new object. Measured on Node (V8) with the real engine: 7–11 ms of JS per event before React; Hermes has no JIT (several times slower). Every answer is a fresh copy, so no row's `memo` holds, and `ThreadRow` reads `useBoot()`, whose value changes on every `counts`. Blurred screens (the native stack doesn't freeze them) and the other tabs (all mounted at launch) do the same.
- **Rows are heavy to mount and render:** on iOS `ContextRow` builds the whole `Link.Menu` tree (Move to, Categories) as it renders; `SwipeRow` keys its gesture by the thread's id, so a recycled cell rebuilds the gesture and its shared values; `ThreadRow` builds its swipe acts and `threadMenu()` every render.

## Design

### 1. A pill switch is a frame

- **Hidden lists don't render.** Each kept pill list is wrapped in `Freeze` (`react-freeze`, the library react-native-screens freezes with; a direct dependency now). A frozen list keeps its last real layout; nothing under it renders.
- **Hidden lists don't ask.** `usePaged` (and `ThreadList`) take `active`. Inactive, a `changed` that would re-ask is noted, not asked; on becoming active the rows held show at once and one re-ask runs if a change was noted (`pagedThreads` gains `pause()`/`resume()`).
- **The Inbox's own render is cheap:** `PillList` is memoized on its props; the bar's options and the toolbar's children are memoized on what they show (`barTitled` results by title and palette, `TitleOf`, `HeaderActions`).

### 2. A row is cheap

- `ContextRow` builds the menu's submenus (Move to, Categories) only when the menu opens. (iOS's `Link.Menu` takes its children up front; the row passes a top level whose choices are built on open where the API allows, else the submenus are built from a memo shared by the list.)
- `SwipeRow` keeps one gesture for the cell: no key by thread id; the shared values reset when the id changes. The pan's config is memoized.
- `ThreadRow`'s acts and menu are memoized on the thread and what they read.

### 3. A download doesn't flood the screens

- **Engine:** `changed` from first-download and backfill slices (anything not live mail or the user's own acts) is throttled like `counts`: the first at once, then at most every 400 ms, carrying the union of thread ids. Live mail and acts stay immediate. `counts` isn't emitted when nothing it counts changed.
- **Rows keep their identity:** `pagedThreads` reuses the previous row object when the new one's fields are equal, so `ThreadRow`'s `memo` holds across a re-ask.
- **Counts apart from boot:** the bootstrap's `counts` go in their own store (`useCounts`); `useBoot()` no longer changes on a counts event. `ThreadRow` reads only the setting it needs.
- **Fewer re-asks:** `counts.inboxParts` is asked again on `counts` only.
- **Blurred screens rest:** a list's and an RPC watch's re-asks wait while their screen isn't focused (`useIsFocused`), with one re-ask on focus if something changed.

### 4. Smaller fixes from the audit

- The phone's RPC transport copies plain data with a fast copy (objects, arrays, primitives, `Uint8Array`), not the polyfill.
- Search waits ~150 ms after the last keystroke before asking.
- The offline countdown (`ConnectionLine`) ticks only while its screen is shown.
- The reader: marking read doesn't re-read every body part (`threads.get` re-asked only when its messages changed); inline pictures yield with `hostYield`, not `setTimeout(0)`.

## Tests

- `pagedThreads`: paused, a change re-asks nothing; resumed, one re-ask; rows equal by fields keep their object.
- The Inbox: a hidden pill's list is frozen and asks nothing on `changed`; choosing it shows its rows at once and re-asks once.
- `ContextRow`/`SwipeRow`/`ThreadRow`: a re-render with an equal thread doesn't rebuild the menu or acts; the swipe's gesture survives a recycled id.
- Engine: first-download slices emit `changed` at most every 400 ms with the union of ids; a live arrival and an act emit at once (`core` tests).
- Boot: a counts event leaves `useBoot()`'s value as it was; `useCounts` updates.
- RPC copy: the fast copy round-trips every shape the transport carries (and `Uint8Array`), and its answers are copies.
- Measured on the simulator before and after: pill switch (cold and kept), and the Inbox during a busy engine.

## Perf

Every step removes work; nothing is added to a hot path. The engine's own budget (8 ms slices) is unchanged. Plan 376's rule (move the engine to its own runtime past 32 ms stalls) is reconsidered after these land, with numbers.

## Out of scope

- Moving the engine to its own runtime.
- The desktop (the engine change applies there too, harmlessly: the desktop's renderer already batches, but only within a frame; plan 547 gathers there too).

## Revisions after the Codex review

Codex read the plan against the code (12 points); what each changed:

1. **The throttle is the phone's, not the engine's.** `notifyChanged` also wakes the backend's own services (reminders, pins, follow-ups, Today), and the desktop's renderer already batches. The engine stays as it is; the phone's client gathers the download's `changed` events into one per ~400 ms (the union of ids; `views` and an empty id list kept), with a live arrival or the user's own act delivered at once.
2. **`counts.inboxParts` keeps both events.** "Not a newsletter" moves mail between pills with only `changed`. Its answer isn't pushed when it's the same (step 3's skip), so asking on both costs a read, not a render.
3. **The pause is outside the freeze.** `ThreadList` holds `usePaged` and wraps only its FlashList in `Freeze`, so `active` false reaches the list even though nothing under the freeze renders. A paused list doesn't ask its next page (`more()` waits), so an `onEndReached` from a hidden list does nothing. A frozen list's ref is detached, so list motion's `prepare` passes over it. Its scroll position is the native view's, kept while frozen.
4. **Pause only the event-driven reads.** `refresh()` (a pull, a Retry), a stale-cursor retry and an act's own patches and holds run as before while paused. An Undo while another pill is shown is heard as a change and asked once on return (tested: Archive, its confirming read, switch pill, Undo, switch back).
5. **Focus pauses passive reads only.** A watch's first ask, `refresh()` and `again` run whatever the focus; only event-driven re-asks wait. The long-press preview renders inside its list's screen, which is in front. A notification's Inbox (`mailAccount.opens`) is read by the Inbox itself, outside any freeze.
6. **`SwipeRow` keeps its key.** Removing it would need its callbacks bound to the original thread across recycling. It isn't done without a profile showing the remount matters.
7. **The menu shares catalog data, never entries.** Expo Router's `Link.Menu` takes its children before the menu opens (no open hook), so the submenus stay built at render. What every row shares (categories sorted, an account's folders) is cached by catalog. Entries, their checks and their callbacks stay the row's, and a row builds them only when it renders, which its `memo` now makes rare.
8. **Narrow what the header and rows read.** `useBoot()` no longer changes with counts (`useCounts` apart, from the same reconciled snapshot, so a late bootstrap can't overwrite a newer counts event), and the boot value keeps its identity when a publish brings the same settings. `HeaderActions` and `TitleOf` are memoized, the Inbox's `compose` and `lead` props are memoized, and `barTitled` caches its options by title and palette.
9. **Keep the list's array too.** When a re-ask brings the same rows in the same order (after holds and patches), the list's `items` array is the one shown before, so FlashList isn't handed new data. Rows are compared deeply (`categoryIds` arrays included).
10. **The Mailboxes menu's reads wait for the menu.** Its counts, follow-ups and follow-ups' threads are asked once at mount, so the menu opens with them, and then re-asked on events only while it's open (paused while closed). The menu's work moves into its own component, so the Inbox doesn't render on counts.
11. **The reader keeps its refresh.** `threads.get` carries read and star state, so it's still asked on a change. Instead, a body already hydrated (same message, same body version) isn't fetched again (the RPC client's hydration, phone and desktop alike).
12. **Measure under a download.** The before and after go on the simulator with an engine busy downloading (the sample mailbox's own first download, or a throttled stand-in), timing tap to rows shown and the longest JS stall. Plan 376's 32 ms threshold applies to what's left.

## What was built

- **`@terno/client`:** `pagedThreads` and `watchRpc` take `pause()`/`resume()`. Paused, a change that concerns them is noted, a paused list asks no next page, and `refresh()`, a stale-cursor retry and an act's holds and confirming read run as before; any ask answers the changes before it, so resuming after one asks nothing more. A list keeps each row object whose content is the same (`alike`, deep, bytes included), keeps its `items` array when the rows and their order are the same, makes a patched row once per row, and pushes nothing when nothing changed. A watch doesn't push an answer alike the last one (a failure's end still is).
- **Phone hooks:** `useShown` (moved to `lib/`) is the one rule for "this screen is in front and the app active", and works outside a screen. `useRpc` pauses its watch while not shown, or while `active` is false, without an extra render at mount. `usePaged` takes `active`.
- **The Inbox:** `ThreadList` holds `usePaged` and wraps only its FlashList in `Freeze`, so a pill not chosen is paused and frozen (Codex's point 3). `PillList`, `TitleOf` and `HeaderActions` are memoized, the bar's `compose` and `lead` memoized, and `barTitled` caches its options by color and title. The Mailboxes menu's reads (`counts.get`, `followups.list`, `followups.threads`, the counts) live in `InboxMenu`, asked once at mount and re-asked only while it's open.
- **Counts apart:** `useBoot()` is the boot without its counts (`Boot`), `useCounts()` the counts, from the same reconciled snapshot. `steady()` keeps each half's object when a publish says the same.
- **Download changes gathered:** the engine marks a first download's or a backfill's `changed` as `background` (a flush that also holds anything else isn't). `host/batch-changes.ts` wraps the screens' end of the phone's transport: the first background `changed` comes at once, the ones within 250 ms after it come as one (the union of conversations, none named meaning every one, `views` if any), and any other change (an act, live mail, a sync from elsewhere) at once with what was gathered. Everything else passes untouched and in order. The desktop ignored the flag until plan 547, which marks a download's bodies too and gathers for the desktop as well (`@terno/client/batch-changes`).
- **Smaller:** Search asks once the words hold still for 150 ms (`useSettled`, empty at once). The reader's drafts follow `drafts` and its own conversation's changes, not every change. Inline pictures yield with the phone's task queue (`nextTask`). Row menus share the categories sorted once per catalog. The RPC client keeps bodies it has read by capture and field for the connection (2M characters, newest last), so reading a conversation again fetches only new bodies, on the desktop too.
- `counts` still comes from the engine when nothing changed. Its consumers don't re-render for it (`steady`, the watch's skip), so it wasn't worth an engine change.

## Measured

On the simulator (iPhone 17 Pro Max, Release build, sample mailbox), with probes removed before committing:

- Pill tap to the chosen list drawn: Newsletters 14 ms (first show, its first read included), Promotions 13 ms, back to the kept Inbox 2 ms with no re-measure and no read. The hidden lists didn't render while frozen, and the Inbox kept its scroll position across the round trip.
- A first download couldn't be reproduced on the simulator. A local ImapKit server (fictional mail, TLS with its bundled localhost certificate trusted in the simulator, implicit TLS on 993 and STARTTLS on a high port) accepted the phone's connection, but the phone never read its greeting, on either port. That may be the simulator's loopback rather than the app (real servers work), and it's left as an open question below. The download's effect is covered instead by what it no longer does: per `changed` during a download, hidden pills, the closed menu, blurred screens and the other tabs ask nothing, rows and arrays keep their identity, counts re-render only count readers, and the events themselves come at most every 250 ms.

## Open

- **The phone and a local IMAP server:** the connection opens and the greeting is never read (`Failed to receive greeting from server in required time`), over STARTTLS and implicit TLS alike, on the simulator. Worth checking against a real STARTTLS server (port 143) on a device before anyone relies on it.

## Codex code review

Run over the four commits (`0eb2b26d4..0389e1f87`). Nine findings, each fixed with a test that fails without the fix (the last is a test made stricter):

1. **P1, a global change lost in the gathering.** No conversation named means every one; merged with a named change it became the named ones only, so a reader could stay stale. The merge keeps "every one" whichever came first (`batch-changes.test.ts`, both orders, read through `threadsChanged`).
2. **P2, the end reached during a refresh.** `more()` was dropped while an ask from the top ran, and with the same rows the kept array gave FlashList no reason to ask again, so older mail stayed out of reach. A page asked then, or overtaken by an ask from the top, is asked once that ask is answered (`paged.test.ts`).
3. **P2, the user's own acts waited for the window.** A star from the reader during a download changed the menu up to 250 ms late. The engine now marks download slices `background` (`core.ts`, the `!live` ingestion), and only those are gathered (`backend.test.ts`: download slices say it, live mail and acts don't, nor a flush they share; `batch-changes.test.ts`: an act's change comes at once with what was held).
4. **P2, the last search's rows acted on.** For the 150 ms before new words are asked, the old results could be opened or swiped. `ThreadList` takes `inert`, and Search passes it while the words typed aren't the ones asked (`thread-list.test.tsx`).
5. **P2, a hidden list's reads.** A list made out of sight wasn't paused until its first answer reached React, and an ask a change queued behind a running one ran even after the list was hidden. `pagedThreads` takes `paused` at creation (`usePaged` passes its sight), and a change's queued ask waits while paused, while a pull's or an act's still runs (`paged.test.ts`, `reads-out-of-sight.test.tsx`).
6. **P2, the return to the front missed.** `useShown` read the app's state at render and subscribed later; a change between the two kept the screen paused. It reads the state with `useSyncExternalStore`, which checks again as it subscribes (`use-shown.test.tsx`).
7. **P3, bodies after the connection ended.** The RPC client's body cache was cleared only by the next insertion. It's cleared as the transport detaches (close or reattach), and bounded by count as well as size, keys counted (`rpc.test.ts`). The web tab handed to another keeps its client, bounded, since the web build is low priority.
8. **P3, the countdown behind other screens.** The offline line ticked every second behind a pushed conversation and in a frozen pill. Its timer runs only while its screen is in front and its list is the one shown, which `ThreadList` tells from outside the freeze (`list-sight.ts`, `connection-line.test.tsx`, `thread-list.test.tsx`).
9. **P3, the thaw test.** It now holds the answer after the thaw, checks the old rows are shown meanwhile, then lets it go and checks the new ones.

