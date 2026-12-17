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
