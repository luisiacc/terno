# 473 · Back goes through places, not only out of a conversation

Status: **owner answered 2026-12-15** (the refactor of plan 24's history is approved through the answers below).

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

`page-history.test.ts` grows the stack: push per place, Back/Forward across places and pages, replace on j/k still debounced, renames across several entries, a gone place skipped, Safari's call budget. e2e: Inbox → folder → conversation → Back → Back lands on the Inbox at its scroll and cursor, in both layouts; the browser's Back on the web.

## Revisions after the Codex review (critique of the plan, 12 points; all to be taken)

The refactor is larger than "extend page-history": Codex recommends, and I agree, **replacing `createPageHistory` with one navigation machine** (its injected history, timers, rename log and test harness kept), with:

1. **Versioned entries**: place, optional page (a conversation, a new message, What matters' digest as its own kind rather than id 0), mailbox, document, position in the stack, so traversal knows its direction.
2. **A canonical `Place`**, apart from `navigate()` (which takes partial destinations) and `listKey()` (which carries filters, queries and preview ids): view, account, category, review category, folder, Gmail tab, Reminders, Follow-ups, Put away, What matters, People (+ its person, kept in the visit, never in a URL), solo account and space. Restoring writes explicit values, nulls included.
3. **Spaces and account focus** commit one destination per switch (`switchSpace`, `focusAccount` write several times today), restored together through the existing validity rules.
4. **People and Review** navigate outside `navigate()` (`selectPerson`, review switches, `leaveReview`, `returnFromPeople`): their returns don't push; a person selection updates the visit, never pushes.
5. **An explicit cause on every place change**: a user's visit pushes; history replay, boot, renames, automatic corrections (an account removed, a folder gone, tabs combined, a category deleted, a space reconciled, a feature turned off) and action advances update the current entry or nothing. Notification jumps are classified.
6. **Search and previews**: the last committed place is kept before a search rewrites state (typing can clear Review, Put away, People or What matters); a sidebar switch from results pushes from that origin; a traversal never dismisses an active search; preview ids are never stored.
7. **Per-visit position**: the 24-list memory is per mailbox and evicts, so Inbox A → Sent → Inbox B → Back → Back would land on B. Each entry keeps its own cursor and scroll, updated without a push.
8. **A transition table for List's pages**: Inbox → Folder → conversation → Sent leaves Inbox → Folder → Sent (the page closes, its pop is awaited, then Sent is pushed); ordered intents and expected-entry matching replace today's single queued snapshot; the 500 ms fallback and the 300 ms j/k replace stay.
9. **What matters**: the digest and a newsletter opened from it keep their own Back (`backToDigest`), checked before place navigation.
10. **Renames, then validity**: plan 107's log translates an entry's folder and list together (remembered positions too); an entry whose place no longer exists is skipped in the direction of travel, bounded at either end, never into another document.
11. **Boot and budget**: the first place is seeded with `replaceState` before the first list load; mailbox scoping and typed-link rejection stay; one shared budget for every history write (Safari/WebKit limits, 100 per 10–30 s by version), a `SecurityError` caught without breaking navigation.
12. **Swipe** through the existing `terno:command` bridge (`win.on("swipe")`, horizontal only, macOS), with packaged smoke coverage. e2e expectations: List needs two Backs from a conversation in a folder to the Inbox, Split one; browser Forward, mailbox isolation, search origin, stale traversal, the write budget.

Size: a series in its own right (the machine and its tests, a place model, causes at ~50 call sites, per-visit position, What matters, swipe), with its own Codex review rounds. **Built separately, on the owner's go-ahead.**

## Out of scope

Deep links to a conversation from outside (ids are local; plan 24 decided against).
