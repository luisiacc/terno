# 478. Remove the stripes on Calendar events

## Request

> remove those left stripes there

## Current behavior and design

The screenshot points to the colored left edge of a timed event. Plan 475 used the same 2 px border on Day and Week blocks, their all-day band and Month bars. Remove that decorative edge from all three. Keep calendar tints and text colors, full outlines for selected and tentative events, drag feedback, keyboard focus and the separator between overlapping blocks. Leave grid lines, dots, the current-time indicator and layout calculations alone.

## Verification and scope

Check computed event borders in the Calendar flow and inspect the demo grid in light and dark. Run the touched tests, lint, typecheck and the Calendar rating. This is a class change with no added rendering work, storage or data changes.

## Revisions after the Codex review

Keep the category border color for outlines and compensate for the selection border in horizontal padding so the title stays put. Test computed borders on a timed block and a true all-day event in both the band and Month. The timed rows in Month use a separate dot treatment.
