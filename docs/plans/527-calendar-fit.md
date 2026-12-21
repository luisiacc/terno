# 527. Calendar duration, compact titles and scheduling

> lets fix those remaining issues and run the visual ratings again

## Existing behavior

Plan 526 and its ratings show four issues. Week and Day reserve 30 minutes for short events for targeting, so a 9:31–9:46 meeting falsely collides with a 10:00 one. Overlap titles split inside words. Month moves the start time under some titles depending on density. In a short window the expanded scheduling form pushes controls below the fold.

## Design

Use time intervals to determine columns and paint quarter hours at their true scale. Preserve a generous click area in empty space where possible without obscuring adjacent events or breaking drag creation or resize. Prefer whole words and titles in tight columns with full hover and keyboard descriptions. Give Month a consistent title and clock alignment, including when room permits a longer title. Compact the expanded scheduling section and its surrounding context at laptop sizes. Keep scrolling available for unusually large content and preserve the active field, anchoring, invitation footer and scheduling behavior.

## Verification and scope

Test near misses, adjacent and actual overlaps, short hit areas, dragging, compact labels, Month rows and editor visibility. Inspect both modes, run the affected browser and unit suites, type checks, lint, read-only review and the full Calendar visual ratings and gate. Keep layout work bounded to the events in view, with no per-event observation or idle work. No storage, delivery or calendar provider changes.

## Revisions after the Codex review

Use the same day scale in previews and saved events. Give a point event one millisecond for sorting. Keep smaller intervals visible down to a pixel, with the title shown only where a line fits. Expand click targets into unoccupied space up to the midpoint to the next event. Test the drag handoff from an open inspector and the saved and preview geometries. Use the Month slot budget exclusively for titles, keep existing full names and place each clock on the first line. Require Visibility and both buffers to be visible at laptop size while retaining keyboard navigation and the stationary disclosure. Preserve contrast in dark controls and avoid changes to shared switch styling.

## Implementation and code review

Day and Week now paint saved events and previews to scale. Short events gain click space only in the clear gaps around them. A drag in that padding still starts a new event. Intervals too thin for a line keep their accessible description and tooltip. Week gives crowded labels whole words where they fit, and Month places start times at the right of the first line. Scheduling leads with the six common controls and keeps conditional explanations below them. The compact reminder and calendar controls have a clearer edge in dark mode. Reproduced the lost drag from an open event and let the grid handle dismissal on pointer-up.

The read-only code review found six edge cases. The resize decoration stays inside the event and ignores pointer input. Compact clocks fit the quarter hour in the taller type styles. Setting travel or a buffer keeps Visibility in reach. Concurrent appointments can use empty space in their own columns. Long single words in Month can use a spare line. Read-only details stay beside low events without reserving space for an editor. Added unit and browser regression coverage. The low-anchor check also exposed stale expansion limits on window resize. A side card now retains its scheduling space within the available viewport.

## Short-event follow-up

The first round on 50825b155 averaged 7.28/10 with 617 of 630 scores below 9. Multiple reviewers saw the resize grip crossing the label. A new failing browser assertion confirmed that a quarter-hour event still painted the grip. Preserve the resize cursor and drag behavior while suppressing that decoration on short events. Omit the inset stroke on compact blocks with clear space on both sides of the interval, retaining the calendar rail, edge distinction for adjacent events, and explicit selection and tentative states.

## Verification

All 69 Calendar browser tests passed after the grip change. The 20 focused unit suites passed (243 tests), along with lint and type checks for web, client, UI and i18n. The follow-up review had no findings. Inspected light and dark captures of the quarter-hour resize boundary, Week overlaps, Month, and scheduling with and without guests. The quarter-hour check verifies the transparent hit area by testing actual pointer targets above and below the 12 px button.

Claude and Codex returned ten valid reports across five styles for 34458cc0b. Mean overall was 7.45/10. The gate failed with 607 of 630 scores under 9. The full local report is at `/tmp/terno-scratch/cal527/rating-final/summary.md`.

Reviewers still found the quarter-hour label tight at 48 pixels per hour. The target extends to 24 pixels only where gaps permit. Shorter intervals without a full line rely on hover or keyboard focus for the title. Crowded Week and Month titles still truncate. Other reported issues include tall expanded guest lists, chips overlapping the guest hint, weak dark menu boundaries and move feedback that obscures the new time. No changes to guest delivery or save behavior were made in this round.
