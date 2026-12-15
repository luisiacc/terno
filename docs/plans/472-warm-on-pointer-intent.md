# 472 · The row the pointer is on is ready before the click

## Request (verbatim)

> ok do those 3 things

(The second of three, from a check of the app against Rauch's "7 principles of rich web applications", principle 7, *predict behavior*: "Preload on hover, plus the thread that opens after an archive and the on-screen rows in List layout.")

## What exists

Plan 221's `lib/warm.ts` warms conversations ahead of a click: the rows on screen once the list rests 150 ms (Split only), and the keyboard's next ones (`move()`, `extendSelection()`), at most two loads at once, a local read only. Measured there: an uncached open ~55 ms, a cached one ~6 ms.

The gaps:

- **List's list page warms nothing** (plan 24 R12: no conversation work for threads nobody opened). So every click in List opens uncached, even though List's press only moves the cursor and the *click* opens (`pressRow` / `releaseRow`): a press already says which row is opening, ~80–120 ms before it opens.
- **Nothing reads the pointer.** A row the mouse rests on is the likeliest next open, and in Split right after a scroll it isn't warmed until the list has rested 150 ms.

Two items from the first list, after reading the code:

- *On-screen rows in List:* that is exactly what R12 forbids, for resource reasons (a list page is browsed, not read). It stays. Pointer intent is the narrow exception below.
- *The thread that opens after an archive:* first thought covered by the screen in Split; it isn't at the screen's edge (Codex critique #5), so Split now warms it (`warmAfter`). In List an archive from the thread page goes back to the list (plan 24): nothing opens there.

## Design

One new entry in `lib/warm.ts`:

```ts
/** The row the pointer is on (null: it left the rows). Warmed once it rests there INTENT_MS; `now` for a press. One at a time. */
export function warmPointer(id: number | null, now?: boolean): void
```

- **A queue of one, first in line.** The pointer's row goes ahead of the keyboard's next and the screen; a new row replaces it, null drops it if it hasn't started. Same in-flight cap (2), same skips (id 0, the open one, cached, in flight), same visibility gate.
- **Rest, not passage.** `INTENT_MS = 100`: a sweep across rows warms nothing; a rest does, well ahead of the click (a press follows a rest by 100 ms or more). A press (`now`) skips the wait.
- **Its own R12 gate.** The pointer's row warms on List's list page too: the user is aiming at that one row, and its press is already the start of opening it. Anything that covers the list (List's thread page) stops its pointer events (`inert`). While the list scrolls, nothing starts, as with the screen.
- **Only a real pointer move.** `pointermove` from a mouse or pen whose position changed, delegated on the list's scroller (one listener, no prop on the memoized rows, no render). The row is `closest("[data-thread-id]")`. A row moving under a still pointer (a scroll, a list reload) isn't intent, and the browser's synthetic moves after a scroll carry no movement. `pointerleave` from the scroller is `warmPointer(null)`. Touch has no hover and is ignored.
- **The press.** `pressRow` in List calls `warmPointer(id, true)` (Split's press already loads and opens).
- **Idle stays idle.** The only timer is the 100 ms one-shot while the pointer moves among rows.

## Tests

- `warm.test.ts`: a rest of 100 ms warms the row, a sweep (another row or null within 100 ms) warms nothing; a press warms at once; the pointer's row goes before the next and the screen; on List's list page (reader not shown) it warms and the screen and next still don't; nothing starts while scrolling; cached, open and id 0 are skipped.
- `select` / `thread-list-work`: List's press calls `warmPointer(id, true)`; the scroller's listener reports rows only for a moving mouse or pen.
- e2e `list-layout.spec.ts`: the R12 scenario keeps the pointer off the rows; a new scenario, hovering a row on the list page fetches exactly that conversation, and its click then opens with no `threads.get`.

## Perf

Per pointer move: one `closest()` and an id compare; a timer only when the row changes. At most one extra local read per rest. `perf.spec.ts` (holding j, scrolling) is unaffected: neither moves the pointer.

## Revisions after the Codex review

Codex's critique (12 points), all taken:

1. On List's list page `selectedId` is the cursor, not an open conversation: `take()` skips it only while a reader shows, so the cursor's row can be aimed at.
2. `pressRow` is also What matters' click path (press and release back to back): the press warming lives in the list's own `pointerdown`, not in `pressRow`.
3. A press may start a drag: moves with a button held are ignored, and a plain press costs at most one read (accepted). Modifier presses (⌘, ⇧, ⌥, Ctrl) and other buttons warm nothing.
4. A row's own controls (its check, a code's copy, preview toggles, buttons, links) aren't aim: `NOT_AIM` clears it.
5. The successor isn't always on screen (`stepPast` walks the whole loaded list, the way it travelled): `successorOf` is shared with `stepPast`, and Split warms the open conversation's (`warmAfter`), past the screen's edge too. What matters is left out.
6. A covered list keeps its scheduled work: the pointer's row is dropped, not kept, when a page covers the list (rechecked at dequeue, and the timer's firing under it is dropped the same way).
7. A still pointer over moving rows: a scroll, or a screen report without the aimed row, drops the aim.
8. The keyboard's next reported on List's list page were kept and could start after a pointer's read: `warmNext` keeps none there.
9. Electron keeps `visible` while hidden: a window blur drops the aim; pointer events themselves only reach a window on screen.
10. The bound is one aimed row (queued or waiting), inside the shared two in flight; the rest is 100 ms, so a slow sweep warms fewer rows.
11, 12. Scheduler tests for the races (same row, press promotion, order with both slots busy, covered, scroll, rows moving, the list going) and an e2e that names the conversation read.

R12 now reads: no conversation work for threads nobody opened on List's list page, except one targeted local read of the row the pointer rests on or presses.

## Codex code review

Six findings, all fixed with a test that fails without the fix:

1. Extracting `successorOf` read the travel after the move, which forgets it: two archives in a row going up turned down. `stepPast` reads it first again (`page.test.ts`'s travel case).
2. An aim whose wait ended under a covering page, both slots busy, was kept and read once the list showed again: the timer drops it when covered, and the list ends any aim when a page comes up (`warm.test.ts`).
3. A ⇧-click, a right-click or a press on a row's control left an earlier hover's wait running: every press other than List's plain one ends the aim (`thread-list-work.test.tsx`).
4. New mail above the aimed row moves it from under the pointer while it stays on screen: the aim remembers where its row stood and is dropped when it moves (`warm.test.ts`).
5. A made-up pointer event has no type: only a mouse or a pen aims. (`isTrusted` isn't required: nothing in this document dispatches pointer events, mail renders in sandboxed frames, and jsdom's events can't be trusted.)
6. The R12 test passed without the new `warmNext` gate: it now opens the conversation (reader shown, list covered) before the read lands.

## Tests run

- Unit: `warm.test.ts`, `thread-list-work.test.tsx`, `actions.test.ts`, `page.test.ts`, `keyboard.test.ts`, `selection.test.ts` (136).
- e2e (port 5197): `list-layout.spec.ts` "what stays put" (with the new hover scenario), `warm.spec.ts`.
- Perf (`--project=perf`): holding j, scrolling with icons, 2,000 deep, List 1,500 deep and its scrolling: within their gates. The drag gate's paint p95 (12 samples, its max) went over 16.7 ms on a loaded machine (load 5–10) both with this change (17.2, 15.0, 45.6, 17.2 ms) and with the pointer listener switched off (41.0, 14.6, 41.4, 42.6 ms): noise, not this change; its pointermove handler stays at 0.1–0.2 ms.

## Out of scope

Mouse-trajectory prediction (Rauch's other example: a rest is enough at 55 ms), What matters' feed and People rows, warming lists before a sidebar click.
