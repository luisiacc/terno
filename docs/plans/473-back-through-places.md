# 473 · Back goes through places, not only out of a conversation

Status: **built 2026-12-15** (the owner's go-ahead: "yes run it now"), replacing plan 24's page history.

## Request (verbatim)

> ok do those 3 things

(The third of three, from a check of the app against Rauch's "7 principles of rich web applications", principle 5, *don't break history*: "Deeper Back: record folder switches and give Split layout history.")

## What exists

- `lib/page-history.ts` (plan 24, then plan 107's renames over ~20 review rounds) mirrors List's *page* into the browser's history. Its invariant: **the list is the base entry and at most one Terno entry sits above it** (a conversation or a new message). Leaving a page goes `history.back()` over that entry; j/k replace it (debounced, Safari's 100-calls limit). Forward reopens an entry only over the list it was written for.
- Back (⌘[, the menu, the mouse's side buttons, the browser's) therefore means one thing: **close List's page**. In Split, `goBack()` returns at once: Split has no pages.
- Switching places (Inbox → a folder → a category → What matters → People …) goes through `navigate()` (44 callers) and is never written to history. So Back never returns to the place you were before, in either layout.
- Each list already remembers its cursor and scroll (`state/list.ts`, up to 24 lists), so coming back to a place can land exactly where you were; searches remember nothing.
- No trackpad swipe on desktop. Electron documents only the `swipe` event (macOS, three-finger, when the system setting allows it); two-finger page swipes would mean reading raw horizontal wheel deltas in the renderer, which isn't a documented gesture and fights horizontally scrolling mail.

## Proposed design (to confirm)

Replace "list + one page" with **a stack of places**: each entry is a *place* (what `navigate()` takes: view, account, category, folder, tab, What matters, People, Put away… plus the person on People's page) and, in List, the page over it.

- `navigate()` to a new place **pushes** an entry; going to the place you're in changes nothing (plan 158's "already there").
- List's pages keep today's behaviour above their place: opening a conversation pushes, j/k replace, closing goes back over it.
- **Back / Forward** restore the place (through `navigate`), then its page; the list lands on its remembered cursor and scroll. In Split, Back is "the previous place", with the open conversation that place remembers.
- Plan 107's renames carry over: entries hold list keys, translated as they come back, as today's do.
- A place that no longer exists (a deleted folder or category, a removed account) is skipped to the one below it.
- The web keeps one tab's history; the desktop's renderer history is the same mechanism (⌘[ / ⌘] / side buttons / menu already call it).
- Desktop: the documented `swipe` event (three-finger, when macOS allows it) goes back and forward. Two-finger swipes are left out.

This is a refactor of `page-history.ts` (its central invariant changes) and of `page.ts`'s wiring, with `navigate()` gaining a history write. Everything else (lists, reader, renames) stays.

## Questions for the owner

1. Which switches are a Back step: every sidebar place (Inbox, folders, categories, tabs, What matters, People, Put away, Reminders, Follow-ups), or fewer?
2. Is a search a Back step (Back from results returns to the list you searched from), or does search stay outside history as today?
3. In Split, does opening a conversation by click become a Back step too (Gmail's way), or only place switches (Apple Mail has no Back)?
4. Swipe: the documented three-finger `swipe` only, or nothing on desktop?

## Owner's answers (2026-12-15)

1. **Every sidebar place** is a Back step: Inbox, folders, categories, Gmail tabs, What matters, People, Put away, Reminders, Follow-ups.
2. **Search stays outside history**: only Esc leaves a search, as today. A place switch from a search's results is a step from the place it was searched in.
3. **Split: only place switches**, not each opened conversation; Back returns to the previous place with the conversation it had open.
4. **Swipe: Electron's documented three-finger `swipe`**, no two-finger guessing.

## Tests

- `lib/nav-history.test.ts` (43): plan 24's page cases kept (push, j/k debounce, queued opens, fallback, Forward rules, compose, the digest), places (visit vs correction, per-visit positions across two visits to one mailbox, the page-then-place transition, gone and repeated places skipped both ways, a visit queued behind a traversal, renames of a place and under an open page, chained renames, entry validation, the write budget, a refusing browser), boot in both layouts, and one regression test per review finding (rounds 1 and 2). The harness's open and close call back into sync, as lib/page does.
- `lib/page.test.ts`: Back from a focus keeps the conversation (jsdom's own history); the frame's ⌘[ and the menu's echo in both orders; a held search follows a rename; a Forward that loads the page reopens only over its own list.
- `lib/keyboard.test.ts`: the menu's Back and Forward are dropped while typing. `lib/review.test.ts`: the countdown's switch is no Back step. `apps/desktop/src/swipe.test.ts`: the directions.
- e2e `back-through-places.spec.ts`, Split and List: Inbox → Sent → a category, Back, Back lands on the Inbox's row (Split: its conversation open), Forward twice, nothing past the top; a conversation in a category takes two Backs in List, one in Split; ⌘[ on results (focus on the rows) stays, a place from them is a step from the Inbox; Back past a reload opens on that step's place; the browser's Back and Forward.
- Run: the unit files of every module touched (353 tests); typecheck (web, worker, desktop), lint; e2e `back-through-places`, `list-layout`, `empty-list`, `composer`, `compose` (List/Split), `today` (the digest page in List), `account-focus`, `account-folders`, `first-screen`, `people`, `people-view`, `spaces`, `review-row-actions`, `categorize`, `sidebar-panels`, `search`, `followups`, `put-away`, `reminders`, `notifications`: 194 passed; `composer.spec.ts:850` failed once in that crowded run and passed 3 of 3 alone (flaky under load). `inbox-scan.spec.ts:337` (Review's search help rows) fails the same way without this change. Perf: holding j, List 1,500 deep (its one history write per 300 ms), switching design, the unread filter: pass.
- No UI rating: nothing on screen looks different.

## Out of scope

Deep links to a conversation from outside (ids are local; plan 24 decided against).
