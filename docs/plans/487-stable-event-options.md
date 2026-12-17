# 487. Stable event options

## Request

> clicking this makes the popup jump and the ui nside jump because it grows to both sides, lets fix this so it doesn't jump

## Existing behavior and design

Plans 482 and 483 put scheduling options inside the scrollable body of a floating event editor. The positioner centers the card beside the event as the panel changes height. Opening also removes a line from the trigger and the title can shrink when space runs out.

Keep the initial placement. Measure the collapsed card when opening the disclosure. Keep its top and the fields through the disclosure stationary as the panel opens and closes. Grow down into available space, leaving the existing footer reachable and scrolling inside the body when necessary. A card above its anchor has no room to grow toward the event. Preserve its height there. Keep the summary visible and reserve space for a scrollbar where needed. Leave the shared positioner responsible for the arrow, collisions, scrolling and viewport changes. Scope geometry to the current form.

## Tests, performance and scope

Measure the card, title and trigger through expansion and collapse in roomy and constrained windows. Check access to the last option, the footer and keyboard interaction. Inspect both themes and run affected Calendar tests, typecheck, lint and the Calendar UI gate. No polling, new animation, provider, persistence, or mobile changes.

## Revisions after the Codex review

Offset the side placement by half the change in actual card height, with a cap based on the resolved side and remaining viewport space. Release the measurement on retarget or resize. Check animated frames as well as endpoints. With no user scroll the trigger stays put. After manually scrolling to the last option, closing returns the body to the closest valid scroll position for the shorter form.

## Revisions after the code review

- The original editor moved up 64 px and its disclosure shrank 16 px. Keep the summary and title heights stable and offset the side position by half the visible growth of the panel. Exclude the part that scrolls. Computing that growth from the live panel also fixes a 22 px jump on collapse after shortening Notes.
- Keep the height limit responsive to the viewport. Clearing the measurement on a width-only resize moved the editor 72 px. Release the limit when the view or event times change so the editor can use the space by a moved occurrence.
- Base UI flips slightly before the collision boundary. Leave room for that threshold and rounding. The failing List case moved from 808 px to 70 px. A card above its row keeps its height. Apply the limit immediately, since transitioning the limit introduced a bounce at the bottom edge.
- The test checks focus before pressing Space and traverses all four settings with Tab and Shift+Tab. It covers a scrolled body, both vertical placements, retiming, resize and Notes changes.

## Verification

All 45 Calendar Playwright checks passed across six designs, including the frame checks with motion on and the compact reduced-motion case. All 103 targeted unit tests passed. Web typecheck and lint passed. Inspected light and dark captures and reran the regression with screenshot capture enabled.

The Calendar rating round started on 80ea6e826 before the review refinements. The UI gate failed with missing reports. Claude reached its weekly limit for all five rated styles. Codex reports were still pending at the interim gate. The round reruns the gate when it finishes.
