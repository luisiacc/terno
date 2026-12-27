# 580: In List, an email opens at once

## The request (owner, 2026-12-27)

> on the list view, opening an email feels kind of sluggish, we need it to be instant basically, look for a 10 improvment on openings an email in the list view

## What exists, measured

List's press moves the cursor and its click (the release) opens the page (plan 24, R8: a press may be a drag starting). The row the pointer rests on or presses is read ahead (plan 472), so no time goes on the read. Real mouse, production build, List at 1400 × 900, one-message conversations, a 200-row newsletter for HTML; medians of 6, in ms after the click:

| | page in the DOM | mail's body | page fully drawn (its fade and slide over) |
| --- | --- | --- | --- |
| text | 16–21 | 19–23 | **93–98** |
| HTML | 17–25 | 32–41 | **98–106** |

And the ~85 ms the button is down before that do nothing but move the cursor. So:

1. **~75 ms is the page's own entrance** (`PageLayer`: `fade-in-0 slide-in-from-right-1 duration-base`, clicks only since plan 460). The list is hidden at once, so the page fades in over an empty card. It's the only navigation in the app that animates: Split's never does, j/k don't, Enter's and Back don't.
2. **The page is built after the click** (~15 ms here, more on a loaded Mac), and an HTML mail's frame parses after that: its body comes a frame or two after the page.

## Design

1. **A conversation's page has no entrance.** It's there on the frame it's opened, by a click as by Enter. A new message's page keeps its own.
2. **The page is drawn ahead, unseen.** `lib/warm.ts` already decides which conversation the pointer is about to open (rested on 100 ms, or pressed). Once that one is read, and only on List's list page, `state/drawn-ahead.ts` holds its id (one, or null) and App's `ListPage` renders it inside React's `<Activity mode="hidden">`: built at idle priority, `display: none`, **with no effect run**. The click turns the same tree visible.
   - Everything the reader *does* is in effects: read-on-show and the dwell, body downloads, AI, focus, the find host. None run until it's opened. That is why Activity and not a hidden copy: nothing has to be taught to hold back.
   - One thing isn't an effect: a mail's frame loads what its document names. Drawn ahead, a mail whose remote pictures would load on their own gets **no document** until it's opened (plan 221, the owner's). Under "ask" its document can't reach the web (CSP), and it's the same one the open page shows.
   - `Reader` takes the conversation as `ahead`, as `selectedId` on the list page is only the cursor.
3. **It's a snapshot.** Hidden, it hears of no change, so it's let go of the moment its conversation, the settings, the accounts, a dialog, the layout, the surface or a held send changes, or a page opens. The pointer leaving the list, a window blur, a drag starting and its row going let go of it too; moving between rows or scrolling keeps it until the next is read. The click then draws afresh, as before this plan. It subscribes to nothing while nothing is drawn.
4. **It's bounded.** At most 3 frames and 300,000 characters among what it would draw; past that the page is built on the click.
5. **The mail's frame is ready on the first frame.** `HtmlBody` sets up a document that's already there in the commit that shows it, so its height and text are in the first paint, and it isn't painted or converted to dark a second time.
6. **The covered list is skipped by style and layout** (`content-visibility: hidden` for `visibility: hidden`): the click's style recalculation went from 1,328 elements to 350.
7. **DOM lookups pass it by.** The page is `inert`, marked `data-unopened`, and has a test id of its own; a message looked up by id goes through `lib/open-article.ts`.

## Tests

- Unit: `warm.test.ts` (what's drawn, when it's let go, the bounds), `reader-drawn-ahead.test.tsx` (no call, no focus, the same DOM node once opened; the withheld document; a failure unseen isn't the next conversation's), `sender-icons.test.ts`.
- e2e: `list-layout.spec.ts` (held 700 ms: nothing read, asked or fetched, quoted trackers included; the click shows that very page, read by a dwell of its own; Back, leaving and a drag drop it), `motion.spec.ts` (no entrance but New message's).
- Perf: `list-open.perf.spec.ts`, a gate: conversations and markup never opened before, the mail's own words hit-tested on screen.

## Result

The same gate on `main`'s build and on this one, one after the other; medians of 7, ms from the click to the whole email on screen:

| | before | after | budget |
| --- | --- | --- | --- |
| text, pressed as a hand does (80 ms) | 91 | **8** | 33 |
| HTML, pressed | 109 | **11** | 33 |
| text, tapped (no press to work in) | 89 | **10–23** | 50 |
| HTML, tapped | 90 | **37–42** | 66 |
| HTML, "Always load remote images" | 106 | **19–24** | 66 |

Holding j on the page, scrolling List, Enter and Esc, and dragging rows keep their gates (they failed once each at a load of 36, and passed at 8).

## Out of scope

- Opening on the press itself (it would cover the list under a drag that's starting: plan 24).
- Drawing ahead in Split (an open there is ~6 ms from the cache), for the keyboard's next, or for every row on screen (memory per frame: plan 221).
- What matters' and People's rows.
- Releasing Shift before the button, or j during a press, still opens the pressed row on release (Codex critique #7, review #3): as before this plan.

## Revisions after the Codex review of the plan

Twelve points. The page became a snapshot let go of on any change (1, 5), with a late read refused unless its row is still aimed at (6); the error boundary forgets a failure as its key changes, not an update later (3); lookups skip an unopened page (4); a drag start lets go (7); the icon store keeps no empty snapshot (8); the bounds (9); no second set-up on reveal (10); stronger tests and a gate that fails (11, 12). On 2 (DOMParser fetching pictures): it doesn't in Chromium, and the e2e holds a thread of quoted trackers unseen under both settings.

## Codex code review

- Fixed, with tests: a change to the *selected* row's conversation (its kept detail had no store update) lets go of the page, and a read overtaken by a change isn't drawn; a read landing under Calendar or a dialog draws nothing; the HTML-only mail a reply quotes, a folded mail with files, long plain text and a held send count toward the bounds; an icon nobody subscribed to goes with its bytes; the e2e checks the dwell's own start, and the gate hit-tests inside the frame.
- Fixed, without a test of its own: New message has its own error boundary key.
- Left: a conversation that changed under the pointer opens from its kept detail until its refresh lands, as in Split and as before; a read still out through List → Split → List may draw the row it was for, unseen; the e2e's check that AI starts after the click is met by the summary's read, not by a prepared reply.

## Found on the way, not from this change

Failing on `main` at 311810612 too: `nav-history.test.ts` (13), `people-filter.test.ts` (1), `motion.spec.ts` "Done: the row leaves", `print.spec.ts` "Escape during the frame-to-palette print focus handoff". The typecheck fails on `packages/client/src/calendar/draft.test.ts` (two missing `allDay`).
