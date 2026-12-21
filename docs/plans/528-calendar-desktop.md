# 528. Calendar desktop readability and feedback

> lets fix the remaining issues and run the visual ratings again
>
> lets also disregard any mobile friendly behaviour here completely if they were had into account.
>
> for the testing agents, please don't run so many concurrently because it soffocates the computer

## Existing behavior

Plan 527 kept true event geometry. Reports still flag a tight label for short events, loss of identity in crowded Week and Month, a guest chip touching the persistent field label, a tall expanded card, quiet dark controls and notices that obscure the new time. Calendar ratings already use desktop windows at 1440×900 and 1100×700. The rating script defaults to six concurrent jobs.

## Design

Give short labels breathing space within their vacant click padding, keeping the time rail, drag, resize and layout accurate. Reclaim label space in narrow columns. Reuse the recipient input's own placeholder and accessible name. Keep replies, pending guests and actions readable in a short window. Improve dark layer separation. Lead change feedback with the actual new time and retain conflict information and Undo. Limit Calendar evaluation to one agent at a time by default, including the eight-person study. Preserve independent rating criteria and all desktop views.

## Tests and scope

Exercise geometry, keyboard and pointer behavior, guest entry and replies, undo, localized feedback, and inspect light and dark screenshots. Run focused suites, type checks, lint and code review, then rate all five styles sequentially and run the gate. Reuse computed layout and existing controls without per-event measurement or polling. No provider writes, delivery changes, new mobile behavior or scoring changes.

## Revisions after the Codex review

Keep each button and its calendar rail on the exact time interval. Use the vacant area for the label only, with no pointer interception. Keep the Month slot count and a full accessible name. Change the Calendar guest call site alone and bound response lists without hiding the editing field or moving Send during a press. Put the saved time before any overlap warning, distinguish time changes from buffer edits, and preserve the existing undo registration. Apply token edges directly to the Calendar scheduling portals. Validate worker counts and keep all ten independent reports.

## Implementation and code review

An isolated 15-minute label can use a 20 px fill around its 12 px time rail. The button, resize edge and gesture boundaries stay on scale, and adjacent events keep the original bounds. Past fills are clearer. The Month clock floats on the first line of rows with spare room, leaving the full second line for the title. Single-line rows keep a fixed clock and ellipsis. The initial browser run caught an overlap check failing in all six configurations with a shared layout. The split layout passed all six.

The guest entry uses its own placeholder, hides the hint when chips appear and keeps an accessible name. Replies have a bounded list, the invitation footer identifies the sender without repeating a matching organizer, and the compact details icons open their fields directly. Repeat and reminder menus have distinct dark edges. Timed changes use the saved interval before any conflict and title. A save without an undo token has no Undo button.

The read-only code review caught four issues. Guest entry keeps keyboard focus with existing invitees, closing an empty shortcut section returns focus to its icon, and time notices compare saved instants so an inspector edit is covered and a subsequent buffer-only save gets ordinary feedback. For a distant recurrence returned as a series master, the editor uses the exact occurrence when it can be resolved and suppresses an unverified time claim otherwise. Regression coverage includes a series beyond the expansion horizon, Undo, a Spanish resize, a buffer edit and keyboard entry.

## Verification

- 265 tests across 21 unit files and 69 Calendar Playwright checks passed, with one worker each. Lint and type checks for web, client, UI and i18n passed. The client type check caught nullable test assertions, fixed before rerunning its type check and all 69 editing tests.
- Ran `pnpm ui:rate --seed /tmp/terno-scratch/cal525/seed --screens calendar --parallel 1 --out /tmp/terno-scratch/cal528/rating` on 96f339ead and then `pnpm ui:gate /tmp/terno-scratch/cal528/rating`. All 80 light and dark screenshots were captured. Inspected the editor, Week, Month and Settings alongside the focused browser captures. Only desktop and laptop sizes were included (1440×900 and 1100×700). Claude and Codex completed all ten reports sequentially with no validation errors.
- The overall mean stayed at 7.45/10. The gate failed with 618 of 630 scores below 9. Local reports are in `/tmp/terno-scratch/cal528/rating/summary.md`. The remaining visual concerns are crowded Week and Month labels on laptops, short events with too little room to expand, and the hierarchy of guest responses and actions. Reviewers also found that all-day deadlines could block a day without a clear explanation. The Lumen review captured a recurring occurrence at 9:30 in the grid and 8:30 in the still-open editor after Undo (claude-probes/a21-after-undo.png). These findings remain open on the rated build.
