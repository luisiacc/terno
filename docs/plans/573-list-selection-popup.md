# Plan 573: List's selection actions in a popup at the bottom

- **Status:** built 2026-12-26.
- **Builds on:** plan 24 (the List layout), plan 158 (the selection toolbar over the header's line), plans 13 and 158 (the snack dock), plans 115 and 165 (what's pinned over the pane), plan 460 (what a key opens is there at once).

## The request (verbatim)

> on list mode , this ations should show in the bottom in a popup, with the mostused shown first, and a 3 dot menu with the other actions ,in the top almost noeone will see them right away

With a screenshot of List, 200 conversations selected, arrows from the rows up to Delete and Move to… in the toolbar over the header.

## What exists

- `SelectionBar` (`selection-bar.tsx`) has two variants: the reader pane's panel in Split, and in List a toolbar laid over the list header (`absolute inset-x-0 top-0 z-20`). Nine or ten equal-weight buttons in a line, far from the rows and in the header's own type, so it reads as a header.
- While it's up the header under it is `inert` (`covered` in `Header`), so filters and search can't be reached, and `focusSearch` clears the selection to get at the field.
- At List's foot: the snack dock (centred, `--float-inset` up; the list's viewport ends above it), and a pinned draft and a pinned answer (the list pads its scroll end by them; each stands on the dock's card where they'd meet).

## Design

**A floating bar at the foot of the list, centred**, on the toast's surface (`snack-surface`), in List only. Split keeps its panel in the reader pane, which is already in the eye's way.

`200 selected | Archive  Delete  Move to…  Mark as unread  ⋯ | ×`

- **Shown, in this order:** what brings mail back where the view has it (Not spam, Move to Inbox, Back to Inbox), Archive, Delete, Move to…, and Mark as read, or Mark as unread when nothing selected is unread. Archive (or Back to Inbox) is the filled lead, as today.
- **In ⋯ (More actions):** Mark as unread when both apply, Star, Remind me, Category, Mark as spam, and Select all where rows are left to select. Each row says its key.
- The order is fixed, not learned from use: a button that moves is a button pressed by mistake.
- An action that doesn't apply to a "select all N" (Move to…, Remind me) stays in its place, unavailable, as now.
- **The count** is "200 selected"; the toolbar's name for a screen reader keeps the whole sentence ("200 conversations selected", "All 3,948 conversations in Inbox").
- **Narrow:** the words go before the buttons do (Mark as read first, then Move to…, then the rest; sooner with a fifth button), the icon keeping its tooltip and name.
- **The header is the list's again:** title, filters and search stay visible and usable. `/` goes to the field with the selection still there, as in Split; a new list or search ends the selection as it does now. `covered` and `focusSearch`'s workaround go.
- The "Select all 3,948" line stays where it is, in both layouts.
- **Motion:** it rises in within `--motion`; at once when a key opened it (`openedByKey`), none when motion is off.
- **Keyboard:** after the list in Tab's order, one Tab stop with arrows between buttons (`Toolbar`, WAI-ARIA). Every action keeps its shortcut; Esc still deselects, and in the menu only closes the menu.

**No row moves for it.** It floats over the rows; the list's scroll end is padded by its height, as for a pinned draft, so the last row can always be scrolled clear, and j/k stop above it.

**What else stands at the foot:**
- A toast stands on the bar. The rows then end above the toast, as they do without the bar.
- A pinned draft or answer that would meet the bar stands on it, as it does on a toast.

## Code

1. `components/selection-actions.tsx`: `useSelectionActions()`, what the selection is and what can be done with it as data (`id, label, icon, command, run, disabled, tone`), once for both places. The panel draws all of it in its order; the bar draws the leading ones and puts the rest in the menu. The place, search and Put away rules move here unchanged.
2. `components/selection-bar.tsx`: the reader pane's panel only.
3. `components/selection-dock.tsx`: List's bar. Publishes its reserve in `lib/selection-dock.ts` (`useSelectionDock`, `inset`), which only it writes.
4. `snack-dock.tsx` lifts by `pageLift` plus the bar's; `thread-list.tsx` pads and ends its viewport by it; `pinned-draft.tsx` and `pinned-ask.tsx` stand on it where they meet.
5. Copy: `selection.short` in `en` and `es`; `reader.more` is reused for ⋯.

## Tests

- Unit (`selection-actions.test.tsx`): which actions lead and which go in the menu, per view, search, read state and scope; the panel's order unchanged.
- e2e (`list-layout.spec.ts`): at the foot and centred; no row moves; the last row scrolls clear; ⋯ holds the rest and one of them works; the header usable; a toast and a pinned draft clear of it; one Tab stop with arrows; axe in both modes; narrow.
- `precision.spec.ts` compares the toolbar's title with the header's: that check goes, one on the bar's place comes.
- Render counts: the bar re-renders on selection and row changes only, as the toolbar did; scrolling doesn't render it.

## Out of scope

Split's panel, the phone app, moving the "Select all N" line into the bar, and an order that follows each person's use.

## Revisions after the Codex review of the plan

1. **A new search ends the selection.** `/` used to clear it, because the field was covered. Now `/` keeps it and typing ends it, in both layouts: checked rows used to survive into the next search's results.
2. **The mail's keys wait while ⋯ is open** (`useHoldsKeys`): ⌘⌫ in the menu trashed the selection behind it.
3. **A key is said only where it does what the label says**, in Split's panel too: beside Mark as read, ⌘⇧U marks read, so Mark as unread doesn't claim it; for "all N", Star doesn't claim S.
4. **j/k from the bar give the list the focus**, so Enter opens the row, not the bar's button.
5. **The bar going with focus in it** (Archive, Deselect, a row of ⋯) gives focus to the rows, unless a dialog or a draft took it.
6. **A click that checks a row scrolls nothing**, though the cursor's row is where the bar comes up; a key's selection does show its row.
7. **One calculation for a toast over the bar** (`toastFoot`), for the rows' viewport and the list's inset.
8. **The pinned cards measure the bar itself**, its width included, and stand on the higher of it and the toast.
9. **Escape's order is unchanged:** the menu, a search field with focus, an offer in the toast, then the selection.
10. **Select all is offered by rows**, not by a folded To sort row's conversations. The announcer's count stays as it was (out of scope).
11. **"All N" names a folder or a Gmail tab** by its own name, as the line above the rows does.
12. The tests that named the old toolbar are migrated.

## Found while building

- **React Compiler kept `targetRows()`'s first answer** once the actions were a hook: the panel listed two of three selected rows. The rows are read through the store's hook now (`selection.spec.ts` fails without it; the unit suite runs without the compiler and can't see it).
- **The ⋯ button's tooltip opened as the closing menu gave its focus back**, and took the Esc meant for the selection. It opens on hover alone.

## What the code review changed

Each has a test that fails without its fix (in `list-layout.spec.ts` unless said).

1. **The next Enter could trash the selection.** ⇧J/⇧K from a button of the bar, and j/k at either end of the list, left the focus on it (Delete). Any key that walks or grows the list from the bar gives the rows the focus first (`keysToRows`).
2. **⇧J in a new search extended from the last search's row.** Ending a selection because the list changes ends its anchor too (`endSelection`), for a search from the command palette as well (second round).
3. **"Search all accounts" carried the checks into the wider search** (`account-focus.spec.ts`).
4. **A pinned draft or answer rising onto the bar scrolled the rows** a moment after a click had left them still (`pinned-draft.spec.ts`). Only while they settle: a card that grows later still brings the cursor's row back into view (second round).
5. **Spanish Put away overflowed**: "Volver a la bandeja de entrada" is the longest word there is. Any way back to the Inbox takes the wider fold steps, not only a fifth button.
6. **Esc closed the focused button's tooltip, not the selection.** The bar's tooltips let Esc through, which also replaces the ⋯ button's own exception, so every button says its name on focus.
7. **Archiving the last rows left the focus nowhere.** The empty list's own control has it (`returnToRows`). Found while testing it: with more pages to come, the next page's rows have it once they arrive, not the sidebar, whether the bar or the rows had the focus (second round).
8. **Scrolling drew the bar again** on every range change: it's memoized, and its renders are counted.
9. **The last-row test could pass without the padding.** It waits for the list's real last row now.

The second round also said that no row has the cursor once every loaded row is gone and the next page comes. That's how the list always was (j takes the first), so Enter acts on nothing there: left as it is.
