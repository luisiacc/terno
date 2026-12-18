# 495. Space below List dates

## Request

> the first item in this list needs a bit more margin top to the divider

## Design

Plan 494 separated adjacent event highlights. List still starts each day’s first event flush against the date divider. Reserve 4 px after the 40 px date heading in the virtualizer, keeping the painted heading at 40 px. Include the space in scroll padding for keyboard focus. Keep the event height and one-pixel separation, sticky headings, and the Day side list unchanged.

## Checks and cost

Measure the first row below multiple dates in the existing List browser flow and check sticky headings and scroll restoration. Inspect light and dark captures. No additional DOM nodes, runtime measurements or work per scroll.

## Revisions after the Codex review

Keep the sticky wrapper sized to the whole group. Measure two headings before scrolling, check focus clearance in both views and verify Day keeps its original spacing. Exercise the List editor placement cases at the new offsets.

## Code review

The original List started both measured rows exactly at the divider. The first revision reserved the gap but review identified stale sizes after moving an event between two populated dates. A regression test reproduced a 6 px overlap at the second heading. The virtualizer and React now share the same date and occurrence keys. The test measures both dates after moving an event and keeps the row count fixed.

## Verification

Inspected light and dark List screenshots. All 53 Calendar browser checks passed across six designs, including the move regression, sticky heading, scroll restoration and editor placement. Lint, web type checking and 55 targeted unit tests passed.

The broader Calendar rating on dbe990940 recorded 315 scores below 9. The weekly limit prevented the five Claude reports. None of the completed reports flagged the gap under the date divider.
