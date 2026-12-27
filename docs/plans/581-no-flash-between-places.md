# 581: Going somewhere never flashes

## The request (owner, 2026-12-27)

> also when clicking on views, there is usually a flash when showing stuff [a screenshot: List on a category, arrows at the sidebar's Inbox and two categories], i don't like that, it feels sluggish too, lets make a round of massive performance improvements here for navigations and actions.

## What exists, measured

A production build, 1400 × 900, a real mouse (120 ms on the row, an 80 ms press), motion on; ms after the click, every frame recorded.

| | rows on screen again | frames with an empty list |
| --- | --- | --- |
| a sidebar place, List | 17–43 (What matters 28–53, back from it 25–53) | 1–2 |
| a sidebar place, Split | 21–51 | 1–2, and the reader empties with it |
| the same, the backend answering 30 ms late (a mailbox syncing) | 54–70 | 3–4 |
| an Inbox pill | 9–15; 53–60 late | 1; 3–4 late |
| Unread / All | 12; 51–60 late | 0 (the rows stay until the answer) |

**The flash is `reloadList`.** Another mailbox's rows go the moment the place changes (they must: Starred never shows the Inbox's rows under its title), and only then is the backend asked. The empty pane in between is painted. In Split the open conversation goes too, and is read only after its list has come.

Actions, by key: j, star, read, archive, delete, New message and Esc change the screen on the first frame (they're optimistic). Reply 24–33 ms, the palette 23–39, Settings 17–29. **Undo** puts the rows and the selection back at 29–36 ms, but in Split the restored conversation may be read only then: its body goes blank and comes back 16 ms later (50 ms when the backend is late).

## Design

The answer is asked before the click, and place, rows and conversation change in one frame.

1. **Where a click would go is computed, not guessed.** `navigate`'s reducer becomes a pure `arrivingAt(to)` over the state, and `projected(state, patch)` gives the state a write would leave (the same rules `setApp` applies). `choosePill`, `setListFilter`, `switchSpace` and Back's `restorePlace` get their patch the same way: one function that says where, used by the preview and by the write.
2. **A list's first page can be read for a state that isn't on screen.** In `state/list.ts`, `listKey`, `currentScope`, `keptIds`, `fetchPage` and `withTop` take the state (the app's by default). `readArrival(state)` reads what `reloadList` would on arriving there (the page as deep as the mailbox was left, its top, Today's rows, Put away's placements, all unpublished) and returns an `Arrival`. `reloadList` splits in two: the asking, and `show`, which publishes an answer. `arriveWith(arrival, go)` runs `go` and, if the list it leads to is the arrival's, shows it in the same task: one commit, nothing blank, no loading state. Otherwise the list loads as today.
3. **`lib/going.ts` holds one arrival at most.** The pointer resting on a place 100 ms (`INTENT_MS`, as `lib/warm.ts`) or pressing it asks; leaving lets go of it. In Split the conversation the list would open is read with it (`loadThread`: this Mac's store only, nothing marked read, no picture fetched, as warming does today). Nothing is asked under a drag, in a hidden window, or for the place you're on.
4. **It's never older than what the screen would show.** The user's own edits (`edits`), a reconnection, and a change to accounts, categories, folders, spaces, settings or the Inbox's shape make it unusable. News from the backend (any event but progress, icons and streams) marks it: it's shown, and the list refreshes right after, exactly as the list on screen does for the same news.
5. **With no answer in hand, the place waits for it, briefly.** `go(patch, act)` is what gestures call (the sidebar, `g i` and its like, the palette's Go to, pills, spaces, accounts, ⌘[ and ⌘]): it asks, and runs `act` when the answer is here, **at most 80 ms** later. Until then the old place stays whole. Any key or press meanwhile goes at once, before it's handled, so `g i` then `e` never archives in the list being left; another `go` replaces it; the app going elsewhere by itself drops it. Past the cap it's today's empty pane, then the skeleton. `navigate()` itself stays synchronous: code that reads the state after it (notifications, corrections, Review) is unchanged.
   - Unread / All don't wait: their rows already stay. They're only asked for ahead.
   - Back and Forward wait inside the traversal, before it's handled, as if the browser's `popstate` had come later: the history's own queue already covers that time.
   - Off until boot turns it on, so unit tests that press keys stay synchronous.
6. **The chosen row in the sidebar is chosen at once**: its fill no longer fades in (hover still does).
7. **Undo in Split** reads the conversation it will put back beside the list's reload, not after, and waits for both.

## Bounds

One arrival, dropped on leaving. One read per aim (≤ 500 rows, and one conversation in Split): no timer and no polling while the pointer is still. No cache of past lists: with the answer asked under the pointer, or in a frame or two, it would add staleness for nothing.

## Tests

- Unit: `going.test.ts` (asked on rest and press, not on a sweep; let go; one at a time; an edit, a reconnection and a category change make it unusable; news shows it and refreshes; the wait's end by answer, cap, key, press, another `go`, the app moving), `list` tests for `arriveWith` (one commit, never blank, the place's depth, scroll and selection, a wrong key ignored).
- e2e: no frame with an empty list between places in List and Split; `g i` then `e` at once; Back.
- Perf: `places.perf.spec.ts`, a gate: sidebar places and pills, in both layouts, on time and 30 ms late: no empty frame, and a time budget.

## Out of scope

- Reply (24–33 ms): it waits for what protects a draft already there, and its cost is the editor's own.
- People's and Settings' own loading, search as you type (it keeps its rows), the phone.

## Revisions after the Codex review

The critique's twelve points, and what each changed. Where this differs from the design above, this holds.

1. **What matters asked for from elsewhere takes nothing of the feed on screen**: no held rows, no earlier rows, no history depth. Only a refresh of the same list holds rows.
2. **News naming a row of the answer drops it** (it was: shown, then refreshed). A row gone meanwhile would be opened, and the next key would hit it. A wait that loses its answer asks again within its 80 ms. News of other mail keeps it, and the list is read again right after it lands. (Dropping it for any news, as first built, blanked Split when the backend was slow: opening a mail marks it read, and that news reached the next place's answer.) What matters, Reminders and their like let go at any news but progress, icons and streams.
3. **Resting and pressing ask only for plain mailboxes** (`threads.list`, and the pins on an Inbox's top). Reading What matters may queue AI judgments, and reading reminders ends and announces them, so those, Follow-ups, Put away, Review and an Inbox with due reminders are asked only by the click itself, which then waits.
4. and 5. **Back and Forward wait before the traversal starts** (how they land then: finding 1 of the code review, below), not inside it. The history keeps the entries it wrote (their place, by position), so `⌘[` knows where it leads, asks, and only then calls `history.back()`. Until then nothing has moved, and a key or another visit acts as on any wait. The answer lands when the `popstate` comes. A traversal the browser starts itself (the web's own buttons) is as it was.
5. (also) **A command settles the wait too**, not only a key: the desktop's menu runs commands with no key event.
6. **A press on another place replaces the wait** (its click does); any other press settles it first.
7. **How a list opens is part of what's asked**: a visit's own position for Back, "nothing open" for a pill in Split. An answer is used only if it holds the rows that position needs.
8. **Unread / All isn't asked ahead**: its rows never go, a speculative search would cancel the one on screen, and the rows it keeps depend on the selection.
9. **The arrival is put in place before the write and taken once** by the reload the write causes, which then clears nothing and asks nothing.
10. **The destination is checked again when the wait ends**: a category, account or folder gone meanwhile is not gone to.
11. **Undo keeps the conversation through the news of its own change** (`keepOpening`), and waits for it at most 80 ms.
12. **One request's rows at most (500)** are asked ahead; a place left deeper than that loads as today.

## After the Codex code review

Ten findings, all fixed, each with a test that fails without the fix (the gate itself for the last).

1. **⌘[ then `e` could archive the mail being left**: a key ended the wait, but the browser's `popstate` came some ms after it. `NavHistory.step` now takes the app there at once and the browser follows; its `popstate` is ours to swallow. Quick Backs in a row each count. An entry the history can't name (from before a reload, a page's) goes the browser's way, as before. (This replaces what revision 4 says of landing on `popstate`.)
2. **What matters' keys acted on the feed of the space just left** until its own came (older than this plan): no row is the keys' until the list on screen is the one you're in.
3. **News that names no mail** (`changed` with no ids: a sender taken out of Newsletters elsewhere) lets go of the answer, since it may be about any row.
4. **Paging stayed off** in a list landed on while the last one's next page was on its way.
5. **Back to a Review** folded its rows around the last visit's open row, not that visit's own.
6. **An answer that couldn't be used was still refreshed**, and that refresh beat the load that goes back to a deep place: only one that was shown is.
7. **From one unread list to another**, the read row left behind counted as an edit and aged the new list's answer.
8. **Another place pressed and held** let the first one land meanwhile, a Back step nobody made: the press ends the first one's wait. The space squares are places too now.
9. **The browser's own Back or Forward over a wait** ends it.
10. **The gate passed if a shortcut did nothing**: it says where each gesture must land, and that other rows came.

A re-check of the fixes found six more. Fixed, with tests: D (Done) on the feed of a space just left, as its other keys; a visit still waiting that outlived the browser's Back between an account and its focus (one list); a renamed folder's entry stepped to kept its old name for a reload to read; the sidebar's To sort pressed over a wait let the first place land. Left as they are: a key within the few ms before the browser's `popstate` when **Forward reopens a conversation's page** in List (as before this plan: only places are stepped to), and a `popstate` more than half a second late after two quick Backs.

The end-to-end run found one more: More's folder you're in, shown alone, hid under the pointer when a sidebar click left it (`useHeldSlots` took the click to have gone nowhere). It holds through the wait, and lets go if the pointer has left by then.

Tests that acted right after a click relied on the rows blanking to know they had arrived: `navTo` and the others now wait for the place itself. Text that comes with no key (dictation) ends a wait too.

## Result

Same machine and build as "What exists"; ms from the click or the key to the frame with the new place.

| | before | after |
| --- | --- | --- |
| frames with an empty list, any sidebar place or pill | 1–2, and 3–4 with the backend 30 ms late | **0** |
| a click on a sidebar place, List | 17–43; 54–70 late | 15 median; 14 late (pills too) |
| the same, Split (its mail with it) | 21–51; not measured apart late | 18 median; 15–18 late |
| `g i`, ⌘[ and their like | not measured apart | 26–31; 63–64 late |

A key has no pointer to say where it's going, so it waits for its answer; the old place stays whole meanwhile. `e2e/places.perf.spec.ts` holds all this, and fails on the build from before.
