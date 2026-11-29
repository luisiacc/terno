# Plan 310: a filing's dot says its category for a moment

## The request

> right now when moving an email to a category that shows on the inbox adds the little dot color of the category, but this is almost not noticeable.
> if its a category that's hidden from inbox then it dissappears and that's enough of a feedback, but when its still on the inbox its not, lets have a very smooth, clean and simple animation when this happens, the dots converts itself into a pill rolling from the left to the right, and outlined pill, not filled, and shows like that for like 4 seconds, then it rolls back to being a dot.

Agreed in the conversation (the owner said "just start doing it"): the pill grows out of the dot without moving anything else, its outline in the category's colour and its name in the row's quiet ink, about 4 s, held while the pointer is on the row, no motion when motion is off or reduced, and not in the wide layout, which already names the category.

## What exists

- Every UI filing goes through `addToCategory` / `moveToCategory` (`apps/web/src/lib/categorize.ts`): rows are patched in the same frame, the backend call follows, and on success `onFiled` listeners hear `Filed` (the snackbar's listener is in `app.tsx`). A failure reloads the list and tells nobody.
- A row's category marks are `CategoryDot`s (`packages/ui/src/components/category-dot.tsx`) built in `ThreadRowView` (`apps/web/src/components/thread-row.tsx`). A three-line row puts at most two in `topMarks`, a `flex-1 basis-0` box that is right-aligned, wraps and clips its overflow, so what doesn't fit drops out of sight; compact rows put them in the marks before the date; wide rows name the first category in a column of their own.
- A drop already flashes the rows, pops the new dot (`dot-pop`) and bumps the category's count (`flashDrop`, `apps/web/src/lib/flash.ts`).
- Row state that must outlive virtualization lives in small stores that a row reads one entry of (reminders, follow-ups' late tags, excerpts), so only the rows concerned render.

## Design

- **When.** A new module, `apps/web/src/lib/filed-pill.ts`, listens to `onFiled` (installed from `app.tsx` beside the snackbar's listener). A move pills every thread it moved (other dots may have gone even where this one was already there); an add pills only the threads it newly added. It's on success only, so a refused filing never says it happened. Where the rows left the list (a category hidden from the Inbox, another category's view) or the list is the category's own (whose rows show no dot for it), nothing renders: the store doesn't need to know.
- **State.** `useFiledPills`: thread id to `{ categoryId, phase, key }`, with phase `opening`, `open` or `closing`. A row reads its own entry (one Map read: only the rows concerned render). A newer filing of the same thread replaces the entry; the older timers find a different key and do nothing. Entries go when the pill does, so the store holds at most what was filed in the last few seconds.
- **Timing.** `opening` for the open's duration, so a row that scrolls out and back in later mounts at rest, not replaying the growth (plan 271: a scroll's mounts never move). `open` until 4 s after the filing. If the pointer is on one of the rows then, it waits for the pointer to leave that row (and a second later closes; a fallback re-check after another 4 s covers a row unmounted under the pointer, which fires no leave). `closing` for the close's duration, then the entry goes and the plain dot is back. With motion off or reduced there is no `opening` or `closing`: the pill shows, then the dot. One timer per filing, none when nothing was filed.
- **Look.** `CategoryPill` in `category-dot.tsx`, on BoardUI's `Badge` (outline): a full round 16 px pill, a 1 px edge in the category's colour, no fill, the name in `text-2xs` muted ink (on the selection's fill too: `muted-foreground` over `row-selected` is a contrast pair), then the category's own dot at its right end. A negative right margin puts that dot exactly where the plain dot was; a negative block margin keeps the mark line's height. So the dot never moves; the pill's room is taken on its left, from the free space between the sender and the marks (three-line rows) or from the subject's line (compact rows), and the date and glyphs stay put.
- **Motion.** The pill draws at its full width at once (nothing visible moves in that space) and a `clip-path: inset(…)` opens from the dot's circle to the whole pill on `--motion-slow` and `--motion-ease`: it unrolls from the dot toward the sender. Closing runs the same clip back into the dot on `--motion-base` and the exit ease, held at the dot until the plain dot takes over. Both are under the 100 ms cap and stop with every other animation when motion is off.
- **Room.** `topMarks` keeps clipping what wraps, but by `overflow: clip` with a 4 px `overflow-clip-margin`, so the pill's 2 px above and below and the dot's 4 px margin aren't cut, and a wrapped line (20 px down) is still out of sight. The pill counts as nothing when the line decides what wraps (`basis-0`), then grows into the room left up to its own width (`max-w-fit`), so what fitted beside the dot still fits and nothing moves; short of room the name truncates, and a name is capped at 7rem (compact rows' budget). Marks narrower than 6rem (a container query) leave the dot a dot.
- **Drop.** `flashDrop` loses its `dot-pop`: the pill is the dot's moment now (the row's flash and the count's bump stay).
- **Wide rows** name the category already: no pill. **Screen readers** hear the filing from the snackbar and the category in the row's sentence; the pill is `aria-hidden` like the dot.

## Tests

- `filed-pill.test.ts` (unit): a move pills every thread, an add only the new ones; phases with motion (`opening` → `open` → `closing` → gone) and without (`open` → gone); a newer filing replaces an older one's entry and outlives its timers; a hovered row holds the pill until the pointer leaves.
- `thread-row-marks.test.tsx`: a row with a filed entry draws the pill (name, the category's dot, its phase) in place of that category's dot, in three-line and compact rows, and not in a wide one.
- `categories.spec.ts` (e2e): moving a conversation to a category shown in the Inbox shows the pill with its name on that row and none on others, then the plain dot after the hold (the clock fast-forwarded); a category hidden from the Inbox shows none (its row leaves).
- Screenshots, light and dark, of a pill on a three-line row and a compact one, at rest and mid-growth (slowed).

## Performance and resources

One store write per phase per filing, read by one Map lookup per row; only the filed rows render. Three timers per filing at most, none at rest. The clip animates one small element for 100 ms. No effect on the list's render counts at rest (`pnpm test:ui-perf`).

## Out of scope

- The reader's header and the People and What matters rows (they show no filing dots in the list's sense).
- Folders (plan 127's flash already covers rows that stay).

## Revisions after the Codex review of the plan

1. Moves still pill every thread moved, not only those whose memberships changed: the user's act covered the whole selection, and "these are all in Viajes now" is what the pill says. Taken as a decision.
2. A pill belongs to the list it was filed in: a new list key clears them all. Scope filings (Select all, the snackbar's offers) run through their own progress snack and `onFiled`'s snackbar source; the latter pills too, the former doesn't (out of scope).
3. Review rows draw no pill (their marks share the date's group with the answers); wide rows are gated on the `wide` prop.
4. A third category beyond the two dots a three-line row shows gets no pill (no dot to grow from); out of scope, rare (an add, not a move).
5. The pill no longer wraps its neighbours: `basis-0` + `grow` + `max-w-fit` (see Room), and a container-query fallback to the dot below 6rem.
6. Compact rows: the name is capped (`max-w-28`) so a long category never pushes the date.
7. Taken as a note: a row mounted inside a 100 ms open or close window plays that window's animation from its start; harmless at that length. Motion turned off mid-hold is read at the close.
8. Hover holds only the hovered row; the rest of the filing closes on time. Back on the row within the second after leaving, it holds again; the fallback re-check repeats only while hovered.
9. Undo withdraws the filing's pills at once (a move undone may leave the category's dot). Out-of-order replies for two filings of one thread: skipped as very rare (the RPCs are ordered).
10. The pill keeps the full name as its title; `aria-hidden`, the row's sentence says the category once (tested).
11. Renders: one Map read per row, gated off in wide and Review rows; the drop gate (`perf.spec.ts`, "dropping") still passes with at most one row render to the dot.
12. The drop keeps its immediate row flash and count bump; the dot appears in the same frame (optimistic patch) and grows once the move is confirmed. `dot-pop` goes: it would scale the pill.

## The Codex code review

1. Skipped as very rare: a filing whose reply lands after the user switched lists (the RPC takes milliseconds) pills the row in the new list for a few seconds; harmless.
2. A compact row in a list narrower than 24rem has no room for a name beside the subject's floor and the date: the pill stays the dot there (a container query on the list), and a compact row's name is at most 5rem, as a three-line row's marks narrower than 6rem already did.
3. A filed category that isn't the row's first mark stays a dot: its room is taken on its left, where it would move the dot before it.
4. Undo withdraws only its own filing's pills (by the filing's key), never an earlier filing's of the same rows.
5. The pointer holds a pill only on a row that draws one (a wide row doesn't), so no hold outlives its pill.
6. Back on the row during the second after a leave, that second starts again at the next leave.
