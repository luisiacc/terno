# Plan 430: the phone's People rows hold still

## Request

> also, when scrolling on the "People" list, a weird thing happens, the subtitle of each item line just changes whenver i scroll, it looks very upsetting, lets fix that

## What exists

- People on the phone (plan 397 §5) uses `peopleListStore` (`packages/client/src/people-list.ts`). "Last email" for a row with nothing open is asked for the rows on screen (`askLastEmails`, `people.lastEmails`), as the desktop does (plan 281, after round 7).
- A quiet row's second line was its **address until the date came, then "Last email Dec 3"**. Each row that scrolled in swapped lines a moment later.
- On every `changed` event (mail syncing: many a second), the store **emptied every date**. All rows went back to their address. Nothing asked again until the next scroll, which brought the dates back. During a sync, every scroll flipped every row.
- The desktop's row (`people-list.tsx`) keeps the address under the name and puts "Last email Oct 12" at the end of the first line. On a mail change it keeps what's shown until each row's new answer comes.

## Design

1. **The row is the desktop's.** The address stays under the name whatever arrives. "Last email …" takes the first line's end, where an open row shows how long it has waited. VoiceOver reads the name, the address, then the date. The row moves from the route file to `ui/person-list-row.tsx`, beside the other rows, so it can be tested.
2. **Dates stay through a mail change.** `changed` marks them stale and asks the drawn rows again. A row's date changes only when its answer differs. An answer that comes back the same doesn't redraw.
3. **One ask at a time, for what's drawn now.** The store keeps the latest rows asked for. When an ask answers, the next one asks what's on screen then, so a fast scroll never queues asks. A change while an ask is out leaves its rows stale, and they're asked once more. A failure isn't retried by itself; the next scroll or change asks again. Nothing is asked while People isn't shown.
4. **A screen ahead.** The rows on screen are asked first, then a screen's worth below, then one above (`lastEmailsWanted`, within `PEOPLE_LAST_MAX`). Most dates are already there when a row scrolls in.
5. Another scope's dates still go with its rows, and an answer from before the switch is dropped.

## Tests

- `people-list.test.ts`: one ask at a time for the rows drawn last; only while shown; a change keeps the shown dates (the same map) and asks again; a change while an ask is out asks once more; another scope's answer is dropped; `lastEmailsWanted`'s order and that it skips open rows. (Extended by the review, below.)
- `person-list-row.test.tsx`: the second line is the address before the date comes, after it and with none; the date ends the first line; the label.

## Perf

- A row with no date is asked at once. Dates already shown are asked again at most every 2 s while mail syncs (`LAST_REFRESH_MS`), one ask at a time, for the drawn rows only (at most 60). A burst of changes costs one ask.
- Each answer redraws only if a date moved.

## Out of scope

- The desktop, which already works this way.

## Verified

On the simulator (Release build, demo mailbox): the address stays under each name and "Last email" sits at the line's end. After four fast flings down the list, every row on screen already had its date.

## Codex code review

Seven findings, all fixed:

1. **A still screen whose rows changed under it** (a held person's last item done, the list read again) asked nothing: FlashList reports only indices that come and go. The screen keeps the indices on screen and asks again when the rows change.
2. **A failed ask dropped what was asked meanwhile.** It now asks again if the screen moved, mail changed or the tab came back while it was out. An unchanged failed ask stays idle.
3. **An answer from before a change could rewind a date** (10, then 0, then 20). It now only fills in rows with no date; a shown date waits for its fresh answer.
4. **A scope switch kept the old screen's rows** and asked for them in the new scope. The rows on screen go with the scope; the new rows ask for themselves.
5. **Steady sync kept asking.** Dates already shown are asked again at most every `LAST_REFRESH_MS` (2 s); a row with no date is still asked at once.
6. **The date could squeeze the name or wrap.** It's one line and at most 45 % of the line; the name keeps the rest, and the row's height doesn't change as it comes in.
7. **A locked phone's sync could ask.** People's list now reads and asks only while the screen is in front and the app is active (`useShown`), not on navigation focus alone.

New tests: a failed ask with work waiting; the refresh wait under a burst of changes and a missing row asked at once; no rewind from an answer older than a change; nothing asked while hidden, and the screen asked when shown again; a scope switch through the new scope's dates. The still-screen re-ask (1) lives in the route and is checked on the simulator, not by a unit test (the phone's screens have none).
