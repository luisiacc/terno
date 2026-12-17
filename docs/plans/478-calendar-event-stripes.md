# 478. Remove the stripes on Calendar events

## Request

> remove those left stripes there

## Current behavior and design

The screenshot points to the colored left edge of a timed event. Plan 475 used the same 2 px border on Day and Week blocks, their all-day band and Month bars. Remove that decorative edge from all three. Keep calendar tints and text colors, full outlines for selected and tentative events, drag feedback, keyboard focus and the separator between overlapping blocks. Leave grid lines, dots, the current-time indicator and layout calculations alone.

## Verification and scope

Check computed event borders in the Calendar flow and inspect the demo grid in light and dark. Run the touched tests, lint, typecheck and the Calendar rating. This is a class change with no added rendering work, storage or data changes.

## Revisions after the Codex review

Keep the category border color for outlines and compensate for the selection border in horizontal padding so the title stays put. Test computed borders on a timed block and a true all-day event in both the band and Month. The timed rows in Month use a separate dot treatment.

## Revisions after the code review

The review caught a 1 px title shift while dragging and when selecting an already outlined invitation. Timed events now use the same horizontal padding whenever any of those outlines is present. A pointer drag reproduced a change from 6 to 7 px before the fix. The regression checks now cover a steady title inset when dragging and selecting a timed event, and when opening an all-day event in Week and Month.

The build, web typecheck, lint, 265 focused unit tests and eight Calendar end-to-end tests passed. The new border checks failed on the old 2 px left edge. Inspected the demo week in light and dark with overlapping and all-day events and checked Month bars in dark mode.

The Calendar rating of c55cc6606 (before the drag padding adjustment) missed the gate with 312 scores under 9 across the five screens. All five Codex reports completed and the feedback described the selected-event outline as clear. Crowded events still truncate titles. Claude's weekly limit prevented its five reports.
