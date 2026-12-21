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
