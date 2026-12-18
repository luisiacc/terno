# 492. Event popover hover spacing

## Request

> here look at the hover, how the padding horizontal its too close to the letters, looks bad, we need a bit more

## Design

The event rows in plan 491 have no horizontal space around the leading icon and the chevron inside the hover fill. Use the existing popover gutters to give each side 8 px of space while keeping the content aligned with the title, fields and other rows. Give the editable title the same treatment. Keep adjacent controls distinct for the paired guest and note buttons and the Join action.

## Checks and cost

Check hover geometry and adjacent targets in the existing calendar browser flow and inspect both themes. CSS only, with no new runtime work. Leave shared controls, scheduling logic and the calendar grid unchanged.

## Revisions after the Codex review

Balance inline padding with negative margins. Leave an 8 px gap between the two adjacent hit areas, accounting for both expanded edges in the paired row and one beside Join. Check both gaps in the browser.

## Code review and verification

The code review found no regressions. The new browser assertion measured zero space at both edges on the previous build and 8 px on the updated build. Compared light and dark hover screenshots and checked the adjacent controls. Lint, web type checking, all five design source checks and 52 calendar browser checks across six designs passed.
