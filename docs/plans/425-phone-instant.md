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
- The desktop (the engine change applies there too, harmlessly: the desktop's renderer already batches).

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
