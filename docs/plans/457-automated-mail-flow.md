# Plan 457: Automated mail moves on in place, and its keys follow the ticks

- **Status:** built
- **Revises:** plan 145, owner's decisions (2) ("back to the digest"), as kept by plans 251 and 312; plan 235 ("it has no row control"); plan 286's finished state for Automated mail.

## The request (verbatim)

> we need to improve the ux here for newsletters on the what matters view, its not intuitive, if i click an item, then archive it, it went back, it should have gone to the next in place, instead of going back, if i have items ticked and press E they should archive, maybe other improvements.
>
> see with neon,fable,astra and see what ux can be improved here

Then, after the three reviews: "ok lets do those changes and make and show me screenshots with the change". The three questions left open (List too, Trash and Spam too, a row's Archive on hover) take the recommended answers: yes to all three.

The screenshot: Automated mail's page (dark), one row (Qdrant Team), the line "Turn on the digest to get a line on each. Until then, nothing has sorted out what these are. **Newsletter digest settings**", and the foot "0 of 1 selected · Tick all · Archive selected (0)" (disabled).

## What exists

- `DigestPage` (`digest-page.tsx`) has two forms: the page in the reader's column, and (Split, plan 251) the column beside the newsletter it opened. Its ticks are its own (`toggled`, kept in `useToday.pick`), never the app's `checked` (plan 251's critique: checks take the reader).
- Archive, `e`, Trash and Spam on a newsletter opened from it go through `act` → `leaveList` → `leaveToDigest` (`state/today.ts`), which takes the row away (`takenAway`) and **always** calls `backToDigest()`: the reader closes, the column becomes the page again, the keys land on the row that took its place. Nothing opens. Undo reopens it (`restoreSelection`, only when `before.left === DIGEST_ROW_ID`).
- The page's keys (`digestKeys`) are j/k, x, Enter/o. `e` is `act("archive")`, which targets the app's checks or the open thread: on the page it acts on nothing (e2e asserts it), or on a feed row still checked behind it; beside, it archives the open newsletter and ignores the ticks. ⌘A on the page selects What matters' rows behind it (`keyboard.ts`, `list.selectAll` is guarded only beside). Esc closes the page, ticks or not.
- The foot, at rest with nothing ticked: "0 of 1 selected", "Tick all", a disabled "Archive selected (0)". After the foot's Archive the keys go to the first row; when it took every row the page is a blank list with "Archived N. All done for today." in the foot.
- Each row ends in a chevron (pass 3), beside too, where the open row is already marked.

## Design

### 1. Archive, Trash and Spam move on to the next newsletter (both layouts)

On the newsletter the digest opened, an action that takes it out of the Inbox (Archive, `e`, Trash, `#`, Spam, `!`, from the toolbar, the menu or the palette) takes its row away as now and **opens the next row still to look at**, the next one down, else the one above, in place: Split keeps the column beside, List shows the next newsletter on its page. With none left, it goes back to the page as today (clear skies, plan 286, the keys on its title).

- **What's next** is decided from state, not from the mounted page (List has none): `nextInDigest(from, gone)` in `state/today.ts` walks the digest's rows (`useToday.digest`, the row the list and the page share, without the senders left out) in order from `from`, skipping the ones going, the ones the reader or the page already took (`takenAway`, the pick's `done`), and those out of the Inbox (neither in `liveIds` nor `readIds`: archived elsewhere, nothing left to do with them).
- **Opening it is opening it from the digest** (`openFromDigest`'s bookkeeping: `fromDigest`, the pick's `from` and `opened`, read at once, plan 162), so the page's way back, Esc and j/k go on from there. It's the app's opening (`setAppOpened`, plan 158), as the Inbox's step past an archived row is.
- **Undo is exact:** the archived newsletter opens again from the digest, its row back, whether the action went back to the page or on to the next row (`restoreSelection`: the action left the digest's page or a newsletter the digest opened). Not when something else was chosen since (as now).
- **Keys:** beside, if the keys were in the column (on the row that left), they go to the row now open (a program's focus: no ring); in the reader they stay in the reader.

### 2. The keys follow the ticks

`digestKeys` gains `archive`, `selectAll` and `clearTicks`; `keyboard.ts` routes to them as it routes j/k/x/Enter.

- **`e` with rows ticked** (page or column) archives the ticked rows, the same as the foot's Archive (its guards, its snack, its Undo). With an open newsletter among them, the reader moves on as in 1.
- **`e` with nothing ticked:** on the page, the row the keys are on (as its menu's Archive); beside, the open newsletter (1). On the page `e` never reaches the app's checks behind it.
- **⌘A** ticks every row (page or column), never What matters' behind the page.
- **Esc** on the page with rows ticked unticks them first; the next Esc closes the page (the Inbox's order). Beside, Esc is the way back to the page, as now.
- `#` and `!` with ticks are out of scope (the page has no Trash or Spam for a batch); on the page they act on nothing, as `e` did.

### 3. The foot says only what it can do

Automated mail, nothing ticked: "N messages" and **Select all**. The disabled Archive goes. Ticked: "2 of 5 selected", Deselect all, Hide sender, **Archive (2)**, the button's tooltip naming `E`. The words: "Tick all"/"Untick all" → **"Select all"/"Deselect all"** ("Seleccionar todo"/"Deseleccionar todo"), "Archive selected (#)" → **"Archive (#)"**. The AI digest's foot (rows ticked from the start) keeps its own words for what goes and what stays.

### 4. Position survives the foot's Archive; the end is clear skies

- After the foot's (or `e`'s, or a row's) Archive, the keys go to the row that took the first archived row's place, else the one above it, in view above the foot (`neighbour`, as the reader's way back does), not to the first row.
- Automated mail with every row archived from the page is **clear skies** (plan 286's scene), as it is when the reader took the last one, with the page's Undo in it while the snack that carries it is gone. The AI digest keeps its finished state ("All done for today.").

### 5. A row's Archive on hover (Automated mail)

Each Automated mail row shows an Archive icon button where its date is, on the row's hover or the button's own Tab focus (`focus-reveal:`), named "Archive" for screen readers, the date giving its place as the digest's "Not a newsletter" does. It archives that row (the ticked rows when the row is one of several ticked, as its menu's Archive). Reverses plan 235's "no row control" for Automated mail only.

### 6. Calmer words and less chrome

- The page's line: **"Newsletters and notifications in your Inbox."** + the link **"Get a line on each"** (es: "Boletines y avisos de tu bandeja de entrada." + "Recibir una línea de cada uno"), in the secondary link style it already had.
- Beside, the rows lose the chevron (the open row is marked; the row opens in place). The page keeps it.

## Code

- `state/today.ts`: `nextInDigest`, `leaveToDigest` moves on (`openFromDigest`'s bookkeeping shared through one `openDigestRow`), `digestKeys` type gains `archive`, `selectAll`, `clearTicks`.
- `lib/actions.ts`: `restoreSelection`'s digest test widened.
- `lib/keyboard.ts`: `thread.archive`, `list.selectAll`, Esc route to the page while it has the keys.
- `components/digest-page.tsx`: the keys, `neighbour` after Archive, the foot, the row's Archive, clear skies after the last Archive, no chevron beside, the open newsletter moving on after a batch took it.
- `packages/i18n` en + es.

No backend change, no migration.

## Tests

- `state/today.test.tsx` (or the file that covers `leaveToDigest`): `nextInDigest` skips taken away, done, out of the Inbox and left-out senders; next down, else up, else none.
- `actions.test.ts`: Archive (and Trash) of a newsletter the digest opened opens the next one from the digest; the last one goes back to the page; Undo reopens the archived one in both cases.
- `digest-page.test.tsx`: `e` with ticks archives them (the RPC called with the ticked rows), with none archives the cursor row; ⌘A ticks all; Esc unticks first; the foot at rest has no Archive and says Select all; the row's Archive; focus after Archive on the neighbour; all archived → clear skies with Undo; no chevron beside.
- `e2e/today.spec.ts`: the owner's path in Split: open a newsletter, `e`, the next one is open beside the column; the last `e` goes to clear skies; `z` brings the last back open. The page: tick two, `e`, both gone. The existing "e there acts on nothing" changes to "e with nothing ticked archives the row the keys are on"; the owner's-decisions (2) specs change to "moves on".
- Screenshots in light and dark: the page at rest, ticked, a row's hover Archive, and the column beside after an `e`.

## Perf

No new reads: `nextInDigest` walks the digest's rows (tens) once per action. Nothing new on a timer.

## Out of scope

- Trash and Spam for ticked rows; ⌘-click and ⇧J/⇧K ranges on the page (they'd want the page's ticks on `lib/selection.ts`, a refactor of its own).
- The AI digest's page beyond the shared foot words and the keys.

## Revisions after the Codex review

Twelve points on the plan; taken:

1. **`e` must never take the AI digest's rows**, ticked from the start: ticks-first `e` and Esc-unticks are Automated mail's only. On a digest, `e` takes the row the keys are on.
2. **The feed behind the page still took commands:** with the page's keys, `#` and `!` act on nothing, `* n` unticks, `* r/u/s` and ⇧J/⇧K select nothing (they were guarded only beside).
3. **List's j/k leave the digest once a newsletter is open** (the page isn't mounted there): kept as plan 251's List exception; Archive's move on works in List from state, and Esc/Back go to the page.
4. **What's next is what the page shows**, not `useToday.digest` (the page reads its own row, for a space): the page publishes `digestView` (its rows in order, and which are in the Inbox), kept while it's away (List).
5. **Taken away isn't out for good:** an Undo puts the newsletter back in `digestView`'s Inbox set (`reopenFromDigest`), so it's moved on to again; `takenAway` isn't consulted.
6. **A batch moves on only by what the backend archived** (`r.archivedIds`; a spared row stays live), and `e` pressed twice doesn't send the batch again.
7. **The batch's Undo reopens the newsletter it moved on from**, unless something else was opened since.
8. **Undo reopens from the digest only after an action that took it away** (`before.digested`, set from `leaveList`'s answer): a star on a newsletter the reader moved to doesn't reopen the one before. The app's opening stays the app's (`byApp`).
9. Read at once: the action that moved on sends the quiet Mark read, as the page's own opening does.
10. **Focus beside:** the keys follow to the row now open only when they were in the column (a `focusin`/`pointerdown` note: a row taken from under them sends no event). From the reader they stay there, as j's do (an e2e caught the first version stealing them).
11. **Clear skies after the last Archive keeps its Undo** through a read that answers nothing (the day is kept), in `AutomatedClear`'s new `action` slot under its words.
12. Tests updated deliberately: the owner's-decisions (2) e2e now moves on, the Automated mail e2e's Esc unticks before it closes, "e there acts on nothing" archives the cursor row, the design sweep's reader Archive stays beside, the keyboard test's mock has the new keys.

## Revisions after the Codex code review

Fifteen findings. Fixed, each with a test:

1. **Feed checks could take what `e` and the toolbar act on** with a newsletter open beside: opening one from the digest lets go of the app's checks (out of sight under the column).
2. **The row's Archive claimed `E`**, which may take the ticked rows or the open newsletter instead: no key on it.
3. **A batch moved on past a row the backend spared:** the next row (and where the keys land) comes from `r.archivedIds`, after the answer.
7–8. **The batch's Undo** reopens the newsletter it moved on from only if the selection hasn't been written since (its revision), and after the list read the rows in (`undoActions`' restore callback).
9–10. **Focus beside:** the keys' place (column or reader) is noted from mount (the restore's focus came before the listener), and the move to the new row no longer waits for the old one to leave (the page's row reads a render later). From the reader, a control that went with the conversation hands the keys to the reader, as j does. E2e: keys only, `e` from the column's row and from the reader's quick reply.
11. **Clear skies kept no keys** (no scroller): the page's keys are the page's whole surface, clear skies' heading and Undo too.
12. **The open newsletter's sender hidden** took it out of `digestView`: it keeps its place there (out of the Inbox's set), so Archive still moves on from it.
13. **`* n` couldn't untick a digest:** `clearTicks(esc)` separates Esc (Automated mail only) from `* n` (both).
14. **After an Archive the foot kept "Archived 1 message"** while rows were ticked again: ticks bring the count back. Spanish: "Seleccionados: 1 de 5" (the plural followed the total).
15. **The hover Archive** is described by its row's subject and takes no pointer while hidden.

Left, rare and recoverable (the review round cap): 4. a page read already in flight landing after the reader's Archive; 5. List's kept `digestView` going stale while another window archives (or an Archive fails) during the read; 6. a page Archive still in flight when the same row is opened. Each at worst opens a newsletter that's already gone, or goes back to the page early; the next read sets it right.
