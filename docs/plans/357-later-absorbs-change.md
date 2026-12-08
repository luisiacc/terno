# Plan 357: one Later; Change… goes

## The request (owner, 2026-12-07, verbatim)

> i think later and change should merge and should do what later currently does

(After plan 355 put "Hides it until then" under Later and "Sets its own day" under Change… in the menus.)

## What exists

- **Later** (plans 204, 210): puts an item off until a moment picked (presets in the item's window, or Pick a date…); the
  item leaves What matters and comes back then; its own day is unchanged.
- **Change…** (plan 210, iterations 4–5): sets the item's own day and time (`lib/change.ts`, `components/change-form.tsx`,
  the `todayChange` dialog, `today.schedule` / `today.scheduleUndo` RPCs, the schedule store in SQLite and IndexedDB, ⇧B).
  It shows in the reader's one line (a button with a popover), a reader row's ⋯ (plan 355), What matters' right-click,
  the palette ("Change day and time…"), the shortcut sheet, and drives two follow-ons: Earlier's "Still open · changed
  {day}" line and a **proposal** ("Elena says Friday now · Use") when a later mail moves a day the user had set.

## Design

One verb, Later, doing what it does now. Every **way in** to Change… goes, in the renderer and the keymap:

- the reader's one line: Done · Later · Hand to… · Remove;
- the shared menu entries (`ItemActionItems`): no Change… entry or note (What matters' right-click and a row's ⋯ alike);
  Later keeps its note;
- the palette's "Change day and time…" command; ⇧B (`today.change` in the core keymap, the shortcut sheet, `keyboard.ts`);
- the `todayChange` dialog and its form; `lib/change.ts`;
- the proposal line under an item (`ItemProposal`): a proposal only ever follows a day the user set, which can't happen now.
- Strings: `dated.change*`, `dated.snack.changed*`, `dated.proposal*`, `whatMatters.menu.changeSets`,
  `palette.todayChange`, `shortcuts.todayChange` (en and es).

Later is unchanged: its window (before a timed item's moment, a plan's end) still holds; nothing past the item's day.

### What stays, dormant (a second step, the owner's call)

The backend and store half: `today.schedule` / `today.scheduleUndo`, the schedule store and its conformance suite in both
engines, the dated worker's proposal detection, Earlier's "changed" history line, the `changed_at` / `changed_from` /
`proposal` columns. With no caller none of it runs for new data (no users yet, so no old data). Removing it touches the
store contract (a `pnpm test:all` change); the columns stay in place either way (AGENTS: prefer leaving a column).

## Tests

- Unit: the reader line's controls are Done, Later, Hand to…, Remove; a row's ⋯ has no Change…; the palette's item
  commands have none; ⇧B resolves to nothing; `today-task` loses `changeOnSelected`.
- e2e: `what-matters-change.spec.ts` (Change… alone) is deleted; `today.spec.ts` and `what-matters-feed.spec.ts` assert the
  right-click menu without Change… and the palette's item group without it.

## Perf

Less code; nothing on a hot path.

## Out of scope

The dormant backend half above; Later's window rules.

## Revisions after the Codex review (plan, 11 points)

1. **What's lost:** Later can't move an item past its own moment (a timed item's time, a plan's end), so a day the AI read
   too early can no longer be corrected; untimed deadlines and promises could already be put off past their day and still
   can. Told to the owner as a choice: keep it, or let Later reach past the item's day.
2. The real-mail panel (`scripts/ai-real/what-matters-panel.real.ts`) still drives `today.schedule` with `do: "change"`:
   a backend-only scenario now, left as is with the backend half.
3. A row the panel changes keeps its own day against a later mail's move (the stores turn that move into a proposal no
   one can take now). No users, so no such rows outside the panel.
4–9. Both reader layouts lose the proposal line and Change…; Later and Hand to… keep their targeting (the held line, the
   palette's snapshot); the dialog goes from app state and the breadcrumb; the tests named are edited, not dropped (the
   line test is now `thread-items-line.test.tsx`); ⇧B resolves to nothing, ⌘⇧B stays Bcc.
10. Only the UI's keys go: the backend's `errors.dated.change*` and Earlier's `whatMatters.history.changed` stay with it.
11. Screenshots of the one line and the ⋯ menu, light and dark; the UI rating is owed.

## What the Codex code review changed

- The line test renders a row the backend still holds a proposal for: nothing offers Use (fails with the old line).
- ⇧B in the feed: no dialog, and the focus stays where it was.
- `WhenFields`' `noTime` went with its only caller (Change…'s form).
- Tests run: unit (reader items, line, palette, keyboard, keymap, i18n), e2e `today.spec` (one pre-existing failure,
  Coming up's colour, on a clean HEAD too), `what-matters-feed`, `followups`, `hand-to`.
