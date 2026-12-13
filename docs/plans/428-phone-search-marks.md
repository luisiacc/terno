# Plan 428: the phone's search shows why each result is there

## The request

> on the search, we are not highlighting the part that the searxh matched in the emails, lets do that

## What exists

- **The desktop** (plan 158) marks a search's words on its result rows: the sender's name (`match.from`), the subject (`match.subject`) and the preview (`match.body`). The preview is cut so the first match stands near its start (`matchFocus`). A row whose own words don't show why it's there (the word is only in a message's text) gets the sentence it matched in instead of its preview: `threads.excerpts`, asked for the rows on screen, a few at a time, once per row (`apps/web/src/state/excerpts.ts`). The marks come from `@terno/core`'s `search/match.ts` (`rowMatchOf`, `matchParts`, `rowExplains`, `matchFocus`), which read a query the way the engines do (folding, phrases, the word being typed as a prefix). The desktop also marks the words in the opened conversation (`reader-marks.ts`).
- **The phone** (plan 380's Search tab) lists `threads.search`'s rows through `ThreadList`, with plain rows: nothing is marked, and a row matched only in a message's text shows its usual preview, which doesn't say why it's there.

## Design

1. **One excerpt asker for both apps.** The desktop's asking rules move into `@terno/client` as `searchExcerpts(rpc, query, match, push)`, with `want(rows)` and `stop()`. It waits 120 ms after the rows on screen change, asks at most 10 rows at a time and one ask at a time, asks each row once, and skips rows in Spam or Trash and rows that already explain themselves. A failure loses nothing: the row keeps its own line. The desktop's `state/excerpts.ts` keeps its exported API (`useExcerpts`, `wantExcerpts`) as a thin store over it.
2. **The rows know which search they answer.** `pagedShown` says which question the rows shown came from (`of`, its key), so a list keeping the last search's rows while the new words are asked (plan 425's inert rows) marks them with their own words, not the new ones.
3. **`ThreadList` marks any search's rows.** With a search source it derives the match from the shown rows' question (`rowMatchOf`, once per question). It asks excerpts for the rows FlashList reports viewable (`onViewableItemsChanged`), through a `useExcerpts` hook that holds the shared asker for the question and the client. It passes each row its `match` and `excerpt`. Rows are memoized, so an excerpt arriving re-renders only its row.
4. **The row draws the marks.** `ThreadRowView` takes `match` and `excerpt`. It marks the sender's name, the subject and the preview with a `Marked` text: nested `Text` spans in the palette's new `mark` fill (the star's warm tint, opaque per mode) with the ink's colour and a semibold weight, so the mark isn't told by colour alone (the desktop's rule). The preview is the excerpt when there is one, else the snippet cut by `matchFocus` so the first match shows within the lines shown (one line: 16 characters in; two: 50). With previews off (plan 423's None), a row that has an excerpt still shows it on one line: it's the only thing that says why the row is in the results. VoiceOver reads the line shown.
5. **Palette:** `mark`, light `#ecd8ce` (the star at 25 % on white; ink 13:1) and dark `#4e4024` (the star at 25 % on the page; ink 8.5:1), held by a unit test.

## Tests

- `packages/client/src/excerpts.test.ts`: the asking rules (settle, batches of 10, one ask at a time, once per row, Spam/Trash and explained rows skipped, a new question drops the last one's, a failure keeps the rows' lines, `stop`).
- `apps/web/e2e/search.spec.ts`: the desktop's excerpt flow, unchanged, on the shared asker.
- `client-scope.test.ts`: `pagedShown`'s `of`, including kept rows.
- `thread-row.test.tsx`: marks on sender, subject and preview; the excerpt replacing the preview; the focus cut; previews off with and without an excerpt; no marks without a match.
- `thread-list.test.tsx`: a search's rows get their own question's marks (kept rows too) and ask excerpts for the viewable rows; a mailbox's rows get none and ask nothing.
- A palette test: ink on `mark` at least 4.5:1 in both modes.

## Perf

`rowMatchOf` runs once per question; `matchParts` runs on three short strings per row render, and rows render rarely (plan 425's memo). Excerpts are asked only for rows on screen, at most 10 per ask, each once. A mailbox list does none of this.

## Out of scope

- Marks in the opened conversation, with next and previous (the desktop's `reader-marks`, inside the mail frame). That's a separate step; it needs the phone's frame to take marks.
- What matters, People and the person card: they aren't search results.

## Revisions after the Codex review

Eleven points. What each became:

1. **An excerpt may come from a message that doesn't satisfy the whole query** (a newer reply with one of the words). That's the backend's `threads.excerpts`, shared with the desktop since plan 158; this plan doesn't change it. On the phone, as on the desktop, marks are the query's words where the row shows them.
2. **What explains a row is what the row shows.** The asker takes each app's own fields (`shown`): the phone's sender is the name, or the address when there's none. With previews off, a row whose snippet holds a match shows that snippet as its one line, so it asks nothing.
3. **One question, one session.** Marks and excerpts follow the question the rows shown answer (`of`, the full source key, accounts included), never the words being typed. Kept rows keep their own excerpts. Nothing new is asked while the rows are inert or stale.
4. **A batch's next ask keeps the window.** When an ask ends and the rows on screen changed meanwhile, the next ask waits for their settle window instead of starting at once (desktop too). An old question's ask still in flight is aborted by the backend (latest wins per client) and its answer dropped.
5. **FlashList's viewability from the first mount.** The callback and config are stable and always passed (`minimumViewTime` 0, no `waitForInteraction`). The visible range is kept in a ref (indices), and the rows in it are wanted again when the rows or the question change, since replacing rows at the same indices fires no callback.
6. **An excerpt can outlive a change to its thread.** Accepted: each new question starts over, and a thread whose matching body changes under an open search is rare. Not built.
7. **Renders.** The visible range never enters React state. One `RowMatch` per question. An excerpt's arrival re-renders the list's cells once and only the rows whose excerpt changed. A test counts row renders with a memoized row stub.
8. **One line for the eye and VoiceOver.** `threadRowText` resolves the row's preview (excerpt, focused snippet or none) and builds the label from it. The mark keeps its tint on an unread subject, which is already semibold.
9. **The focus cut applies to excerpts too**, with conservative leads (one line: 12 characters; two lines: 40). It can't guarantee a mark shows at every width and text size; it makes it likely.
10. **Greek final sigma folds differently** in the query's needles and the display's offsets. This is in `@terno/core`'s matcher, shared with the desktop. Out of scope; noted for the matcher's owner.
11. **The scheduler is shared; display policy stays with each app.** The desktop keeps its per-row selector, its virtualized rows and its e2e. The asker takes the app's fields.

## Codex code review

Run on `7689f853a`. Nine findings:

1. **A match past the ellipsis.** A long subject is one line, so its only match could be cut off. A search's subject now starts near its first match (`matchFocus`, 20 characters in); VoiceOver still reads it whole (`thread-row.test.tsx`). Sender names stay as they are: they're short.
2. **A pasted address isn't marked.** `rowMatchOf` ignores address terms. That's the shared matcher, the desktop's too. Not changed here.
3. **Waiting asks outlived the rows.** New words typed, or an empty screen, left the window's timer armed, and a blurred Search tab still asked. The list now hands the asker no rows then (which drops what was waiting), and asks only while its screen is in front (`thread-list.test.tsx`).
4. **An excerpt can repeat the word the preview shows.** The backend picks the first sentence with any of the query's words. Shared with the desktop since plan 158. Not changed here.
5. **Trash and Spam.** A result moved there kept its excerpt. Its row now shows none (`thread-list.test.tsx`).
6. **The mark on an unread subject is the tint alone**, since the subject is already semibold. Kept: it's Apple Mail's own way of marking a search's words. The palette test's second assertion didn't test what it said; it now checks that the tint stands apart from the page.
7. **Mailbox lists tracked their rows on screen.** Only a list that shows search results (`searches`, fixed at mount: Search) does now.
8. **Tests that couldn't catch a break.** The live row is now tested through to its view and its VoiceOver label, and the list test reports a part of the screen at a nonzero index.
9. **One ask at a time** is now tested with the second window ending while the first ask runs.
