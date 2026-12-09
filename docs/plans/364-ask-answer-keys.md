# Plan 364: ⌘N and Esc on an Ask answer

- **Status:** being built on main.
- **Builds on:** plan 141 (Ask), 161/162 (its keys and its way back), 270 (New question beside the question).

## The request

The owner, 2026-12-08, verbatim, with a screenshot of an answer in Ask (opened with ⌘⇧K: no All commands link; the keys'
line reads "↵ Ask  ↓ 8 sources  esc Close | Previous AI questions"):

> "when in here in a result of the ask ai.
>
> pressing cmd+n should be like like cliking on the new question button.
>
> pressing escape should bring us back to the list of previous questions, if pressing escape again, it should close"

The owner's rule against new AI shortcuts (plan 161) is theirs to lift: this is their own request, a key local to Ask's
page, not an app-wide binding.

## What exists

- `AskQuestionPage` (`components/ask-page.tsx`) sets `paletteKeys.escape` to `titleKeys.escape() || closePeek() ||
  stopAsking()`; when that returns false the palette steps back with `paletteBack(page, entry)` (`lib/palette-open.ts`):
  from Ask opened with ⌘⇧K (`entry === "ask"`) it closes; from ⌘K it goes to All commands. From Previous AI questions
  (`askHistory`) it goes to Ask (⌘⇧K) or All commands (⌘K).
- New question (`ask-new`, the + beside the question) calls `newQuestion()`; `Empty` then shows with its field focused.
  It leaves the palette's shared `value` as it was.
- Previous AI questions' header has the way back (`‹ Ask` from ⌘⇧K) and ×; ⌘⌫ deletes the chosen row there.
- ⌘N has no binding anywhere in the app (renderer or desktop menu).

## Design

1. **Esc on an answer goes to Previous AI questions.** `paletteKeys.escape` gains a last step, `toHistory()`: with a
   conversation showing (an id, or turns) and nothing else to undo (changed words in the question, a shown source, an
   answer underway, each first as before), Esc opens `askHistory` with its filter empty. Both entries: the history is
   one step behind every answer. The empty page (no question yet) keeps its Esc.
2. **Esc on Previous AI questions, entered with ⌘⇧K, closes.** `paletteBack("askHistory", "ask")` becomes `null`. Its
   header's `‹ Ask` goes; the history is the hub behind answers, so it gets the + (New question) in its place. From ⌘K
   it still steps back to All commands.
3. **⌘N is New question** on both Ask pages (answer, empty, a shown source, the history): what the + does, plus going to
   the Ask page from the history and clearing the palette's field. The Ask pages hand it to the palette's own key
   handler (`paletteKeys.newQuestion`, as `escape`), in capture, so cmdk and the global handler never see it. Off the
   Mac it is Ctrl+N. The + tooltip names the key (`shortcut`).
4. **The keys' line tells the truth.** On an answer, while nothing is underway, "esc" is no longer "Close": the history
   button at the end of the line carries the Esc keycap in place of its clock (key, then what it does, as the line
   reads). While an answer comes, Esc stops, so the button keeps its clock and the line says "esc Stop".

## Tests

- e2e `ask.spec.ts`: from an answer opened with ⌘⇧K, Esc shows Previous AI questions with the field focused and empty,
  a second Esc closes; ⌘N on an answer shows the empty question, focused; ⌘N on the history does too; the history's +
  starts one. Existing specs that pressed Esc once on an answer to close are updated to the two steps.
- unit: `paletteBack` for `askHistory` from each entry.

## Perf and resources

None: a key handler on a mounted page, no new state.

## Out of scope

- Esc on the empty question page (it still closes, or goes back to All commands).
- Listing Ask's page keys in the shortcuts sheet (none of them are today).
- The web build in a browser, where ⌘N opens a window before the page sees it (the desktop app is what matters).

## Revisions after the Codex review of the plan

- Esc's eligibility is read from the store when the key comes, never from a render (the first answer has no
  conversation when the page mounts).
- The history button keeps its clock while changed words in the header have the keys: their Esc puts the question back,
  and the line says Cancel (two Escs were shown).
- `Empty` is keyed by `started`, so ⌘N on an empty question (from one of its controls) still focuses an emptied field.
- Ctrl+N stays cmdk's on the Mac (the chord is `mod+n`, exact); the preview test presses it only there.
- Backspace on an empty history filter now closes from ⌘⇧K, as it already did on the empty question: kept.

## What the Codex code review changed

- ⌘N moved from a `display: contents` wrapper into the palette's capture (`paletteKeys.newQuestion`): with the dialog
  itself holding the keys (a click on its padding) the wrapper never saw it, and the layout keeps no extra box.
- A held Esc is one step: its repeats are dropped, or the repeat closed the history the first press opened.
- The palette's keys use `imeKey` (Safari's Esc that dismisses candidates comes after `compositionend`).
- No history step behind the "no AI to ask" note, though a conversation is kept under it.
- The footer of a page whose Esc steps back says where (All commands), not Close: `CommandDialog`'s `hints` takes a
  page's own. This fixes the move, remind and snippets pages too.
- The ⌘K test decides from the page before the key whether Esc goes through the history.
- Not taken (rare): Ask turned off in another window while the history is open, or while the header holds changed words.

## Tests run

`ask.spec.ts`, `ask-pin.spec.ts`, `plain-actions.spec.ts`: 56 passed. `palette.spec.ts`: two tests about the Search
command (`:35`, `:162`) fail with and without this change (pre-existing, not looked into here). Unit:
`palette-back.test.ts`. Typecheck and lint clean.
